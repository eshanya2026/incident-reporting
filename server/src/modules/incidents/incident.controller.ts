import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import {
  AFFECTED_PERSON_TYPES,
  Incident,
  IIncident,
  INCIDENT_PRIORITIES,
  INCIDENT_STATUSES,
  PATIENT_AFFECTED_TYPES,
  severityRequirements,
} from './incident.model.js';
import { Department } from '../departments/department.model.js';
import { Location } from '../locations/location.model.js';
import { User } from '../users/user.model.js';
import { Role } from '../roles/role.model.js';
import { Investigation } from '../investigations/investigation.model.js';
import { departmentStageOf, expectedDepartmentIds } from './incidentProgress.js';
import { IncidentWorkflowService, WorkflowInput } from './incidentWorkflow.service.js';
import { WorkflowAction } from './incidentWorkflow.rules.js';
import { RcaMeeting } from '../rca/rcaMeeting.model.js';
import { computeDefaultAttendees } from '../rca/rcaMeeting.controller.js';
import { notifyRcaMeetingScheduled } from '../notifications/workflowNotifications.js';
import { AppError } from '../../common/errors/appError.js';
import { sendSuccess } from '../../common/helpers/response.js';
import { getNextSequence } from '../../common/models/counter.model.js';
import {
  canViewIncident,
  departmentIdsOf,
  hasPermission,
  incidentScopeFilter,
  loadIncidentForView,
} from '../../common/helpers/incidentAccess.js';
import { PERMISSIONS, ROLE_CODES } from '../../common/enums/permissions.js';
import { JwtPayload } from '../auth/auth.utils.js';
import { assertAttachmentsUsable, linkAttachments } from '../attachments/attachmentAccess.js';
import { canSeeReporterOf, redactReporter, REPORTER_TIMELINE_ACTIONS } from '../../common/helpers/reporterPrivacy.js';

const objectId = (what: string) =>
  z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), `${what} is not a valid ID`);
const requiredText = (what: string) => z.string().trim().min(1, `${what} is required`).max(5000);

const createIncidentSchema = z.object({
  incidentDateTime: z.string().or(z.date()),
  // Where the incident happened. The responsible department is chosen later by Quality.
  occurredInDepartmentId: objectId('Department where the incident occurred'),
  locationId: objectId('Location'),
  floor: z.string().optional(),
  zone: z.string().optional(),
  specificLocation: z.string().trim().max(200).optional(),
  categoryId: objectId('Incident category'),
  subcategoryCode: z.string().optional(),
  // Who the incident affected; patientInvolved/patient are derived from this (see below)
  affectedPersonType: z.enum(AFFECTED_PERSON_TYPES, { errorMap: () => ({ message: 'Select the affected person' }) }),
  affectedOtherDetail: z.string().trim().max(200).optional(),
  patient: z
    .object({
      uhid: z.string().optional(),
      ipNumber: z.string().optional(),
      name: z.string().optional(),
      age: z.number().optional(),
      gender: z.string().optional(),
      ward: z.string().optional(),
      bed: z.string().optional(),
      consultant: z.string().optional(),
      admissionDate: z.string().or(z.date()).optional(),
    })
    .optional(),
  // VISITOR_FAMILY / EMPLOYEE details (patients use `patient` above instead)
  affectedPersonDetail: z
    .object({
      name: z.string().trim().optional(),
      contactNumber: z.string().trim().optional(),
      relationship: z.string().trim().optional(),
      employeeId: z.string().trim().optional(),
      designation: z.string().trim().optional(),
      departmentId: objectId('Department').optional(),
    })
    .optional(),
  title: z.string().trim().min(3, 'Incident title is required'),
  description: z.string().trim().min(5, 'Incident description is required'),
  witness: z.string().trim().max(500).optional(),
  immediateAction: z.string().optional(),
  remarks: z.string().trim().max(2000).optional(),
  severity: z.number().int().min(1).max(5).default(1),
  attachments: z.array(z.string()).optional(),
});

// ---------- Response shaping ----------

