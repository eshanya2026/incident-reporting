import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { User, IUser } from './user.model.js';
import { Role } from '../roles/role.model.js';
import { Department } from '../departments/department.model.js';
import { AppError } from '../../common/errors/appError.js';
import { sendSuccess } from '../../common/helpers/response.js';
import { hashPassword } from '../auth/auth.utils.js';
import { COMMON_STAFF_PASSWORD, normaliseWhatsapp } from '../auth/auth.controller.js';
import { PERMISSIONS, ROLE_CODES } from '../../common/enums/permissions.js';
import { hasPermission } from '../../common/helpers/incidentAccess.js';
import { handOverOpenIncidents, stepDownFormerHod } from '../departments/departmentHod.service.js';
import { logActivity } from '../audit/audit.service.js';

const objectId = z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), 'Invalid ID');

const createUserSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee ID is required'),
  name: z.string().trim().min(1, 'Name is required'),
  email: z.string().trim().email('Invalid email address').optional().or(z.literal('')),
  username: z.string().trim().min(3, 'Username must be at least 3 characters'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  phone: z.string().optional(),
  whatsappNumber: z.string().optional(),
  departmentId: objectId.optional().nullable(),
  designation: z.string().optional(),
  roles: z.array(objectId).min(1, 'At least one role must be assigned'),
  // When the user is an HOD and their department already has one, replace the current HOD
  replaceDepartmentHod: z.boolean().optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).optional(),
  email: z.string().trim().email('Invalid email address').optional().or(z.literal('')),
  phone: z.string().optional(),
  whatsappNumber: z.string().optional(),
  departmentId: objectId.optional().nullable(),
  designation: z.string().optional(),
  roles: z.array(objectId).min(1, 'At least one role must be assigned').optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'LOCKED']).optional(),
  replaceDepartmentHod: z.boolean().optional(),
});

const resetPasswordSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

// Roles that must belong to a department
const DEPARTMENT_ROLES: string[] = [ROLE_CODES.STAFF, ROLE_CODES.HOD];

const populateUser = (id: unknown) =>
  User.findById(id).select('-passwordHash').populate('roles', 'name code').populate('departmentId', 'name code');

/** Validates role IDs and returns their codes. */
const resolveRoleCodes = async (roleIds: string[]): Promise<string[]> => {
  const roles = await Role.find({ _id: { $in: roleIds } }).select('code');
  if (roles.length !== new Set(roleIds).size) {
    throw AppError.badRequest('One or more selected roles do not exist');
  }
  return roles.map((r) => r.code);
};

/** Role codes a user currently holds (tolerates roles that have since been deleted). */
const currentRoleCodes = async (user: IUser): Promise<string[]> =>
  (await Role.find({ _id: { $in: user.roles } }).select('code')).map((r) => r.code);

const canManageSuperAdmins = (req: Request) => hasPermission(req.user, PERMISSIONS.ADMIN_ACCESS_CONTROL);

/** Roles only a Super Admin may hand out or manage. */
const PRIVILEGED_ROLES: string[] = [ROLE_CODES.SUPER_ADMIN, ROLE_CODES.ADMIN];
const roleLabel = (code: string) => (code === ROLE_CODES.SUPER_ADMIN ? 'Super Admin' : 'Admin');
const withArticle = (label: string) => `${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${label}`;

/**
 * Only a Super Admin may give someone the Admin or Super Admin role, or change / reset the password
 * of another Admin or Super Admin account. Otherwise any Admin — or Quality, who also manage users —
 * could create more Admins, or take over an Admin account through a password reset.
 * Admins can still edit their own account (but not change their own roles; see updateUser).
 */
const assertCanManagePrivileged = (
  req: Request,
  newRoleCodes: string[],
  existingRoleCodes: string[] = [],
  targetUserId?: string
): void => {
  if (canManageSuperAdmins(req)) return;
  const granted = newRoleCodes.find((c) => PRIVILEGED_ROLES.includes(c) && !existingRoleCodes.includes(c));
  if (granted) {
    throw AppError.forbidden(`Only a Super Admin can give someone the ${roleLabel(granted)} role`);
  }
  const held = existingRoleCodes.find((c) => PRIVILEGED_ROLES.includes(c));
  const isSelf = Boolean(targetUserId) && targetUserId === req.user?.userId;
  if (held && !isSelf) {
    throw AppError.forbidden(`Only a Super Admin can change ${withArticle(roleLabel(held))} account`);
  }
};

