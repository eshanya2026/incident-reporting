import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Investigation } from './investigation.model.js';
import { RootCauseAnalysis } from '../rca/rca.model.js';
import { Department } from '../departments/department.model.js';
import { IncidentWorkflowService } from '../incidents/incidentWorkflow.service.js';
import { AppError } from '../../common/errors/appError.js';
import { sendSuccess } from '../../common/helpers/response.js';
import {
  actingDepartmentsOf,
  loadIncidentForView,
  loadIncidentForWork,
  resolveActingDepartment,
} from '../../common/helpers/incidentAccess.js';
import { IIncident } from '../incidents/incident.model.js';
import { assertAttachmentsUsable, linkAttachments } from '../attachments/attachmentAccess.js';
import { logActivity } from '../audit/audit.service.js';

const saveInvestigationSchema = z.object({
  facts: z.string().optional(),
  chronology: z.string().optional(),
  peopleInterviewed: z
    .array(
      z.object({
        name: z.string().min(1),
        designation: z.string().min(1),
        statement: z.string().optional(),
      })
    )
    .optional(),
  contributingFactors: z.array(z.string()).optional(),
  immediateCorrections: z.string().optional(),
  evidence: z.array(z.string()).optional(),
  findings: z.string().optional(),
  recommendation: z.string().optional(),
});

// The incident is in a stage where departments are still doing their own work (not pre-work,
// terminal, or in the incident-wide RCA detour).
const WORKING_STATUSES = ['UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS', 'PENDING_QUALITY_REVIEW'];
const INVESTIGATION_DUE_DAYS = 7;

const idOf = (v: any): string | undefined => (v ? (v._id ?? v).toString() : undefined);

/**
 * A HOD may edit/complete its own investigation while the department is still working — not once
 * that department has submitted its CAPA (it's with Quality) or been accepted, and not once the
 * incident has left the working stages. Each department is judged on its own review lane, so one
 * department being under review never freezes another that is still investigating.
 */
const assertEditable = (incident: IIncident, investigation: { departmentId: any }): void => {
  if (!WORKING_STATUSES.includes(incident.status)) {
    throw AppError.conflict(`The investigation cannot be changed while the incident is ${incident.status}`);
  }
  const review = (incident.departmentReviews || []).find((r) => idOf(r.departmentId) === idOf(investigation.departmentId));
  if (review?.stage === 'SUBMITTED') {
    throw AppError.conflict('Your department’s CAPA is with Quality for review and cannot be changed now');
  }
  if (review?.stage === 'ACCEPTED') {
    throw AppError.conflict('Your department’s CAPA has already been accepted and cannot be changed');
  }
};

/**
 * Investigations are per department — a HOD may only read/write the record of a department they
 * head that is part of this incident (an HOD may head more than one).
 */
const assertActingDepartment = (req: Request, incident: IIncident, investigation: any): void => {
  if (!actingDepartmentsOf(req.user, incident).includes(idOf(investigation.departmentId)!)) {
    throw AppError.forbidden("You can only work on your own department's investigation");
  }
};

/** Validates evidence files (uploaded by this user, not linked elsewhere) before saving. */
const checkEvidence = (req: Request, investigation: any, data: z.infer<typeof saveInvestigationSchema>) =>
  assertAttachmentsUsable(data.evidence, req.user!.userId, 'INVESTIGATION', investigation._id);

const applyInvestigationFields = (investigation: any, data: z.infer<typeof saveInvestigationSchema>): void => {
  if (data.facts !== undefined) investigation.facts = data.facts;
  if (data.chronology !== undefined) investigation.chronology = data.chronology;
  if (data.peopleInterviewed !== undefined) investigation.peopleInterviewed = data.peopleInterviewed;
  if (data.contributingFactors !== undefined) investigation.contributingFactors = data.contributingFactors;
  if (data.immediateCorrections !== undefined) investigation.immediateCorrections = data.immediateCorrections;
  if (data.evidence !== undefined) investigation.evidence = data.evidence;
  if (data.findings !== undefined) investigation.findings = data.findings;
  if (data.recommendation !== undefined) investigation.recommendation = data.recommendation;
};

/**
 * HOD starts the investigation. One record per department: the first department to start also
 * moves the incident ASSIGNED → UNDER_INVESTIGATION; a department starting after that (because
 * another department already moved it on) just gets its own record alongside the others.
 */