export const populateDetail = (query: any) =>
  query
    .populate('reportedBy', 'name email designation employeeId phone')
    .populate('departmentId', 'name code hodUserId')
    .populate('notifiedDepartmentIds', 'name code hodUserId')
    .populate('intimatedUserIds', 'name email designation phone departmentId')
    .populate('reportingDepartmentId', 'name code')
    .populate('occurredInDepartmentId', 'name code')
    .populate('affectedPersonDetail.departmentId', 'name code')
    .populate('locationId', 'name code type floor zone')
    .populate('categoryId', 'name code domain subcategories')
    .populate('reportedCategoryId', 'name code domain subcategories')
    .populate('assignedHod', 'name email designation')
    .populate('assignedBy', 'name designation')
    .populate('assignments.departmentId', 'name code')
    .populate('assignments.notifiedDepartmentIds', 'name code')
    .populate('assignments.intimatedUserIds', 'name designation')
    .populate('assignments.hodUserId', 'name')
    .populate('assignments.by', 'name')
    .populate('infoRequests.askedBy', 'name')
    .populate('hodReturns.by', 'name')
    .populate('closureSubmission.by', 'name')
    .populate('qualityReviews.by', 'name')
    .populate('qualityReviews.departmentIds', 'name')
    .populate('rejection.by', 'name')
    .populate('closedBy', 'name email designation')
    .populate('riskAssessment.assessedBy', 'name designation')
    .populate('rcaHeadId', 'name email designation employeeId')
    .populate('rcaRequestedBy', 'name designation')
    .populate('rcaSubmittedBy', 'name designation')
    .populate('attachments', 'originalName mimeType size createdAt');

const populateList = (query: any) =>
  query
    .populate('reportedBy', 'name designation employeeId')
    .populate('departmentId', 'name code')
    .populate('notifiedDepartmentIds', 'name code')
    .populate('intimatedUserIds', 'name designation')
    .populate('occurredInDepartmentId', 'name code')
    .populate('locationId', 'name code floor zone')
    .populate('categoryId', 'name code')
    .populate('assignedHod', 'name email')
    .populate('rcaHeadId', 'name email designation');

/** Staff only see the parts of an incident listed here (decision D6). */
const isStaffView = (user: JwtPayload | undefined) =>
  hasPermission(user, PERMISSIONS.INCIDENT_READ_OWN) && !hasPermission(user, PERMISSIONS.INCIDENT_READ_ALL);

const pick = (obj: any, keys: string[]) => Object.fromEntries(keys.filter((k) => obj?.[k] !== undefined).map((k) => [k, obj[k]]));

const toStaffView = (incident: any) => ({
  ...pick(incident, [
    '_id',
    'incidentNumber',
    'reportedAt',
    'incidentDateTime',
    'reportedBy',
    'reportingDepartmentId',
    'occurredInDepartmentId',
    'locationId',
    'floor',
    'zone',
    'specificLocation',
    'categoryId',
    'subcategoryCode',
    'affectedPersonType',
    'affectedOtherDetail',
    'patientInvolved',
    'patient',
    'affectedPersonDetail',
    'title',
    'description',
    'witness',
    'immediateAction',
    'remarks',
    'initialSeverity',
    'status',
    'attachments',
    'availableActions',
    'createdAt',
    'updatedAt',
  ]),
  // Current owner: the responsible department's name only
  departmentId: incident.departmentId ? pick(incident.departmentId, ['_id', 'name', 'code']) : undefined,
  notifiedDepartmentIds: (incident.notifiedDepartmentIds || []).map((d: any) => pick(d, ['_id', 'name', 'code'])),
  intimatedUserIds: (incident.intimatedUserIds || []).map((u: any) => pick(u, ['_id', 'name', 'designation'])),
  infoRequests: (incident.infoRequests || []).map((r: any) => pick(r, ['_id', 'question', 'askedAt', 'response', 'respondedAt'])),
  rejection: incident.rejection ? pick(incident.rejection, ['reason', 'at']) : undefined,
  // Final closure summary (Quality's closing remarks)
  ...(incident.status === 'CLOSED' ? pick(incident, ['closureRemarks', 'closedAt', 'qualityScore']) : {}),
});