const assertDepartmentForRoles = async (roleCodes: string[], departmentId?: string | null): Promise<void> => {
  const needsDepartment = roleCodes.some((c) => DEPARTMENT_ROLES.includes(c));
  if (needsDepartment && !departmentId) {
    throw AppError.badRequest('Staff and HOD users must belong to a department');
  }
  if (departmentId && !(await Department.exists({ _id: departmentId }))) {
    throw AppError.badRequest('Selected department does not exist');
  }
};

const assertDesignationForHod = (roleCodes: string[], designation?: string | null): void => {
  if (roleCodes.includes(ROLE_CODES.HOD) && !designation?.trim()) {
    throw AppError.badRequest('HOD users must have a designation');
  }
};

/**
 * Refuses to make a user the HOD of a department that already has another active HOD,
 * unless replaceExisting is set. Called before saving so a conflict changes nothing.
 */
const assertHodSlotAvailable = async (params: {
  userId?: string;
  roleCodes: string[];
  departmentId?: string | null;
  status: string;
  replaceExisting: boolean;
}): Promise<void> => {
  const { userId, roleCodes, departmentId, status, replaceExisting } = params;
  if (replaceExisting || !departmentId || status !== 'ACTIVE' || !roleCodes.includes(ROLE_CODES.HOD)) return;

  const dept = await Department.findById(departmentId);
  if (!dept?.hodUserId || dept.hodUserId.toString() === userId) return;

  const current = await User.findById(dept.hodUserId).select('name status');
  if (current && current.status === 'ACTIVE') {
    throw AppError.conflict(
      `${dept.name} already has an HOD (${current.name}). Tick "Replace current HOD" to make this user the HOD instead.`
    );
  }
};

/**
 * Keeps Department.hodUserId in line with the user's HOD role, department and status:
 * an active HOD becomes their department's HOD; a user who stops being an active HOD
 * of a department is unlinked from it. Run assertHodSlotAvailable first.
 */
const syncDepartmentHod = async (user: IUser, roleCodes: string[]): Promise<void> => {
  const isActiveHod = roleCodes.includes(ROLE_CODES.HOD) && user.status === 'ACTIVE' && Boolean(user.departmentId);

  // No longer an active HOD (deactivated, or the HOD role removed): unlink from every department.
  if (!isActiveHod) {
    await Department.updateMany({ hodUserId: user._id }, { $set: { hodUserId: null } });
    return;
  }

  // Active HOD: make sure they head their home department. Any OTHER departments they head are left
  // in place — a person may head more than one (added from the Departments screen); editing the
  // user's profile must not quietly drop those.

  // Taking over the home department: the previous HOD steps down to Staff and the open incidents move
  // to this user; closed reports keep the previous HOD's name (same rule as the Departments screen).
  const previous = await Department.findOneAndUpdate(
    { _id: user.departmentId },
    { $set: { hodUserId: user._id } },
    { new: false }
  ).select('hodUserId');
  const previousHodId = previous?.hodUserId?.toString();
  if (previousHodId !== user._id.toString()) {
    await handOverOpenIncidents(user.departmentId!, user._id);
    if (previousHodId) await stepDownFormerHod(previousHodId);
  }
};

export const getUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 25, 200);
    const search = req.query.search as string;
    const departmentId = req.query.departmentId as string;
    const roleCode = req.query.role as string;
    const status = req.query.status as string;

    const query: any = {};
    if (search?.trim()) {
      // Typed text is matched literally, not as a pattern
      const pattern = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { name: { $regex: pattern, $options: 'i' } },
        { email: { $regex: pattern, $options: 'i' } },
        { employeeId: { $regex: pattern, $options: 'i' } },
        { username: { $regex: pattern, $options: 'i' } },
        { designation: { $regex: pattern, $options: 'i' } },
      ];
    }
    if (departmentId === 'NONE') {
      query.departmentId = null; // staff who still have to pick their department
    } else if (departmentId) {
      if (!mongoose.Types.ObjectId.isValid(departmentId)) throw AppError.badRequest('Invalid department');
      query.departmentId = departmentId;
    }
    if (status) {
      query.status = status;
    }
    if (roleCode) {
      const role = await Role.findOne({ code: roleCode.toUpperCase() }).select('_id');
      query.roles = role?._id ?? null;
    }

    const total = await User.countDocuments(query);
    const users = await User.find(query)
      .select('-passwordHash')
      .populate('roles', 'name code')
      .populate('departmentId', 'name code')
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(limit);

    sendSuccess(res, users, 'Users retrieved successfully', 200, {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
};

export const getUserById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await populateUser(req.params.id);
    if (!user) {
      throw AppError.notFound('User not found');
    }
    sendSuccess(res, user, 'User details retrieved');
  } catch (error) {
    next(error);
  }
};

