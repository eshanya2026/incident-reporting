import { Request } from 'express';
import { AppError } from '../errors/appError.js';
import { PERMISSIONS, ROLE_CODES, actsAsQuality } from '../enums/permissions.js';
import { Incident, IIncident } from '../../modules/incidents/incident.model.js';
import { JwtPayload } from '../../modules/auth/auth.utils.js';

// Access rules for incidents:
// - Quality and Admin (incident.read_all) see every incident.
// - RCA Heads see all incidents and investigate the RCA meeting Quality schedules for them.
// - HODs (incident.read_assigned) see incidents currently or previously assigned to their department,
//   and act only on incidents currently assigned to it.
// - Staff (incident.read_own) see the incidents they reported.
// Which workflow action each role may take is decided by incidentWorkflow.rules.ts.

const idOf = (value: any): string | undefined => {
  if (!value) return undefined;
  if (value._id) return value._id.toString();
  return value.toString();
};

export const hasPermission = (user: JwtPayload | undefined, permission: string): boolean =>
  Boolean(user?.permissions?.includes(permission));

/**
 * The department(s) the user heads. An HOD may head more than one; the authenticate middleware
 * sets `departmentIds` from the database. Falls back to the single home department when that set
 * is absent (older paths, non-HODs), so a one-department HOD behaves exactly as before.
 */
export const departmentIdsOf = (user: JwtPayload | undefined): string[] => {
  if (!user) return [];
  if (user.departmentIds && user.departmentIds.length) return user.departmentIds;
  return user.departmentId ? [user.departmentId] : [];
};

/** The departments of this incident (its lead plus every involved department). */
const incidentDepartmentIds = (incident: IIncident): string[] =>
  [idOf(incident.departmentId), ...(incident.notifiedDepartmentIds || []).map((d: any) => idOf(d))].filter(
    Boolean
  ) as string[];

/** Departments the user heads that are part of this incident (lead or involved). */
export const actingDepartmentsOf = (user: JwtPayload | undefined, incident: IIncident): string[] => {
  const headed = new Set(departmentIdsOf(user));
  if (headed.size === 0) return [];
  return [...new Set(incidentDepartmentIds(incident).filter((d) => headed.has(d)))];
};

/**
 * The single department the user is acting as on this incident. If they head exactly one of the
 * incident's departments, that one is used. If they head several of them, `requested` must name
 * which — a missing or invalid choice is rejected, so an action never runs against the wrong
 * department. A one-department HOD is unaffected: their only department resolves automatically.
 */
export const resolveActingDepartment = (
  user: JwtPayload | undefined,
  incident: IIncident,
  requested?: string
): string => {
  const candidates = actingDepartmentsOf(user, incident);
  if (requested) {
    if (!candidates.includes(requested)) {
      throw AppError.forbidden('You do not head that department on this incident');
    }
    return requested;
  }
  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) {
    throw AppError.forbidden('Only the HOD of a department handling this incident can do this');
  }
  throw AppError.badRequest(
    'You head more than one department on this incident — choose which one you are acting for'
  );
};

/** The incident is currently assigned to a department the user heads. */
export const isResponsibleDepartment = (user: JwtPayload | undefined, incident: IIncident): boolean => {
  const set = departmentIdsOf(user);
  return set.length > 0 && set.includes(idOf(incident.departmentId) ?? '');
};

/** The incident currently lists a department the user heads as an involved department. */
export const isInvolvedDepartment = (user: JwtPayload | undefined, incident: IIncident): boolean => {
  const set = new Set(departmentIdsOf(user));
  return set.size > 0 && (incident.notifiedDepartmentIds || []).some((d: any) => set.has(idOf(d) ?? ''));
};

/** The incident is, or was at some point, assigned to a department the user heads. */
const wasAssignedToDepartment = (user: JwtPayload | undefined, incident: IIncident): boolean => {
  const set = new Set(departmentIdsOf(user));
  if (set.size === 0) return false;
  const has = (v: any) => set.has(idOf(v) ?? '');
  return (
    has(incident.departmentId) ||
    (incident.notifiedDepartmentIds || []).some(has) ||
    (incident.assignments || []).some((a) => has(a.departmentId) || (a.notifiedDepartmentIds || []).some(has))
  );
};

