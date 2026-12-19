import mongoose from 'mongoose';
import { Request } from 'express';
import {
  Incident,
  IIncident,
  IDepartmentReview,
  DepartmentReviewStage,
  IncidentPriority,
  PRIORITY_DEADLINE_HOURS,
  computeQualityScore,
  riskBandFor,
  severityRequirements,
} from './incident.model.js';
import { Investigation } from '../investigations/investigation.model.js';
import { RootCauseAnalysis } from '../rca/rca.model.js';
import { RcaMeeting } from '../rca/rcaMeeting.model.js';
import { Capa } from '../capa/capa.model.js';
import { Department } from '../departments/department.model.js';
import { IncidentCategory } from '../categories/category.model.js';
import { User } from '../users/user.model.js';
import { AuditLog } from '../audit/audit.model.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { notifyWorkflowEvent, notifyNewIncidentAlertUsers } from '../notifications/workflowNotifications.js';
import { sendIncidentOwnerAlert } from '../notifications/incidentAlert.js';
import { AppError } from '../../common/errors/appError.js';
import { JwtPayload } from '../auth/auth.utils.js';
import {
  TRANSITIONS,
  WorkflowAction,
  WorkflowContext,
  availableActions,
  checkTransition,
} from './incidentWorkflow.rules.js';
import { expectedDepartmentIds, rollupWorkingStatus } from './incidentProgress.js';
import { actingDepartmentsOf } from '../../common/helpers/incidentAccess.js';

export interface WorkflowInput {
  /** Question, response, reason, summary or remarks, depending on the action. */
  text?: string;
  /** ASSIGN */
  departmentId?: string;
  notifiedDepartmentIds?: string[];
  intimatedUserIds?: string[];
  severity?: number;
  priority?: IncidentPriority;
  /** ASSIGN: Quality's corrected category / subcategory (the reporter may have picked the wrong one). */
  categoryId?: string;
  subcategoryCode?: string | null;
  /** REQUEST_RCA: optional assigned RCA Head */
  rcaHeadId?: string;
  /** REQUEST_RCA: Quality's suggested meeting date/time and location, offered to the RCA Head when scheduling. */
  rcaProposedMeetingAt?: Date;
  rcaProposedLocation?: string;
  /** REQUEST_RCA: extra HODs/Intimation Members Quality wants invited to the meeting. */
  rcaAdditionalAttendeeIds?: string[];
  /** REVIEW_RETURN: which department(s) need rework; omitted/empty returns every department. */
  departmentIds?: string[];
  /** REVIEW_ACCEPT: likelihood × severity risk assessment, required before closing. */
  riskLikelihood?: number;
  riskSeverity?: number;
  riskRationale?: string;
  /** REVIEW_ACCEPT: Quality chose "Close anyway", skipping involved departments with no active HOD. */
  overrideSkipNoHod?: boolean;
  /** HOD actions: which of the user's departments they are acting as on this incident. Needed only
   *  when an HOD heads more than one of the incident's departments; otherwise resolved automatically. */
  actingDepartmentId?: string;
}

export interface PerformParams {
  incidentId: string;
  action: WorkflowAction;
  user: JwtPayload;
  input?: WorkflowInput;
  req?: Request;
}

const INVESTIGATION_DUE_DAYS = 7;
const idOf = (v: any): string | undefined => (v ? (v._id ?? v).toString() : undefined);

/** Actions whose resulting incident.status is rolled up from every department's stage, not fixed. */
const DYNAMIC_STATUS_ACTIONS = new Set<WorkflowAction>([
  'COMPLETE_INVESTIGATION',
  'SUBMIT_CLOSURE',
  'REVIEW_RETURN',
  'REVIEW_ACCEPT_DEPT',
]);

/** Creates or updates this department's entry in the per-department review lane. */
const upsertDepartmentReview = (
  incident: IIncident,
  departmentId: mongoose.Types.ObjectId,
  patch: Partial<IDepartmentReview> & { stage: DepartmentReviewStage }
): void => {
  const existing = incident.departmentReviews.find((r) => idOf(r.departmentId) === idOf(departmentId));
  if (existing) {
    Object.assign(existing, patch);
  } else {
    incident.departmentReviews.push({ departmentId, ...patch } as IDepartmentReview);
  }
};