export const createUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = createUserSchema.parse(req.body);

    const email = data.email ? data.email.toLowerCase() : undefined;
    const existingUser = await User.findOne({
      $or: [{ username: data.username.toLowerCase() }, { employeeId: data.employeeId }, ...(email ? [{ email }] : [])],
    });
    if (existingUser) {
      throw AppError.conflict('User with this Username, Email or Employee ID already exists');
    }

    const roleCodes = await resolveRoleCodes(data.roles);
    assertCanManagePrivileged(req, roleCodes);
    await assertDepartmentForRoles(roleCodes, data.departmentId);
    assertDesignationForHod(roleCodes, data.designation);

    await assertHodSlotAvailable({
      roleCodes,
      departmentId: data.departmentId,
      status: 'ACTIVE',
      replaceExisting: Boolean(data.replaceDepartmentHod),
    });

    const user = await User.create({
      employeeId: data.employeeId,
      name: data.name,
      email,
      username: data.username.toLowerCase(),
      passwordHash: await hashPassword(data.password),
      phone: data.phone,
      whatsappNumber: normaliseWhatsapp(data.whatsappNumber),
      departmentId: data.departmentId || null,
      designation: data.designation,
      roles: data.roles,
      status: 'ACTIVE',
    });

    await syncDepartmentHod(user, roleCodes);

    await logActivity('USER_CREATED', `Created user ${user.name} (${user.employeeId}) as ${roleCodes.join(', ')}`, {
      req, entityType: 'USER', entityId: String(user._id), meta: { targetUserId: String(user._id), employeeId: user.employeeId, roles: roleCodes },
    });
    sendSuccess(res, await populateUser(user._id), 'User created successfully', 201);
  } catch (error) {
    next(error);
  }
};

