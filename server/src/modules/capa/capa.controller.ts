import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Capa, CapaStatus } from './capa.model.js';
import { Investigation } from '../investigations/investigation.model.js';
import { departmentStageOf } from '../incidents/incidentProgress.js';
import { RootCauseAnalysis } from '../rca/rca.model.js';
import { AppError } from '../../common/errors/appError.js';
import { sendSuccess } from '../../common/helpers/response.js';
import { getNextSequence } from '../../common/models/counter.model.js';
import {
  actingDepartmentsOf,
  departmentIdsOf,
  hasPermission,
  loadIncidentForView,
  loadIncidentForWork,
  resolveActingDepartment,
} from '../../common/helpers/incidentAccess.js';
import { PERMISSIONS } from '../../common/enums/permissions.js';
import { assertAttachmentsUsable, linkAttachments } from '../attachments/attachmentAccess.js';
import { logActivity } from '../audit/audit.service.js';

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

const targetDate = z.coerce
  .date({ errorMap: () => ({ message: 'Target date must be a valid date' }) })
  .refine((d) => d >= startOfToday(), 'Target date cannot be in the past');

const capaFields = {
  type: z.enum(['CORRECTIVE', 'PREVENTIVE']),
  action: z.string().trim().min(3, 'CAPA action description is required'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  targetDate,
};

const createCapaSchema = z.object({ ...capaFields, priority: capaFields.priority.default('MEDIUM') });

const updateCapaSchema = z
  .object(capaFields)
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'Nothing to update');

const capaDoneSchema = z.object({
  completionRemarks: z.string().trim().min(3, 'Completion remarks are required'),
  evidence: z.array(z.string()).optional(),
});

/**
 * Each department works independently: a department may write and edit its CAPA once its OWN
 * investigation is complete and while it is in a working stage (CAPA, or RETURNED after Quality sent
 * it back) — judged on this department's own lane, not the incident's overall status, which may be
 * PENDING_QUALITY_REVIEW because another department is under review. CAPA editing stops once this
 * department has submitted (it's with Quality) or been accepted, or the incident leaves the working
 * stages entirely.
 */
const idOf = (v: any): string | undefined => (v ? (v._id ?? v).toString() : undefined);
const CAPA_WORKING_INCIDENT_STATUSES = ['UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS', 'PENDING_QUALITY_REVIEW'];
const assertDeptMayWriteCapa = async (incident: any, departmentId: unknown, verb: string): Promise<void> => {
  if (!CAPA_WORKING_INCIDENT_STATUSES.includes(incident.status)) {
    throw AppError.conflict(`CAPA actions cannot be ${verb} while the incident is ${incident.status}`);
  }
  const investigation = await Investigation.findOne({ incidentId: incident._id, departmentId });
  const reviews = (incident.departmentReviews || []).map((r: any) => ({ departmentId: idOf(r.departmentId)!, stage: r.stage }));
  const invLite = investigation
    ? [{ departmentId: idOf(departmentId)!, status: investigation.status, findings: investigation.findings }]
    : [];
  const stage = departmentStageOf(idOf(departmentId)!, invLite, reviews);
  if (stage === 'INVESTIGATING') {
    throw AppError.conflict("Complete your department's investigation before writing its CAPA");
  }
  if (stage === 'UNDER_REVIEW') {
    throw AppError.conflict("Your department's CAPA is with Quality for review and cannot be changed now");
  }
  if (stage === 'ACCEPTED') {
    throw AppError.conflict("Your department's CAPA has already been accepted and cannot be changed");
  }
};

/** Loads a CAPA the current HOD may change: their department's incident, their investigation complete, CAPA still OPEN. */
const loadOpenCapaForWork = async (req: Request, verb: string) => {
  const capa = await Capa.findById(req.params.id);
  if (!capa) {
    throw AppError.notFound('CAPA record not found');
  }
  const incident = await loadIncidentForWork(req, capa.incidentId.toString());
  // Only the HOD of the CAPA's own department (one they head on this incident) may change it.
  if (!actingDepartmentsOf(req.user, incident).includes(idOf(capa.ownerDepartmentId)!)) {
    throw AppError.forbidden("You can only change your own department's CAPA");
  }
  await assertDeptMayWriteCapa(incident, capa.ownerDepartmentId, verb);
  if (capa.status !== 'OPEN') {
    throw AppError.conflict(`A CAPA in status ${capa.status} cannot be ${verb}`);
  }
  return capa;
};