/**
 * Overall status rolled up from the departments' current stages (for per-department work actions).
 * Involved departments with no active HOD are excluded: they can never progress, so they must not
 * hold the incident in a working status — this lets it reach PENDING_QUALITY_REVIEW for Quality to
 * review/close (it is still never auto-closed; closing stays an explicit Quality action).
 */
const rollupIncidentStatus = (
  incident: IIncident,
  investigations: Array<{ departmentId: mongoose.Types.ObjectId; status: string; findings?: string }>,
  excludeDepartmentIds: string[] = []
) => {
  const exclude = new Set(excludeDepartmentIds);
  const expected = expectedDepartmentIds({
    departmentId: idOf(incident.departmentId),
    notifiedDepartmentIds: (incident.notifiedDepartmentIds || []).map((d) => idOf(d)!),
  }).filter((d) => !exclude.has(d));
  return rollupWorkingStatus(
    expected,
    investigations.map((i) => ({ departmentId: idOf(i.departmentId)!, status: i.status, findings: i.findings })),
    incident.departmentReviews.map((r) => ({ departmentId: idOf(r.departmentId)!, stage: r.stage }))
  );
};

/** The department an HOD is acting as on an incident (see loadContext for the resolution order). */
const resolveActorDepartment = (user: JwtPayload, acting: string[], requested?: string): string | undefined => {
  if (requested && acting.includes(requested)) return requested;
  if (acting.length === 1) return acting[0];
  return user.departmentId;
};

const loadContext = async (incident: IIncident, user: JwtPayload, input: WorkflowInput) => {
  const [investigations, rca, rcaMeeting, capas] = await Promise.all([
    Investigation.find({ incidentId: incident._id }),
    RootCauseAnalysis.findOne({ incidentId: incident._id }),
    RcaMeeting.findOne({ incidentId: incident._id }),
    Capa.find({ incidentId: incident._id }),
  ]);

  if (input.categoryId) {
    const category = await IncidentCategory.findById(input.categoryId).select('active subcategories');
    if (!category || category.active === false) throw AppError.badRequest('Selected incident category does not exist');
    if (input.subcategoryCode && !category.subcategories.some((sc) => sc.code === input.subcategoryCode)) {
      throw AppError.badRequest('Selected subcategory does not belong to that category');
    }
  }

  let assignHodId: mongoose.Types.ObjectId | undefined;
  if (input.departmentId) {
    const dept = await Department.findById(input.departmentId);
    if (!dept) throw AppError.badRequest('Selected department does not exist');
    const hod = dept.hodUserId ? await User.findOne({ _id: dept.hodUserId, status: 'ACTIVE' }) : null;
    assignHodId = hod?._id as mongoose.Types.ObjectId | undefined;
  }

  // Involved departments with no active HOD can never complete their lane. They are excluded from the
  // rolled-up status, and Quality may skip them at close via an explicit "Close anyway" override.
  const notifiedIds = (incident.notifiedDepartmentIds || []).map((d) => idOf(d)!).filter(Boolean);
  let departmentsWithoutHod: string[] = [];
  if (notifiedIds.length) {
    const notifiedDepts = await Department.find({ _id: { $in: notifiedIds } }).select('hodUserId');
    const hodIds = notifiedDepts.map((d) => d.hodUserId).filter(Boolean);
    const activeHods = hodIds.length ? await User.find({ _id: { $in: hodIds }, status: 'ACTIVE' }).select('_id') : [];
    const activeHodSet = new Set(activeHods.map((u) => String(u._id)));
    departmentsWithoutHod = notifiedDepts
      .filter((d) => !d.hodUserId || !activeHodSet.has(String(d.hodUserId)))
      .map((d) => String(d._id));
  }

  // An HOD may head more than one of the incident's departments. Resolve which one they are acting
  // as: an explicit (validated) choice, else the single department they head on this incident, else
  // their home department (single-department HODs; unused for Quality, which heads none).
  const actorDepartmentId = resolveActorDepartment(user, actingDepartmentsOf(user, incident), input.actingDepartmentId);

  const ctx: WorkflowContext = {
    incident: {
      status: incident.status,
      reportedBy: idOf(incident.reportedBy)!,
      departmentId: idOf(incident.departmentId),
      notifiedDepartmentIds: (incident.notifiedDepartmentIds || []).map((d) => idOf(d)!),
      departmentsWithoutHod,
      requiresRca: incident.requiresRca,
      requiresCapa: incident.requiresCapa,
    },
    actor: { userId: user.userId, roles: user.roles || [], departmentId: actorDepartmentId },
    investigations: investigations.map((i) => ({
      departmentId: idOf(i.departmentId)!,
      status: i.status,
      findings: i.findings,
    })),
    departmentReviews: (incident.departmentReviews || []).map((r) => ({ departmentId: idOf(r.departmentId)!, stage: r.stage })),
    rca: rca ? { status: rca.status } : null,
    rcaMeeting: rcaMeeting ? { status: rcaMeeting.status } : null,
    capas: capas.map((c) => ({ id: c._id.toString(), status: c.status, ownerDepartmentId: idOf(c.ownerDepartmentId) })),
    input: {
      text: input.text,
      severity: input.severity,
      departmentHasActiveHod: Boolean(assignHodId),
      departmentIds: input.departmentIds,
      riskLikelihood: input.riskLikelihood,
      riskSeverity: input.riskSeverity,
      riskRationale: input.riskRationale,
      overrideSkipNoHod: input.overrideSkipNoHod,
    },
  };

  return { ctx, investigations, capas, assignHodId, departmentsWithoutHod, actorDepartmentId };
};