const idOfDept = (v: any): string | undefined => (v ? (v._id ?? v).toString() : undefined);

/**
 * Each involved department's current stage across its own investigation → CAPA → review lane, with
 * its name — so the detail page can show the per-department lanes and the HOD/Quality controls
 * without re-deriving the state on the client.
 */
const departmentProgressOf = async (incident: IIncident) => {
  const expected = expectedDepartmentIds({
    departmentId: idOfDept(incident.departmentId),
    notifiedDepartmentIds: (incident.notifiedDepartmentIds || []).map((d) => idOfDept(d)!),
  });
  if (expected.length === 0) return [];
  const investigations = await Investigation.find({ incidentId: incident._id }).select('departmentId status findings');
  const invLite = investigations.map((i) => ({ departmentId: idOfDept(i.departmentId)!, status: i.status, findings: i.findings }));
  const reviewLite = (incident.departmentReviews || []).map((r) => ({ departmentId: idOfDept(r.departmentId)!, stage: r.stage }));
  const nameOf = (deptId: string): string | undefined => {
    const lead: any = incident.departmentId;
    if (idOfDept(lead) === deptId) return lead?.name;
    const inv: any = (incident.notifiedDepartmentIds || []).find((d: any) => idOfDept(d) === deptId);
    return inv?.name;
  };
  // Which of these departments currently have an active HOD (the populated department carries only
  // the HOD's id, so look the users up). Used by the UI to flag "No HOD" lanes and to offer the
  // "Close anyway" override for involved departments that can never complete their review.
  const deptObjs = [incident.departmentId, ...(incident.notifiedDepartmentIds || [])].filter(Boolean) as any[];
  const hodIdByDept = new Map<string, string | null>();
  for (const d of deptObjs) hodIdByDept.set(idOfDept(d)!, d.hodUserId ? String(d.hodUserId) : null);
  const hodIds = [...hodIdByDept.values()].filter(Boolean) as string[];
  const activeHods = hodIds.length ? await User.find({ _id: { $in: hodIds }, status: 'ACTIVE' }).select('_id') : [];
  const activeHodSet = new Set(activeHods.map((u: any) => String(u._id)));
  const hasHod = (deptId: string): boolean => {
    const h = hodIdByDept.get(deptId);
    return Boolean(h && activeHodSet.has(h));
  };
  return expected.map((deptId) => ({
    departmentId: deptId,
    name: nameOf(deptId),
    stage: departmentStageOf(deptId, invLite, reviewLite),
    hasHod: hasHod(deptId),
  }));
};

/** Full incident as returned by the API, with the actions this user can take now. */
const incidentDetail = async (id: string, user: JwtPayload): Promise<any> => {
  const incident: IIncident | null = await populateDetail(Incident.findById(id));
  if (!incident) {
    throw AppError.notFound('Incident record not found');
  }
  if (!canViewIncident(user, incident)) {
    throw AppError.forbidden('You do not have access to this incident');
  }
  const detail = {
    ...incident.toObject(),
    availableActions: IncidentWorkflowService.availableActions(incident, user),
    departmentProgress: await departmentProgressOf(incident),
  };
  return redactReporter(isStaffView(user) ? toStaffView(detail) : detail, user);
};

/** Every incident list goes through here: staff view (D6) and reporter confidentiality. */
const shapeList = (incidents: any[], user: JwtPayload | undefined) =>
  incidents.map((i) => {
    const obj = typeof i.toObject === 'function' ? i.toObject() : i;
    return redactReporter(isStaffView(user) ? toStaffView(obj) : obj, user);
  });

// ---------- Reporting and reading ----------