export const startInvestigation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { incidentId } = req.params;
    const incident = await loadIncidentForWork(req, incidentId as string);
    const myDepartmentId = resolveActingDepartment(req.user, incident, req.body?.departmentId);

    let investigation = await Investigation.findOne({ incidentId, departmentId: myDepartmentId });
    if (!investigation) {
      if (incident.status === 'ASSIGNED') {
        await IncidentWorkflowService.perform({
          incidentId: incidentId as string,
          action: 'START_INVESTIGATION',
          user: req.user!,
          input: { actingDepartmentId: myDepartmentId },
          req,
        });
      } else if (incident.status === 'UNDER_INVESTIGATION') {
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + INVESTIGATION_DUE_DAYS);
        await Investigation.create({
          incidentId,
          departmentId: myDepartmentId,
          investigatorId: req.user!.userId,
          startedAt: new Date(),
          dueDate,
          status: 'IN_PROGRESS',
        });
      } else {
        throw AppError.conflict(`An investigation cannot be started while the incident is ${incident.status}`);
      }
      investigation = await Investigation.findOne({ incidentId, departmentId: myDepartmentId });
    }

    if (!investigation) {
      throw AppError.conflict(`An investigation cannot be started while the incident is ${incident.status}`);
    }

    sendSuccess(res, investigation, 'Investigation started successfully', 201);
  } catch (error) {
    next(error);
  }
};

/** The caller's own department's investigation (for HODs to view/edit theirs). */
export const getInvestigationByIncident = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { incidentId } = req.params;
    const incident = await loadIncidentForView(req, incidentId as string);
    const departmentId = resolveActingDepartment(req.user, incident, req.query.departmentId as string | undefined);
    const investigation = await Investigation.findOne({ incidentId, departmentId })
      .populate('investigatorId', 'name email designation')
      .populate('evidence');

    if (!investigation) {
      throw AppError.notFound('No investigation record found for this incident');
    }

    sendSuccess(res, investigation, 'Investigation record retrieved');
  } catch (error) {
    next(error);
  }
};

/** Every department's investigation on this incident, for Quality to compare side by side. */
export const getInvestigationsByIncident = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { incidentId } = req.params;
    await loadIncidentForView(req, incidentId as string);
    const investigations = await Investigation.find({ incidentId })
      .populate('departmentId', 'name code')
      .populate('investigatorId', 'name email designation')
      .populate('evidence')
      .sort({ createdAt: 1 });

    sendSuccess(res, investigations, 'Department investigations retrieved');
  } catch (error) {
    next(error);
  }
};

export const updateInvestigation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = saveInvestigationSchema.parse(req.body);

    const investigation = await Investigation.findById(req.params.id);
    if (!investigation) {
      throw AppError.notFound('Investigation record not found');
    }
    const incident = await loadIncidentForWork(req, investigation.incidentId.toString());
    assertActingDepartment(req, incident, investigation);
    assertEditable(incident, investigation);
    const evidenceIds = await checkEvidence(req, investigation, data);

    applyInvestigationFields(investigation, data);
    await investigation.save();
    await linkAttachments(evidenceIds, 'INVESTIGATION', investigation._id);

    await logActivity('INVESTIGATION_DRAFT_SAVED', 'Saved investigation draft', { req, entityType: 'INCIDENT', entityId: String((investigation as any)?.incidentId) });
    sendSuccess(res, investigation, 'Investigation draft saved successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * HOD completes the investigation. For severity 4–5 the RCA must be completed first.
 * When CAPA is required (severity ≥ 3) the incident moves on to CAPA_IN_PROGRESS;
 * otherwise the HOD can submit it for Quality review next.
 */
export const completeInvestigation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = saveInvestigationSchema.parse(req.body ?? {});

    const investigation = await Investigation.findById(req.params.id);
    if (!investigation) {
      throw AppError.notFound('Investigation record not found');
    }
    const incident = await loadIncidentForWork(req, investigation.incidentId.toString());
    assertActingDepartment(req, incident, investigation);
    assertEditable(incident, investigation);
    const evidenceIds = await checkEvidence(req, investigation, data);

    applyInvestigationFields(investigation, data);
    if (!investigation.findings || investigation.findings.trim() === '') {
      throw AppError.badRequest('Investigation findings are required to complete investigation');
    }
    if (incident.requiresRca) {
      const rca = await RootCauseAnalysis.findOne({ incidentId: incident._id });
      if (rca?.status !== 'COMPLETED') {
        throw AppError.badRequest('Complete the RCA before completing the investigation (required for Permanent Harm and Sentinel Event incidents)');
      }
    }

    investigation.status = 'COMPLETED';
    investigation.completedAt = investigation.completedAt ?? new Date();
    await investigation.save();
    await linkAttachments(evidenceIds, 'INVESTIGATION', investigation._id);

    // Each department completes its own investigation independently; this rolls the incident's
    // overall status forward and opens this department's CAPA, whatever the other departments are
    // doing. (No-op for the overall status if another department is further behind or ahead.)
    await IncidentWorkflowService.perform({
      incidentId: incident._id.toString(),
      action: 'COMPLETE_INVESTIGATION',
      user: req.user!,
      input: { actingDepartmentId: idOf(investigation.departmentId) },
      req,
    });

    sendSuccess(res, investigation, 'Investigation completed — you can now add your department’s CAPA');
  } catch (error) {
    next(error);
  }
};