/** HOD of the responsible department writes CAPA action(s) once its own investigation is complete. */
export const createCapa = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { incidentId } = req.params;
    const incident = await loadIncidentForWork(req, incidentId as string);
    // The department the HOD is acting as on this incident (they may head more than one). Owns the CAPA.
    const actingDept = resolveActingDepartment(req.user, incident, req.body?.departmentId);
    await assertDeptMayWriteCapa(incident, actingDept, 'added');

    const body = req.body;
    let itemsToCreate: Array<{
      type: 'CORRECTIVE' | 'PREVENTIVE';
      action: string;
      priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      targetDate: Date;
    }> = [];

    if (body?.correctiveAction !== undefined || body?.preventiveAction !== undefined) {
      const rca = await RootCauseAnalysis.findOne({ incidentId });
      const year = new Date().getFullYear();
      const defaultTargetDate = new Date(Date.now() + 30 * 24 * 3600 * 1000);

      // Scoped to the actor's own department — each involved department keeps its own CA/PA pair.
      const myDepartmentId = actingDept;
      const existing = await Capa.find({ incidentId, ownerDepartmentId: myDepartmentId });
      const existingCA = existing.find((c) => c.type === 'CORRECTIVE');
      const existingPA = existing.find((c) => c.type === 'PREVENTIVE');

      // Evidence attached once, on the Corrective Action (always present); read access only
      // depends on the incident, so Preventive Action shares the same files for display.
      const evidenceIds = Array.isArray(body.evidence)
        ? await assertAttachmentsUsable(body.evidence, req.user!.userId, 'CAPA', existingCA?._id)
        : undefined;

      const updatedOrCreated = [];

      // Corrective Action (CA)
      if (body.correctiveAction && typeof body.correctiveAction === 'string' && body.correctiveAction.trim().length > 0) {
        if (existingCA) {
          existingCA.action = body.correctiveAction.trim();
          existingCA.status = 'DONE';
          existingCA.completedAt = existingCA.completedAt || new Date();
          existingCA.completionRemarks = existingCA.completionRemarks || 'Completed by HOD';
          if (evidenceIds) existingCA.evidence = evidenceIds as any;
          await existingCA.save();
          if (evidenceIds) await linkAttachments(evidenceIds, 'CAPA', existingCA._id);
          updatedOrCreated.push(existingCA);
        } else {
          const seq = await getNextSequence(`capa_${year}`);
          const capaNumber = `CAPA-${year}-${seq.toString().padStart(6, '0')}`;
          const newCA = await Capa.create({
            capaNumber,
            incidentId,
            rcaId: rca?._id || undefined,
            type: 'CORRECTIVE',
            action: body.correctiveAction.trim(),
            ownerUserId: req.user!.userId,
            ownerDepartmentId: actingDept,
            priority: body.priority || 'MEDIUM',
            assignedDate: new Date(),
            targetDate: body.targetDate ? new Date(body.targetDate) : defaultTargetDate,
            status: 'DONE',
            completedAt: new Date(),
            completionRemarks: 'Completed by HOD',
            evidence: evidenceIds || [],
          });
          if (evidenceIds) await linkAttachments(evidenceIds, 'CAPA', newCA._id);
          updatedOrCreated.push(newCA);
        }
      }

      // Preventive Action (PA)
      if (body.preventiveAction && typeof body.preventiveAction === 'string' && body.preventiveAction.trim().length > 0) {
        if (existingPA) {
          existingPA.action = body.preventiveAction.trim();
          existingPA.status = 'DONE';
          existingPA.completedAt = existingPA.completedAt || new Date();
          existingPA.completionRemarks = existingPA.completionRemarks || 'Completed by HOD';
          if (evidenceIds) existingPA.evidence = evidenceIds as any;
          await existingPA.save();
          updatedOrCreated.push(existingPA);
        } else {
          const seq = await getNextSequence(`capa_${year}`);
          const capaNumber = `CAPA-${year}-${seq.toString().padStart(6, '0')}`;
          const newPA = await Capa.create({
            capaNumber,
            incidentId,
            rcaId: rca?._id || undefined,
            type: 'PREVENTIVE',
            action: body.preventiveAction.trim(),
            ownerUserId: req.user!.userId,
            ownerDepartmentId: actingDept,
            priority: body.priority || 'MEDIUM',
            assignedDate: new Date(),
            targetDate: body.targetDate ? new Date(body.targetDate) : defaultTargetDate,
            status: 'DONE',
            completedAt: new Date(),
            completionRemarks: 'Completed by HOD',
            evidence: evidenceIds || [],
          });
          updatedOrCreated.push(newPA);
        }
      }

      if (updatedOrCreated.length === 0) {
        throw AppError.badRequest('Please provide at least a Corrective Action (CA)');
      }

      const allCapas = await Capa.find({ incidentId }).populate('evidence');
      await logActivity('CAPA_SAVED', `Saved ${updatedOrCreated.length} CAPA action(s)`, { req, entityType: 'INCIDENT', entityId: String(incidentId), meta: { count: updatedOrCreated.length } });
      sendSuccess(res, allCapas, 'CAPA saved successfully', 200);
      return;
    }

    if (Array.isArray(body)) {
      itemsToCreate = z.array(createCapaSchema).min(1, 'At least one CAPA action is required').parse(body);
    } else if (Array.isArray(body?.items)) {
      itemsToCreate = z.array(createCapaSchema).min(1, 'At least one CAPA action is required').parse(body.items);
    } else {
      itemsToCreate = [createCapaSchema.parse(body)];
    }

    const rca = await RootCauseAnalysis.findOne({ incidentId });
    const year = new Date().getFullYear();
    const createdCapas = [];

    for (const data of itemsToCreate) {
      const seq = await getNextSequence(`capa_${year}`);
      const capaNumber = `CAPA-${year}-${seq.toString().padStart(6, '0')}`;

      const capa = await Capa.create({
        capaNumber,
        incidentId,
        rcaId: rca?._id || undefined,
        type: data.type,
        action: data.action,
        ownerUserId: req.user!.userId,
        ownerDepartmentId: actingDept,
        priority: data.priority,
        assignedDate: new Date(),
        targetDate: data.targetDate,
        status: 'OPEN',
      });
      createdCapas.push(capa);
    }

    sendSuccess(
      res,
      itemsToCreate.length === 1 && !Array.isArray(body?.items) && !Array.isArray(body)
        ? createdCapas[0]
        : createdCapas,
      createdCapas.length === 1 ? 'CAPA action created successfully' : `${createdCapas.length} CAPA actions created successfully`,
      201
    );
  } catch (error) {
    next(error);
  }
};