/** Staff reports an incident. It goes to Quality's triage inbox (SUBMITTED). */
export const createIncident = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = req.user!;
    const data = createIncidentSchema.parse(req.body);

    if (!(await Department.exists({ _id: data.occurredInDepartmentId }))) {
      throw AppError.badRequest('Department where the incident occurred was not found');
    }
    const loc = await Location.findById(data.locationId);
    if (!loc) {
      throw AppError.badRequest('Location not found');
    }
    const attachmentIds = await assertAttachmentsUsable(data.attachments, user.userId, 'INCIDENT');

    const year = new Date().getFullYear();
    const seq = await getNextSequence(`incident_${year}`);
    const incidentNumber = `INC-${year}-${seq.toString().padStart(6, '0')}`;

    // The reporter's severity is provisional until Quality confirms it at assignment
    const severity = data.severity;
    const floor = data.floor || loc.floor;
    const zone = data.zone || loc.zone;

    const incident = await Incident.create({
      incidentNumber,
      reportedBy: user.userId,
      reportedAt: new Date(),
      incidentDateTime: new Date(data.incidentDateTime),
      reportingDepartmentId: user.departmentId,
      occurredInDepartmentId: data.occurredInDepartmentId,
      locationId: data.locationId,
      floor,
      zone,
      specificLocation: data.specificLocation || undefined,
      categoryId: data.categoryId,
      subcategoryCode: data.subcategoryCode,
      affectedPersonType: data.affectedPersonType,
      affectedOtherDetail: data.affectedPersonType === 'OTHER' ? data.affectedOtherDetail : undefined,
      patientInvolved: PATIENT_AFFECTED_TYPES.includes(data.affectedPersonType),
      patient: PATIENT_AFFECTED_TYPES.includes(data.affectedPersonType) ? data.patient : undefined,
      affectedPersonDetail: ['VISITOR_FAMILY', 'EMPLOYEE', 'OTHER'].includes(data.affectedPersonType)
        ? data.affectedPersonDetail
        : undefined,
      title: data.title,
      description: data.description,
      witness: data.witness || undefined,
      immediateAction: data.immediateAction,
      remarks: data.remarks || undefined,
      initialSeverity: severity,
      severity,
      ...severityRequirements(severity),
      status: 'SUBMITTED',
      attachments: attachmentIds,
    });

    await linkAttachments(attachmentIds, 'INCIDENT', incident._id);
    await IncidentWorkflowService.recordSubmission(incident, user, req);

    sendSuccess(res, await incidentDetail(incident._id.toString(), user), 'Incident reported successfully', 201);
  } catch (error) {
    next(error);
  }
};

export const getIncidents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 25, 200);
    const { status, departmentId, categoryId, search, mine } = req.query as Record<string, string>;
    const severity = req.query.severity ? parseInt(req.query.severity as string) : undefined;

    const query: any = { $and: [incidentScopeFilter(req.user)] };

    if (status) query.status = status;
    if (departmentId) query.departmentId = departmentId; // responsible department
    if (categoryId) query.categoryId = categoryId;
    if (severity) query.severity = severity;
    if (mine === 'true') query.reportedBy = req.user?.userId;

    if (search) {
      query.$and.push({
        $or: [
          { incidentNumber: { $regex: search, $options: 'i' } },
          { title: { $regex: search, $options: 'i' } },
          { description: { $regex: search, $options: 'i' } },
          { 'patient.uhid': { $regex: search, $options: 'i' } },
          { 'patient.ipNumber': { $regex: search, $options: 'i' } },
          { 'patient.name': { $regex: search, $options: 'i' } },
        ],
      });
    }

    const total = await Incident.countDocuments(query);
    const incidents = await populateList(Incident.find(query))
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    sendSuccess(res, shapeList(incidents, req.user), 'Incidents retrieved successfully', 200, {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
};

export const getIncidentById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, await incidentDetail(req.params.id as string, req.user!), 'Incident details retrieved');
  } catch (error) {
    next(error);
  }
};

