import type { UserProfile } from '../store/useAuthStore';

// Mirrors server/src/common/helpers/incidentAccess.ts. The server enforces these rules;
// the client only uses them to hide actions the user cannot perform.

const idOf = (value: any): string | undefined => {
  if (!value) return undefined;
  if (typeof value === 'object') return value._id ? String(value._id) : undefined;
  return String(value);
};

export const hasPermission = (user: UserProfile | null | undefined, permission: string): boolean =>
  Boolean(user?.permissions?.includes(permission));

export const hasAnyPermission = (user: UserProfile | null | undefined, permissions: string[]): boolean =>
  permissions.some((p) => hasPermission(user, p));

/** Departments the user heads (an HOD may head more than one); falls back to the home department. */
export const departmentIdsOf = (user: UserProfile | null | undefined): string[] => {
  if (!user) return [];
  if (user.departmentIds && user.departmentIds.length) return user.departmentIds;
  return user.departmentId ? [user.departmentId] : [];
};

export const isReceivingDepartment = (user: UserProfile | null | undefined, incident: any): boolean => {
  const set = departmentIdsOf(user);
  return set.length > 0 && set.includes(idOf(incident?.departmentId) ?? '');
};

/** The incident lists a department the user heads as an involved department (co-works investigation and CAPA). */
export const isInvolvedDepartment = (user: UserProfile | null | undefined, incident: any): boolean => {
  const set = new Set(departmentIdsOf(user));
  return set.size > 0 && (incident?.notifiedDepartmentIds || []).some((d: any) => set.has(idOf(d) ?? ''));
};

/**
 * The department the user is acting as on this incident: the one they head that the incident is
 * assigned to (the lead if they head it, otherwise an involved department). Falls back to the home
 * department. Mirrors resolveActingDepartment on the server.
 */
export const actingDepartmentId = (user: UserProfile | null | undefined, incident: any): string | undefined => {
  const set = new Set(departmentIdsOf(user));
  const lead = idOf(incident?.departmentId);
  if (lead && set.has(lead)) return lead;
  const involved = (incident?.notifiedDepartmentIds || [])
    .map((d: any) => idOf(d))
    .find((d: string | undefined) => d !== undefined && set.has(d));
  return involved ?? user?.departmentId;
};

/** The responsible department, or a department marked as involved — both work the incident together. */
export const isWorkingDepartment = (user: UserProfile | null | undefined, incident: any): boolean =>
  isReceivingDepartment(user, incident) || isInvolvedDepartment(user, incident);

/** Quality/Admin, or the HOD of the department the incident is assigned to, may work on an incident.
 *  Each action additionally needs its own permission (Admin holds none). */
export const canManageIncident = (user: UserProfile | null | undefined, incident: any): boolean =>
  hasPermission(user, 'incident.read_all') ||
  (hasPermission(user, 'incident.read_assigned') && isReceivingDepartment(user, incident));

/** Page a user lands on after login: Staff have no dashboard and start at their reports. */
export const homePath = (user: UserProfile | null | undefined): string => {
  if (hasPermission(user, 'dashboard.view')) return '/dashboard';
  if (hasPermission(user, 'incident.read_own')) return '/my-reports';
  return '/incidents';
};
