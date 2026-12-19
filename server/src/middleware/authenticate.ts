import { Request, Response, NextFunction } from 'express';
import { AppError } from '../common/errors/appError.js';
import { verifyAccessToken, JwtPayload } from '../modules/auth/auth.utils.js';
import { User } from '../modules/users/user.model.js';
import { Department } from '../modules/departments/department.model.js';
import { PERMISSIONS } from '../common/enums/permissions.js';
import { revokedMessage, sessionRevokedReason } from '../modules/audit/session.service.js';
import { clientInfo, runWithContext } from '../common/context/requestContext.js';

// Until an imported staff member has confirmed their details and set their own password, their
// account can only load its profile, the department list, and submit the first-login form.
const FIRST_LOGIN_ALLOWED: Array<[string, RegExp]> = [
  ['GET', /^\/api\/v1\/auth\/me\/?$/],
  ['POST', /^\/api\/v1\/auth\/complete-profile\/?$/],
  ['GET', /^\/api\/v1\/departments\/?$/],
];
const allowedBeforeProfileComplete = (req: Request): boolean => {
  const path = req.originalUrl.split('?')[0];
  return FIRST_LOGIN_ALLOWED.some(([method, re]) => req.method === method && re.test(path));
};

export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  let token: string | undefined;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (req.cookies?.accessToken) {
    token = req.cookies.accessToken;
  }

  if (!token) {
    return next(AppError.unauthorized('Authentication token is required'));
  }

  let payload: JwtPayload;
  try {
    payload = verifyAccessToken(token);
  } catch (error) {
    return next(AppError.unauthorized('Invalid or expired authentication token'));
  }

  try {
    // A Super Admin can end a session from the audit log; its tokens stop working at once
    const revoked = await sessionRevokedReason(payload.sid);
    if (revoked) {
      return next(AppError.unauthorized(revokedMessage(revoked)));
    }

    // Resolve roles and permissions from the database on every request so that role changes,
    // removed roles and deactivated accounts take effect immediately instead of at next login.
    const user = await User.findById(payload.userId).populate('roles', 'code permissions');
    if (!user || user.status !== 'ACTIVE') {
      return next(AppError.unauthorized('Account is not active'));
    }
    if (user.mustCompleteProfile && !allowedBeforeProfileComplete(req)) {
      return next(new AppError('Please complete your details and set your password first', 403, 'PROFILE_INCOMPLETE'));
    }

    const roles = (user.roles as unknown as Array<{ code: string; permissions: string[] }>) || [];
    const permissions = new Set<string>();
    roles.forEach((r) => (r.permissions || []).forEach((p) => permissions.add(p)));

    // An HOD may head more than one department. The departments they head are derived fresh from
    // the database (Department.hodUserId is the single source of truth), so a change takes effect on
    // the next request. Only computed for users who read incidents by department assignment (HODs);
    // everyone else falls back to their single home department where scoping needs it.
    let departmentIds: string[] | undefined;
    if (permissions.has(PERMISSIONS.INCIDENT_READ_ASSIGNED)) {
      const headed = await Department.find({ hodUserId: user._id }).select('_id');
      departmentIds = headed.map((d) => d._id.toString());
    }

    req.user = {
      userId: user._id.toString(),
      username: user.username,
      roles: roles.map((r) => r.code),
      permissions: Array.from(permissions),
      departmentId: user.departmentId ? user.departmentId.toString() : undefined,
      departmentIds,
      sid: payload.sid,
    };
    // Everything this request does (audit entries, WhatsApp sends...) knows who and which session
    runWithContext({ userId: req.user.userId, sessionId: payload.sid, ...clientInfo(req) }, () => next());
  } catch (error) {
    next(error);
  }
};