/** Status history (from the audit log). Staff see status changes and their own Q&A only. */
export const getIncidentTimeline = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const incident = await loadIncidentForView(req, req.params.id as string);
    let timeline: Array<Record<string, any>> = await IncidentWorkflowService.timeline(incident._id.toString());

    if (isStaffView(req.user)) {
      // Staff see milestones only (D6): no investigation, CAPA or review steps, no names,
      // and text only for their own Q&A, a rejection reason and the final closure remarks
      const milestonesForStaff = ['SUBMITTED', 'REQUEST_INFO', 'RESPOND_INFO', 'REJECT', 'ASSIGN', 'REVIEW_ACCEPT'];
      const textVisibleToStaff = ['REQUEST_INFO', 'RESPOND_INFO', 'REJECT', 'REVIEW_ACCEPT'];
      timeline = timeline
        .filter((t) => milestonesForStaff.includes(t.action))
        .map((t) => ({
          ...t,
          by: undefined,
          text: textVisibleToStaff.includes(t.action) ? t.text : undefined,
        }));
    }

    // Reporter confidentiality: hide who submitted / answered Quality's questions
    if (!canSeeReporterOf(req.user, incident)) {
      timeline = timeline.map((t) => (REPORTER_TIMELINE_ACTIONS.includes(t.action) ? { ...t, by: undefined, byHidden: true } : t));
    }

    sendSuccess(res, timeline, 'Incident timeline retrieved');
  } catch (error) {
    next(error);
  }
};

// ---------- Work queues ----------

const QUEUE_LIMIT = 200;

/** Quality's triage inbox: new reports (default) or those waiting for the reporter (status=INFO_REQUESTED). */
export const getTriageQueue = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const status = req.query.status === 'INFO_REQUESTED' ? 'INFO_REQUESTED' : 'SUBMITTED';
    const incidents = await populateList(Incident.find({ status })).sort({ reportedAt: 1 }).limit(QUEUE_LIMIT);
    sendSuccess(res, shapeList(incidents, req.user), 'Triage queue retrieved', 200, { total: incidents.length });
  } catch (error) {
    next(error);
  }
};

/** Statuses in which the HOD's priority deadline (actionDueAt) applies: the department is still working it. */
export const HOD_WORK_STATUSES = ['ASSIGNED', 'UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS'];

/**
 * Quality's review queue: incidents the HOD submitted for closure, awaiting RCA, or (status=OVERDUE)
 * still with the department past the deadline set by the priority Quality gave at assignment.
 */
export const getReviewQueue = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!hasPermission(req.user, PERMISSIONS.REVIEW_QUEUE_VIEW)) {
      throw AppError.forbidden('You do not have access to the review queue');
    }
    if (req.query.status === 'OVERDUE') {
      const overdue = await populateList(Incident.find({ status: { $in: HOD_WORK_STATUSES }, actionDueAt: { $lt: new Date() } }))
        .sort({ actionDueAt: 1 })
        .limit(QUEUE_LIMIT);
      sendSuccess(res, shapeList(overdue, req.user), 'Overdue incidents retrieved', 200, { total: overdue.length });
      return;
    }
    const status = req.query.status === 'RCA_REQUESTED' ? 'RCA_REQUESTED' : 'PENDING_QUALITY_REVIEW';
    const sortField = status === 'RCA_REQUESTED' ? { rcaRequestedAt: 1, updatedAt: 1 } : { 'closureSubmission.at': 1 };
    const incidents = await populateList(Incident.find({ status }))
      .sort(sortField as any)
      .limit(QUEUE_LIMIT);
    sendSuccess(res, shapeList(incidents, req.user), 'Review queue retrieved', 200, { total: incidents.length });
  } catch (error) {
    next(error);
  }
};

/** Active RCA Heads eligible to be assigned to schedule and run an RCA meeting. */
export const getRcaHeads = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const role = await Role.findOne({ code: ROLE_CODES.RCA_HEAD }).select('_id');
    const members = await User.find({ roles: role?._id, status: 'ACTIVE' })
      .select('name email designation employeeId')
      .sort({ name: 1 });
    sendSuccess(res, members, 'RCA Heads retrieved');
  } catch (error) {
    next(error);
  }
};