export const updateUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const data = updateUserSchema.parse(req.body);

    const user = await User.findById(req.params.id);
    if (!user) {
      throw AppError.notFound('User not found');
    }

    const roleIds = data.roles ?? user.roles.map((r) => r.toString());
    const roleCodes = await resolveRoleCodes(roleIds);
    const existingRoleCodes = await currentRoleCodes(user);
    assertCanManagePrivileged(req, roleCodes, existingRoleCodes, user._id.toString());
    const departmentId = data.departmentId !== undefined ? data.departmentId : user.departmentId?.toString();
    await assertDepartmentForRoles(roleCodes, departmentId);
    const designation = data.designation !== undefined ? data.designation : user.designation;
    assertDesignationForHod(roleCodes, designation);

    // Admins cannot lock themselves out
    if (user._id.toString() === req.user?.userId) {
      if (data.status && data.status !== 'ACTIVE') {
        throw AppError.badRequest('You cannot deactivate your own account');
      }
      for (const [code, label] of [
        [ROLE_CODES.ADMIN, 'Admin'],
        [ROLE_CODES.SUPER_ADMIN, 'Super Admin'],
      ] as const) {
        if (existingRoleCodes.includes(code) && !roleCodes.includes(code)) {
          throw AppError.badRequest(`You cannot remove the ${label} role from your own account`);
        }
      }
    }

    await assertHodSlotAvailable({
      userId: user._id.toString(),
      roleCodes,
      departmentId,
      status: data.status ?? user.status,
      replaceExisting: Boolean(data.replaceDepartmentHod),
    });

    if (data.email && data.email.toLowerCase() !== user.email) {
      if (await User.exists({ email: data.email.toLowerCase(), _id: { $ne: user._id } })) {
        throw AppError.conflict('Another user already uses this email');
      }
      user.email = data.email.toLowerCase();
    }
    if (data.name) user.name = data.name;
    if (data.phone !== undefined) user.phone = data.phone;
    if (data.whatsappNumber !== undefined) user.whatsappNumber = normaliseWhatsapp(data.whatsappNumber);
    if (data.departmentId !== undefined) user.departmentId = (data.departmentId || null) as any;
    if (data.designation !== undefined) user.designation = data.designation;
    if (data.roles) user.roles = data.roles as any;
    if (data.status) {
      user.status = data.status;
      if (data.status === 'ACTIVE') {
        // Saving someone as Active also lifts a lock from wrong passwords
        user.failedLoginAttempts = 0;
        user.lockUntil = undefined;
      }
    }

    await user.save();
    await syncDepartmentHod(user, roleCodes);

    const changed = Object.keys(data).filter((k) => k !== 'replaceDepartmentHod');
    const deactivated = Boolean(data.status && data.status !== 'ACTIVE');
    await logActivity(
      deactivated ? 'USER_DEACTIVATED' : 'USER_UPDATED',
      `${deactivated ? `Set ${user.name} to ${String(data.status).toLowerCase()}` : `Updated user ${user.name}`} (${changed.join(', ') || 'no changes'})`,
      { req, entityType: 'USER', entityId: String(user._id), previousValue: { roles: existingRoleCodes }, newValue: { ...data, roles: roleCodes }, meta: { targetUserId: String(user._id), changed } }
    );
    sendSuccess(res, await populateUser(user._id), 'User updated successfully');
  } catch (error) {
    next(error);
  }
};

export const resetUserPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { password } = resetPasswordSchema.parse(req.body);

    const user = await User.findById(req.params.id);
    if (!user) {
      throw AppError.notFound('User not found');
    }
    assertCanManagePrivileged(req, [], await currentRoleCodes(user), user._id.toString());

    user.passwordHash = await hashPassword(password);
    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    if (user.status === 'LOCKED') {
      user.status = 'ACTIVE';
    }
    await user.save();

    await logActivity('USER_PASSWORD_RESET', `Reset the password of ${user.name} (${user.employeeId})`, {
      req, entityType: 'USER', entityId: String(user._id), meta: { targetUserId: String(user._id) },
    });
    sendSuccess(res, null, 'Password reset successfully');
  } catch (error) {
    next(error);
  }
};

const bulkUserItemSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee ID is required'),
  name: z.string().trim().min(1, 'Name is required'),
  email: z.string().trim().email('Invalid email address').optional().or(z.literal('')),
  // Defaults to the Employee ID
  username: z.string().trim().optional(),
  departmentCode: z.string().trim().optional(),
  roleCode: z.string().trim().default('STAFF'),
  designation: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  password: z.string().min(6).optional(),
});

const bulkImportUsersSchema = z.object({
  users: z.array(bulkUserItemSchema).min(1, 'At least one user is required'),
  updateExisting: z.boolean().optional().default(false),
  defaultPassword: z.string().min(6).optional().default(COMMON_STAFF_PASSWORD),
});