export class IncidentWorkflowService {
  /**
   * Performs a workflow action: checks status, actor and gate (incidentWorkflow.rules.ts),
   * applies the changes, and records the transition in the audit log.
   */
  static async perform(params: PerformParams): Promise<IIncident> {
    const { action, user, req } = params;
    const input = params.input ?? {};
    const text = input.text?.trim();

    const incident = await Incident.findById(params.incidentId);
    if (!incident) {
      throw AppError.notFound('Incident record not found');
    }

    const { ctx, investigations, capas, assignHodId, departmentsWithoutHod, actorDepartmentId } = await loadContext(
      incident,
      user,
      input
    );

    const check = checkTransition(action, ctx);
    if (!check.ok) {
      if (check.code === 'NOT_ALLOWED') throw AppError.forbidden(check.message);
      if (check.code === 'INVALID_STATE') throw AppError.conflict(check.message);
      throw AppError.badRequest(check.message);
    }

    const previousStatus = incident.status;
    const now = new Date();
    const actorId = new mongoose.Types.ObjectId(user.userId);
    const note = { by: actorId, at: now };
    // RETURN_TO_QUALITY records how much work it discarded (for the audit log).
    let returnDiscarded: { investigations: number; capas: number } | undefined;

    switch (action) {
      case 'REQUEST_INFO':
        incident.infoRequests.push({ question: text!, askedBy: actorId, askedAt: now });
        break;

      case 'RESPOND_INFO': {
        const open = [...incident.infoRequests].reverse().find((r) => !r.response);
        if (open) {
          open.response = text;
          open.respondedBy = actorId;
          open.respondedAt = now;
        }
        break;
      }

      case 'REJECT':
        incident.rejection = { reason: text!, ...note };
        break;

      case 'ASSIGN': {
        const severity = input.severity!;
        const departmentId = new mongoose.Types.ObjectId(input.departmentId);
        const notifiedDepartmentIds = (input.notifiedDepartmentIds || [])
          .filter((id) => id && id !== input.departmentId)
          .map((id) => new mongoose.Types.ObjectId(id));
        // Every involved department co-works the incident (its own investigation, CAPA and review
        // lane), so it must have an active HOD too — otherwise that lane is stuck with no one able
        // to act. The lead department's HOD is already checked by the ASSIGN gate above.
        if (notifiedDepartmentIds.length) {
          const involved = await Department.find({ _id: { $in: notifiedDepartmentIds } }).select('name hodUserId');
          const activeHods = await User.find({
            _id: { $in: involved.map((d) => d.hodUserId).filter(Boolean) },
            status: 'ACTIVE',
          }).select('_id');
          const activeHodIds = new Set(activeHods.map((u) => String(u._id)));
          const missing = involved.filter((d) => !d.hodUserId || !activeHodIds.has(String(d.hodUserId)));
          if (missing.length) {
            throw AppError.badRequest(
              `These involved departments have no active HOD: ${missing
                .map((d) => d.name)
                .join(', ')}. Assign an HOD to each before adding them.`
            );
          }
        }
        const intimatedUserIds = (input.intimatedUserIds || [])
          .filter(Boolean)
          .map((id) => new mongoose.Types.ObjectId(id));
        const actionDueAt = input.priority
          ? new Date(now.getTime() + PRIORITY_DEADLINE_HOURS[input.priority] * 60 * 60 * 1000)
          : undefined;
        // Quality corrects a wrongly chosen category; the reporter's original choice is kept once
        if (input.categoryId) {
          const subcategoryCode = input.subcategoryCode || undefined;
          const changed =
            String(incident.categoryId) !== input.categoryId || (incident.subcategoryCode || undefined) !== subcategoryCode;
          if (changed) {
            if (!incident.reportedCategoryId) {
              incident.reportedCategoryId = incident.categoryId;
              incident.reportedSubcategoryCode = incident.subcategoryCode;
            }
            incident.categoryId = new mongoose.Types.ObjectId(input.categoryId);
            incident.subcategoryCode = subcategoryCode;
          }
        }
        Object.assign(incident, severityRequirements(severity), {
          severity,
          departmentId,
          assignedHod: assignHodId,
          assignedBy: actorId,
          assignedAt: now,
          priority: input.priority,
          actionDueAt,
          notifiedDepartmentIds,
          intimatedUserIds,
        });
        incident.assignments.push({
          departmentId,
          hodUserId: assignHodId!,
          severity,
          priority: input.priority,
          remarks: text,
          notifiedDepartmentIds,
          intimatedUserIds,
          ...note,
        });
        break;
      }

      case 'RETURN_TO_QUALITY': {
        incident.hodReturns.push({ reason: text!, ...note });
        incident.departmentId = undefined;
        incident.assignedHod = undefined;
        incident.priority = undefined;
        incident.actionDueAt = undefined;
        incident.notifiedDepartmentIds = [];
        incident.intimatedUserIds = [];
        // The work so far was for the wrong department, so discard it: Quality re-triages a clean
        // incident. The reason stays in hodReturns and the audit log records what was discarded.
        const [invResult, capaResult] = await Promise.all([
          Investigation.deleteMany({ incidentId: incident._id }),
          Capa.deleteMany({ incidentId: incident._id }),
          RootCauseAnalysis.deleteMany({ incidentId: incident._id }),
        ]);
        incident.departmentReviews = [] as any;
        incident.closureSubmission = undefined;
        returnDiscarded = { investigations: invResult.deletedCount ?? 0, capas: capaResult.deletedCount ?? 0 };
        break;
      }

      case 'START_INVESTIGATION': {
        // One investigation record per department (lead or involved) — each starts their own.
        const myDepartmentId = actorDepartmentId ? new mongoose.Types.ObjectId(actorDepartmentId) : incident.departmentId;
        const alreadyStarted = investigations.some((i) => idOf(i.departmentId) === idOf(myDepartmentId));
        if (!alreadyStarted) {
          const dueDate = new Date(now);
          dueDate.setDate(dueDate.getDate() + INVESTIGATION_DUE_DAYS);
          await Investigation.create({
            incidentId: incident._id,
            departmentId: myDepartmentId,
            investigatorId: actorId,
            startedAt: now,
            dueDate,
            status: 'IN_PROGRESS',
          });
        }
        break;
      }

      case 'SUBMIT_CLOSURE': {
        // A department submits its OWN CAPA for review — it enters the review lane as SUBMITTED.
        const dept = actorDepartmentId ? new mongoose.Types.ObjectId(actorDepartmentId) : incident.departmentId!;
        upsertDepartmentReview(incident, dept, { stage: 'SUBMITTED', summary: text, submittedBy: actorId, submittedAt: now });
        incident.closureSubmission = { summary: text!, ...note };
        break;
      }

      case 'REVIEW_RETURN':
      case 'REVIEW_ACCEPT_DEPT': {
        // Quality reviews ONE department. Accept → its completed CAPAs become EFFECTIVE and the
        // department is ACCEPTED. Return → its completed CAPAs go back to OPEN for rework and the
        // department is RETURNED. Other departments are untouched; the incident is not closed here.
        const accepted = action === 'REVIEW_ACCEPT_DEPT';
        const target = new mongoose.Types.ObjectId(input.departmentIds![0]);
        const targetId = target.toString();
        const deptCapaIds = capas
          .filter((c) => idOf(c.ownerDepartmentId) === targetId && c.status === 'DONE')
          .map((c) => c._id);
        if (deptCapaIds.length > 0) {
          await Capa.updateMany(
            { _id: { $in: deptCapaIds } },
            {
              $set: {
                status: accepted ? 'EFFECTIVE' : 'OPEN',
                verification: { verifiedBy: actorId, verifiedAt: now, effective: accepted, remarks: text },
              },
            }
          );
        }
        upsertDepartmentReview(incident, target, {
          stage: accepted ? 'ACCEPTED' : 'RETURNED',
          reviewRemarks: text,
          reviewedBy: actorId,
          reviewedAt: now,
        });
        incident.qualityReviews.push({
          decision: accepted ? 'ACCEPTED' : 'RETURNED',
          remarks: text!,
          departmentIds: [target],
          ...note,
        });
        break;
      }

      case 'REVIEW_ACCEPT': {
        // Final close: every department is already accepted. Any still-DONE CAPAs become effective,
        // then record the closure, the one incident-wide risk assessment and the quality score.
        const doneCapaIds = capas.filter((c) => c.status === 'DONE').map((c) => c._id);
        if (doneCapaIds.length > 0) {
          await Capa.updateMany(
            { _id: { $in: doneCapaIds } },
            { $set: { status: 'EFFECTIVE', verification: { verifiedBy: actorId, verifiedAt: now, effective: true, remarks: text } } }
          );
        }
        incident.qualityReviews.push({ decision: 'ACCEPTED', remarks: text!, ...note });
        incident.closedAt = now;
        incident.closedBy = actorId;
        incident.closureRemarks = text;
        const reworkCount =
          incident.hodReturns.length + incident.qualityReviews.filter((r) => r.decision === 'RETURNED').length;
        incident.qualityScore = computeQualityScore({
          reportedAt: incident.reportedAt,
          closedAt: now,
          severity: incident.severity,
          reworkCount,
          capaTypes: capas.map((c) => c.type),
        });
        const riskScore = input.riskLikelihood! * input.riskSeverity!;
        incident.riskAssessment = {
          likelihood: input.riskLikelihood!,
          severity: input.riskSeverity!,
          score: riskScore,
          band: riskBandFor(riskScore),
          rationale: input.riskRationale,
          assessedBy: actorId,
          assessedAt: now,
        };
        break;
      }

      case 'COMPLETE_INVESTIGATION':
        break;

      case 'REQUEST_RCA':
        incident.rcaRequestedAt = now;
        incident.rcaRequestedBy = actorId;
        incident.rcaRequestRemarks = text;
        incident.requiresRca = true;
        incident.rcaProposedMeetingAt = input.rcaProposedMeetingAt;
        incident.rcaProposedLocation = input.rcaProposedLocation;
        incident.rcaAdditionalAttendeeIds = (input.rcaAdditionalAttendeeIds || []).map((id) => new mongoose.Types.ObjectId(id));
        if (input.rcaHeadId) {
          incident.rcaHeadId = new mongoose.Types.ObjectId(input.rcaHeadId);
        }
        break;

      case 'SUBMIT_RCA':
        incident.rcaSubmittedAt = now;
        incident.rcaSubmittedBy = actorId;
        incident.rcaSubmissionRemarks = text;
        break;
    }

    incident.status = DYNAMIC_STATUS_ACTIONS.has(action)
      ? rollupIncidentStatus(incident, investigations, departmentsWithoutHod)
      : check.to;

    try {
      await incident.save();
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError) {
        throw AppError.conflict('This incident was changed by someone else. Reload it and try again.');
      }
      throw error;
    }