/** HOD's queue: incidents currently assigned to their department (optionally one status). */
export const getMyDepartmentIncidents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const deptSet = departmentIdsOf(req.user);
    if (deptSet.length === 0) {
      throw AppError.badRequest('Your account has no department');
    }
    // An HOD may head more than one department. Optional ?departmentId= narrows the list to one of
    // the departments they head; omitted, it returns incidents across all of them.
    let scopeIds = deptSet;
    const only = typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined;
    if (only) {
      if (!deptSet.includes(only)) {
        throw AppError.forbidden('You do not head that department');
      }
      scopeIds = [only];
    }
    const query: any = {
      $or: [{ departmentId: { $in: scopeIds } }, { notifiedDepartmentIds: { $in: scopeIds } }],
    };
    const status = req.query.status as string;
    if (status) {
      if (!(INCIDENT_STATUSES as readonly string[]).includes(status)) {
        throw AppError.badRequest('Unknown status');
      }
      query.status = status;
    }
    const incidents = await populateList(Incident.find(query)).sort({ assignedAt: 1 }).limit(QUEUE_LIMIT);
    // The departments this user heads, so the client can offer a per-department filter.
    const departments = await Department.find({ _id: { $in: deptSet } })
      .select('name code')
      .sort({ name: 1 })
      .lean();
    sendSuccess(res, shapeList(incidents, req.user), 'Department incidents retrieved', 200, {
      total: incidents.length,
      departments: departments.map((d) => ({ id: d._id.toString(), name: d.name, code: (d as any).code })),
    });
  } catch (error) {
    next(error);
  }
};

/** Incidents still being worked (not closed or rejected). */
const OPEN_FOR_CC = ['SUBMITTED', 'INFO_REQUESTED', 'ASSIGNED', 'UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS', 'PENDING_QUALITY_REVIEW', 'RCA_REQUESTED'];

/**
 * GET /incidents/copied-to-me — incidents Quality copied (intimated, CC) this user on, now or in an
 * earlier assignment, newest first. Read-only for them, reporter hidden as everywhere else.
 * `?status=open|closed`, `?search=`. meta: total, open.
 */
export const getCopiedToMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = new mongoose.Types.ObjectId(req.user!.userId);
    const base: any = { $or: [{ intimatedUserIds: userId }, { 'assignments.intimatedUserIds': userId }] };
    const query: any = { $and: [base] };
    const status = String(req.query.status || '');
    if (status === 'open') query.$and.push({ status: { $in: OPEN_FOR_CC } });
    if (status === 'closed') query.$and.push({ status: { $in: ['CLOSED', 'REJECTED'] } });
    const search = String(req.query.search || '').trim().slice(0, 100);
    if (search) {
      const re = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      query.$and.push({ $or: [{ incidentNumber: re }, { title: re }] });
    }
    const [incidents, total, open] = await Promise.all([
      populateList(Incident.find(query)).populate('assignments.by', 'name').sort({ updatedAt: -1 }).limit(QUEUE_LIMIT),
      Incident.countDocuments(base),
      Incident.countDocuments({ $and: [base, { status: { $in: OPEN_FOR_CC } }] }),
    ]);
    const me = String(userId);
    const rows = incidents.map((inc: any) => {
      // When (and by whom) they were copied: the latest assignment that named them
      const copiedIn = [...(inc.assignments || [])].reverse().find((a: any) => (a.intimatedUserIds || []).some((u: any) => String(u?._id ?? u) === me));
      const shaped = shapeList([inc], req.user)[0];
      return {
        ...shaped,
        copiedAt: copiedIn?.at ?? inc.assignedAt ?? inc.updatedAt,
        copiedBy: copiedIn?.by?.name ?? null,
      };
    });
    rows.sort((a: any, b: any) => +new Date(b.copiedAt) - +new Date(a.copiedAt));
    sendSuccess(res, rows, 'Incidents copied to you', 200, { total, open });
  } catch (error) {
    next(error);
  }
};

