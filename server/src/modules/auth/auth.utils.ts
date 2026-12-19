import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';

export interface JwtPayload {
  userId: string;
  username: string;
  roles: string[];
  permissions: string[];
  /** The user's home/primary department (for display and as a fallback scope). */
  departmentId?: string;
  /** Every department this user heads (an HOD may head more than one). Set per request from the
   *  database by the authenticate middleware; absent on signed tokens. Scoping uses this set, and
   *  falls back to [departmentId] when it is absent (older code paths, non-HODs). */
  departmentIds?: string[];
  /** Sign-in session (audit log); absent on tokens issued before sessions existed. */
  sid?: string;
}

export const hashPassword = async (password: string): Promise<string> => {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
};

export const comparePassword = async (password: string, hash: string): Promise<boolean> => {
  return bcrypt.compare(password, hash);
};

export const generateAccessToken = (payload: JwtPayload): string => {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: '15m',
  });
};

export const generateRefreshToken = (payload: JwtPayload): string => {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: '12h',
  });
};

export const verifyAccessToken = (token: string): JwtPayload => {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as JwtPayload;
};

export const verifyRefreshToken = (token: string): JwtPayload => {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as JwtPayload;
};