export const getCapasByIncident = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { incidentId } = req.params;
    await loadIncidentForView(req, incidentId as string);
    const capas = await Capa.find({ incidentId })
      .populate('ownerUserId', 'name email designation')
      .populate('ownerDepartmentId', 'name code')
      .populate('evidence')
      .populate('verification.verifiedBy', 'name designation');

    sendSuccess(res, capas, 'CAPAs retrieved for incident');
  } catch (error) {
    next(error);
  }
};

export const getAllCapas = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 25;
    const status = req.query.status as CapaStatus;
    const ownerUserId = req.query.ownerUserId as string;
    const ownerDepartmentId = req.query.ownerDepartmentId as string;

    const query: any = {};

    if (status) query.status = status;
    if (ownerUserId) query.ownerUserId = ownerUserId;
    if (ownerDepartmentId) query.ownerDepartmentId = ownerDepartmentId;

    // HODs only see CAPAs owned by a department they head (applied last so filters cannot widen it)
    if (!hasPermission(req.user, PERMISSIONS.REPORT_VIEW_ALL)) {
      const set = departmentIdsOf(req.user);
      if (set.length) {
        query.ownerDepartmentId = { $in: set };
      } else {
        query.ownerUserId = req.user?.userId;
      }
    }

    const total = await Capa.countDocuments(query);
    const capas = await Capa.find(query)
      .populate('incidentId', 'incidentNumber title severity status')
      .populate('ownerUserId', 'name email designation')
      .populate('ownerDepartmentId', 'name code')
      .sort({ targetDate: 1 })
      .skip((page - 1) * limit)
      .limit(limit);

    sendSuccess(res, capas, 'CAPA list retrieved successfully', 200, {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
};

/** HOD edits a CAPA action that is still open. */
export const updateCapa = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = updateCapaSchema.parse(req.body);
    const capa = await loadOpenCapaForWork(req, 'edited');
    if (data.targetDate && data.targetDate.getTime() !== capa.targetDate.getTime()) {
      // New deadline: remind again if this one is missed too
      capa.overdueNotifiedAt = undefined;
    }
    Object.assign(capa, data);
    await capa.save();
    await logActivity('CAPA_UPDATED', `Updated CAPA ${capa.capaNumber}`, { req, entityType: 'INCIDENT', entityId: String(capa.incidentId), meta: { capaNumber: capa.capaNumber, changed: Object.keys(data) } });
    sendSuccess(res, capa, 'CAPA action updated');
  } catch (error) {
    next(error);
  }
};

/** HOD marks a CAPA action as carried out: OPEN → DONE. Quality judges its effectiveness at review. */
export const markCapaDone = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = capaDoneSchema.parse(req.body);
    const capa = await loadOpenCapaForWork(req, 'marked done');
    const evidenceIds = await assertAttachmentsUsable(data.evidence, req.user!.userId, 'CAPA', capa._id);

    capa.status = 'DONE';
    capa.completionRemarks = data.completionRemarks;
    capa.completedAt = new Date();
    if (data.evidence) {
      capa.evidence = evidenceIds as any;
    }
    await capa.save();
    await linkAttachments(evidenceIds, 'CAPA', capa._id);

    await logActivity('CAPA_DONE', `Marked CAPA ${capa.capaNumber} done`, { req, entityType: 'INCIDENT', entityId: String(capa.incidentId), meta: { capaNumber: capa.capaNumber } });
    sendSuccess(res, capa, 'CAPA marked done');
  } catch (error) {
    next(error);
  }
};