// ---------- Workflow actions ----------

/**
 * Builds an endpoint for one workflow action: validates the body, checks the user may see the
 * incident (so its status is not revealed to others), performs the action through the workflow
 * service (which checks role, status and conditions) and returns the updated incident.
 */
const workflowEndpoint =
  <S extends z.ZodTypeAny>(
    schema: S,
    toAction: (body: z.infer<S>) => { action: WorkflowAction; input: WorkflowInput },
    message: string
  ) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = schema.parse(req.body ?? {});
      const incidentId = req.params.id as string;
      await loadIncidentForView(req, incidentId);
      const { action, input } = toAction(body);
      await IncidentWorkflowService.perform({ incidentId, action, user: req.user!, input, req });
      sendSuccess(res, await incidentDetail(incidentId, req.user!), message);
    } catch (error) {
      next(error);
    }
  };

/** Quality asks the reporter for more information: SUBMITTED → INFO_REQUESTED. */
export const requestInfo = workflowEndpoint(
  z.object({ question: requiredText('A question for the reporter') }),
  (b) => ({ action: 'REQUEST_INFO', input: { text: b.question } }),
  'Information requested from the reporter'
);

/** Reporter answers: INFO_REQUESTED → SUBMITTED. */
export const respondToInfoRequest = workflowEndpoint(
  z.object({ response: requiredText('A response') }),
  (b) => ({ action: 'RESPOND_INFO', input: { text: b.response } }),
  'Response sent to Quality'
);

/** Quality rejects the report: SUBMITTED → REJECTED. */
export const rejectIncident = workflowEndpoint(
  z.object({ reason: requiredText('A rejection reason') }),
  (b) => ({ action: 'REJECT', input: { text: b.reason } }),
  'Incident rejected'
);

/** Quality confirms severity and assigns the responsible department's HOD: SUBMITTED → ASSIGNED. */
export const assignIncident = workflowEndpoint(
  z.object({
    departmentId: objectId('Responsible department'),
    notifiedDepartmentIds: z.array(objectId('Involved department')).optional().default([]),
    intimatedUserIds: z.array(objectId('Intimated user')).optional().default([]),
    severity: z.number().int().min(1).max(5),
    priority: z.enum(INCIDENT_PRIORITIES).optional(),
    remarks: z.string().trim().max(5000).optional(),
    // Quality may correct the category the reporter chose
    categoryId: objectId('Incident category').optional(),
    subcategoryCode: z.string().trim().optional().nullable(),
  }),
  (b) => ({
    action: 'ASSIGN',
    input: {
      departmentId: b.departmentId,
      notifiedDepartmentIds: b.notifiedDepartmentIds,
      intimatedUserIds: b.intimatedUserIds,
      severity: b.severity,
      priority: b.priority,
      categoryId: b.categoryId,
      subcategoryCode: b.subcategoryCode,
      text: b.remarks,
    },
  }),
  'Incident assigned to the department HOD'
);

/** HOD returns a wrongly assigned incident: ASSIGNED → SUBMITTED. */
export const returnToQuality = workflowEndpoint(
  z.object({ reason: requiredText('A reason') }),
  (b) => ({ action: 'RETURN_TO_QUALITY', input: { text: b.reason } }),
  'Incident returned to Quality'
);

/** HOD submits for Quality review: UNDER_INVESTIGATION / CAPA_IN_PROGRESS → PENDING_QUALITY_REVIEW. */
export const submitForClosure = workflowEndpoint(
  z.object({ summary: requiredText('A closure summary'), departmentId: objectId('Department').optional() }),
  (b) => ({ action: 'SUBMIT_CLOSURE', input: { text: b.summary, actingDepartmentId: b.departmentId } }),
  'Incident submitted for Quality review'
);

/**
 * Quality reviews, per department: ACCEPT_DEPT accepts one department's CAPA, RETURN sends one
 * department back for rework (both keep the incident open for the others), ACCEPT is the final
 * close once every department is accepted, and REQUEST_RCA opens an RCA.
 */