    await recordAuditLog({
      userId: user.userId,
      action: `INCIDENT_${action}`,
      entityType: 'INCIDENT',
      entityId: incident._id.toString(),
      previousValue: { status: previousStatus },
      newValue: {
        status: incident.status,
        text,
        ...(action === 'ASSIGN'
          ? {
              departmentId: input.departmentId,
              notifiedDepartmentIds: input.notifiedDepartmentIds,
              intimatedUserIds: input.intimatedUserIds,
              severity: input.severity,
              priority: input.priority,
              categoryId: input.categoryId,
              subcategoryCode: input.subcategoryCode,
            }
          : {}),
        ...(action === 'REVIEW_ACCEPT' && input.overrideSkipNoHod
          ? { closedSkippingNoHodDepartments: departmentsWithoutHod }
          : {}),
        ...(action === 'RETURN_TO_QUALITY' && returnDiscarded ? { discarded: returnDiscarded } : {}),
      },
      req,
    });

    // Tell the next person there is work (never blocks or undoes the action)
    await notifyWorkflowEvent(action, incident, user, text, { departmentId: input.departmentIds?.[0] });

    return incident;
  }

  /** Records the initial submission by staff in the audit log (start of the timeline). */
  static async recordSubmission(incident: IIncident, user: JwtPayload, req?: Request): Promise<void> {
    await recordAuditLog({
      userId: user.userId,
      action: 'INCIDENT_SUBMITTED',
      entityType: 'INCIDENT',
      entityId: incident._id.toString(),
      newValue: { status: incident.status, severity: incident.initialSeverity },
      req,
    });
    await notifyWorkflowEvent('SUBMITTED', incident, user);
    // Private owner alert (backend only, never recorded or shown in the app). Fire-and-forget so the
    // WAHA send queue can never delay the reporter's response; the function swallows its own errors.
    void sendIncidentOwnerAlert(incident);
    // Recorded WATI alert to the hand-picked people (Admin → Master → Alert recipients). Shows on the
    // WhatsApp Delivery screen. Fire-and-forget; the function swallows its own errors.
    void notifyNewIncidentAlertUsers(incident);
  }

  /** Workflow actions this user can attempt on the incident right now (gates are checked on submit). */
  static availableActions(incident: IIncident, user: JwtPayload): WorkflowAction[] {
    // Act as a department this user heads on this incident, so an HOD who heads one of the involved
    // (not lead) departments still sees their actions. Which one does not matter here — gates are
    // checked on submit — so the first is enough when they head several.
    const acting = actingDepartmentsOf(user, incident);
    const actorDepartmentId = acting.length ? acting[0] : user.departmentId;
    return availableActions({
      incident: {
        status: incident.status,
        reportedBy: idOf(incident.reportedBy)!,
        departmentId: idOf(incident.departmentId),
        notifiedDepartmentIds: (incident.notifiedDepartmentIds || []).map((d) => idOf(d)!),
        requiresRca: incident.requiresRca,
        requiresCapa: incident.requiresCapa,
      },
      actor: { userId: user.userId, roles: user.roles || [], departmentId: actorDepartmentId },
      capas: [],
    });
  }

  /** Status history built from the audit log, oldest first. */
  static async timeline(incidentId: string) {
    const logs = await AuditLog.find({
      entityType: 'INCIDENT',
      entityId: incidentId,
      action: /^INCIDENT_/,
    })
      .sort({ timestamp: 1 })
      .populate('userId', 'name designation');

    return logs.map((log) => {
      const action = log.action.replace(/^INCIDENT_/, '');
      const rule = TRANSITIONS[action as WorkflowAction];
      return {
        action,
        label: rule?.label ?? (action === 'SUBMITTED' ? 'Staff reports the incident' : action),
        fromStatus: (log.previousValue as any)?.status,
        toStatus: (log.newValue as any)?.status,
        text: (log.newValue as any)?.text,
        by: log.userId,
        at: log.timestamp,
      };
    });
  }
}