/** The user was directly intimated (CC'd) on the incident. */
const isIntimatedUser = (user: JwtPayload | undefined, incident: IIncident): boolean =>
  Boolean(user?.userId) &&
  ((incident.intimatedUserIds || []).some((u: any) => idOf(u) === user?.userId) ||
    (incident.assignments || []).some((a) => (a.intimatedUserIds || []).some((u: any) => idOf(u) === user?.userId)));

export const canViewIncident = (user: JwtPayload | undefined, incident: IIncident): boolean => {
  if (!user) return false;
  if (hasPermission(user, PERMISSIONS.INCIDENT_READ_ALL)) return true;
  if (incident.rcaHeadId && idOf(incident.rcaHeadId) === user.userId) return true;
  if (hasPermission(user, PERMISSIONS.INCIDENT_READ_ASSIGNED) && wasAssignedToDepartment(user, incident)) return true;
  if (isIntimatedUser(user, incident)) return true;
  return hasPermission(user, PERMISSIONS.INCIDENT_READ_OWN) && idOf(incident.reportedBy) === user.userId;
};

/** Work on an incident:
 * - When RCA is requested: Quality scheduled the meeting at request time, and is the one who
 *   uploads its report afterwards — the RCA Head only investigates and hands their findings to
 *   Quality outside the system, so has no write actions here.
 * - Otherwise (investigation, CAPA): the responsible department's HOD, or the HOD of a department
 *   marked as involved on the incident — both work the investigation and write CAPA together.
 */
export const canWorkOnIncident = (user: JwtPayload | undefined, incident: IIncident): boolean => {
  if (!user) return false;
  if (incident.status === 'RCA_REQUESTED') {
    return actsAsQuality(user.roles);
  }
  return (
    hasPermission(user, PERMISSIONS.INCIDENT_READ_ASSIGNED) &&
    (isResponsibleDepartment(user, incident) || isInvolvedDepartment(user, incident))
  );
};

/** Mongo filter limiting incident lists/aggregations to what the user may see. */
export const incidentScopeFilter = (user: JwtPayload | undefined): Record<string, any> => {
  if (!user) return { _id: null };
  if (hasPermission(user, PERMISSIONS.INCIDENT_READ_ALL)) return {};
  const or: Record<string, any>[] = [];
  const deptSet = departmentIdsOf(user);
  if (hasPermission(user, PERMISSIONS.INCIDENT_READ_ASSIGNED) && deptSet.length) {
    or.push(
      { departmentId: { $in: deptSet } },
      { notifiedDepartmentIds: { $in: deptSet } },
      { 'assignments.departmentId': { $in: deptSet } },
      { 'assignments.notifiedDepartmentIds': { $in: deptSet } }
    );
  }
  if (hasPermission(user, PERMISSIONS.INCIDENT_READ_OWN)) {
    or.push({ reportedBy: user.userId });
  }
  if (user.userId) {
    or.push({ intimatedUserIds: user.userId }, { 'assignments.intimatedUserIds': user.userId });
  }
  return or.length ? { $or: or } : { _id: null };
};

const loadIncident = async (incidentId: string | undefined): Promise<IIncident> => {
  const incident = incidentId ? await Incident.findById(incidentId) : null;
  if (!incident) {
    throw AppError.notFound('Incident record not found');
  }
  return incident;
};

export const loadIncidentForView = async (req: Request, incidentId: string | undefined): Promise<IIncident> => {
  const incident = await loadIncident(incidentId);
  if (!canViewIncident(req.user, incident)) {
    throw AppError.forbidden('You do not have access to this incident');
  }
  return incident;
};

export const loadIncidentForWork = async (req: Request, incidentId: string | undefined): Promise<IIncident> => {
  const incident = await loadIncident(incidentId);
  if (!canWorkOnIncident(req.user, incident)) {
    if (incident.status === 'RCA_REQUESTED') {
      throw AppError.forbidden('Only Quality can work on the RCA for this incident');
    }
    throw AppError.forbidden('Only the HOD of the department this incident is assigned to can do this');
  }
  return incident;
};