export const bulkImportUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { users: userList, updateExisting, defaultPassword } = bulkImportUsersSchema.parse(req.body);

    const roles = await Role.find({});
    const roleMap = new Map(roles.map((r) => [r.code.toUpperCase(), r]));

    const departments = await Department.find({});
    const deptByCode = new Map(departments.map((d) => [d.code.toUpperCase(), d]));
    const deptByName = new Map(departments.map((d) => [d.name.toLowerCase(), d]));

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const errors: Array<{ row: number; employeeId: string; error: string }> = [];

    for (let i = 0; i < userList.length; i++) {
      const raw = userList[i];
      const item = { ...raw, username: (raw.username || raw.employeeId).toLowerCase(), email: raw.email ? raw.email.toLowerCase() : undefined };
      const rowNum = i + 1;
      const roleCodeUpper = (item.roleCode || 'STAFF').toUpperCase();
      const targetRole = roleMap.get(roleCodeUpper);

      if (!targetRole) {
        errors.push({
          row: rowNum,
          employeeId: item.employeeId,
          error: `Unknown role: '${item.roleCode}'. Must be one of: STAFF, HOD, QUALITY, ADMIN`,
        });
        continue;
      }

      if (PRIVILEGED_ROLES.includes(roleCodeUpper) && !canManageSuperAdmins(req)) {
        errors.push({ row: rowNum, employeeId: item.employeeId, error: `Only a Super Admin can create ${roleLabel(roleCodeUpper)} accounts` });
        continue;
      }

      // Department resolution
      let departmentDoc: any = null;
      if (item.departmentCode) {
        departmentDoc =
          deptByCode.get(item.departmentCode.toUpperCase()) ||
          deptByName.get(item.departmentCode.toLowerCase()) ||
          null;
      }

      const needsDept = DEPARTMENT_ROLES.includes(roleCodeUpper);
      if (needsDept && !departmentDoc) {
        errors.push({
          row: rowNum,
          employeeId: item.employeeId,
          error: `Department '${item.departmentCode || ''}' not found. Required for ${roleCodeUpper} role.`,
        });
        continue;
      }

      try {
        const existing = await User.findOne({
          $or: [
            { employeeId: item.employeeId },
            { username: item.username },
            ...(item.email ? [{ email: item.email }] : []),
          ],
        });

        if (existing) {
          if (!updateExisting) {
            skipped++;
            continue;
          }
          const existingPrivileged = (await currentRoleCodes(existing)).find((c) => PRIVILEGED_ROLES.includes(c));
          if (!canManageSuperAdmins(req) && existingPrivileged) {
            errors.push({ row: rowNum, employeeId: item.employeeId, error: `Only a Super Admin can change ${withArticle(roleLabel(existingPrivileged))} account` });
            continue;
          }

          // Update existing user
          existing.name = item.name;
          if (item.email) existing.email = item.email;
          if (item.designation) existing.designation = item.designation;
          if (item.phone) existing.phone = item.phone;
          // A department's current HOD keeps their role and department: a file listing them as Staff
          // would otherwise demote them while the department still points to them. Move an HOD on
          // the Departments screen instead.
          const headsDepartment = await Department.exists({ hodUserId: existing._id });
          if (departmentDoc && !headsDepartment) existing.departmentId = departmentDoc._id;
          if (targetRole && !headsDepartment) existing.roles = [targetRole._id as any];
          if (item.password) {
            existing.passwordHash = await hashPassword(item.password);
          }
          await existing.save();
          if (roleCodeUpper === ROLE_CODES.HOD && departmentDoc && !departmentDoc.hodUserId) {
            await Department.updateOne({ _id: departmentDoc._id }, { $set: { hodUserId: existing._id } });
          }
          updated++;
        } else {
          // Create new user
          const pwdToHash = item.password || defaultPassword;
          const newUser = await User.create({
            employeeId: item.employeeId,
            name: item.name,
            email: item.email,
            username: item.username,
            passwordHash: await hashPassword(pwdToHash),
            // Given the common starting password: they confirm their details and set their own on first login
            mustCompleteProfile: !item.password,
            phone: item.phone,
            departmentId: departmentDoc?._id || null,
            designation: item.designation,
            roles: [targetRole._id],
            status: 'ACTIVE',
          });

          if (roleCodeUpper === ROLE_CODES.HOD && departmentDoc && !departmentDoc.hodUserId) {
            await Department.updateOne({ _id: departmentDoc._id }, { $set: { hodUserId: newUser._id } });
          }
          imported++;
        }
      } catch (err: any) {
        errors.push({
          row: rowNum,
          employeeId: item.employeeId,
          error: err.message || 'Failed to save user',
        });
      }
    }

    await logActivity('USERS_BULK_IMPORTED', `Bulk import: ${imported} imported, ${updated} updated, ${skipped} skipped, ${errors.length} failed`, {
      req, meta: { imported, updated, skipped, failed: errors.length },
    });
    sendSuccess(
      res,
      {
        total: userList.length,
        imported,
        updated,
        skipped,
        failed: errors.length,
        errors,
      },
      `Bulk import completed: ${imported} imported, ${updated} updated, ${skipped} skipped, ${errors.length} failed`,
      200
    );
  } catch (error) {
    next(error);
  }
};