export const reviewIncident = workflowEndpoint(
  z.object({
    decision: z.enum(['ACCEPT', 'ACCEPT_DEPT', 'RETURN', 'REQUEST_RCA']),
    remarks: requiredText('Review remarks'),
    rcaHeadId: z.string().optional(),
    // ACCEPT_DEPT / RETURN: the single department being accepted or sent back.
    departmentIds: z.array(objectId('Department')).optional(),
    // ACCEPT (final close): likelihood × severity risk rating, required before closing (see incident.model.ts).
    riskLikelihood: z.number().int().min(1).max(5).optional(),
    riskSeverity: z.number().int().min(1).max(5).optional(),
    riskRationale: z.string().trim().max(2000).optional(),
    // ACCEPT (final close): "Close anyway" — close while skipping involved departments with no active HOD.
    overrideSkipNoHod: z.boolean().optional(),
  }),
  (b) => ({
    action:
      b.decision === 'ACCEPT'
        ? 'REVIEW_ACCEPT'
        : b.decision === 'ACCEPT_DEPT'
        ? 'REVIEW_ACCEPT_DEPT'
        : b.decision === 'REQUEST_RCA'
        ? 'REQUEST_RCA'
        : 'REVIEW_RETURN',
    input: {
      text: b.remarks,
      rcaHeadId: b.rcaHeadId,
      departmentIds: b.departmentIds,
      riskLikelihood: b.riskLikelihood,
      riskSeverity: b.riskSeverity,
      riskRationale: b.riskRationale,
      overrideSkipNoHod: b.overrideSkipNoHod,
    },
  }),
  'Review recorded'
);

const requestRcaSchema = z.object({
  remarks: requiredText('Reason for requesting RCA'),
  rcaHeadId: z.string().optional(),
  // The meeting Quality is scheduling right now — date/time, location and extra HODs/Intimation
  // Members to invite, alongside the auto-computed lead/involved HODs and the RCA Head.
  proposedMeetingAt: z.coerce.date({ errorMap: () => ({ message: 'Meeting date and time are required' }) }),
  proposedLocation: z.string().trim().min(2, 'Meeting location is required').max(500),
  additionalAttendeeIds: z.array(objectId('Attendee')).optional(),
});

/**
 * Quality asks for RCA, assigns an RCA Head and schedules the meeting in one step (the RCA Head
 * only investigates and hands their findings back to Quality — see uploadRcaReport in
 * rcaMeeting.controller.ts): PENDING_QUALITY_REVIEW → RCA_REQUESTED.
 */
export const requestRca = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = requestRcaSchema.parse(req.body ?? {});
    const incidentId = req.params.id as string;
    await loadIncidentForView(req, incidentId);

    const incident = await IncidentWorkflowService.perform({
      incidentId,
      action: 'REQUEST_RCA',
      user: req.user!,
      input: {
        text: body.remarks,
        rcaHeadId: body.rcaHeadId,
        rcaProposedMeetingAt: body.proposedMeetingAt,
        rcaProposedLocation: body.proposedLocation,
        rcaAdditionalAttendeeIds: body.additionalAttendeeIds,
      },
      req,
    });

    const attendeeIds = await computeDefaultAttendees(incident);
    const actorId = new mongoose.Types.ObjectId(req.user!.userId);
    const meeting = await RcaMeeting.findOneAndUpdate(
      { incidentId: incident._id },
      {
        incidentId: incident._id,
        scheduledBy: actorId,
        scheduledAt: new Date(),
        meetingAt: body.proposedMeetingAt,
        location: body.proposedLocation,
        attendeeIds,
        status: 'SCHEDULED',
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await notifyRcaMeetingScheduled(
      incident,
      { meetingAt: meeting.meetingAt, location: meeting.location, attendeeIds },
      req.user!.userId
    );

    sendSuccess(res, await incidentDetail(incidentId, req.user!), 'RCA requested, meeting scheduled and attendees notified');
  } catch (error) {
    next(error);
  }
};
