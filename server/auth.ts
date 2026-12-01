import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { PermissionKey, UserRole } from '../src/types/itqan.ts';
import type { ItqanDb } from './db.ts';
import { getOrCreateSystemMeta, queryAll, queryOne, runSql } from './db.ts';

let persistedSessionSecret: string | null = null;

export async function initSessionSecret(db: ItqanDb): Promise<string> {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    persistedSessionSecret = envSecret;
    return persistedSessionSecret;
  }
  if (envSecret.length > 0 && envSecret.length < 16) {
    console.warn('[ITQAN Auth] SESSION_SECRET env var is shorter than 16 chars; falling back to 256-bit persisted secret.');
  }
  persistedSessionSecret = await getOrCreateSystemMeta(db, 'session_secret', () =>
    crypto.randomBytes(32).toString('hex')
  );
  return persistedSessionSecret;
}

export function getSessionSecretSource(): 'env' | 'db_meta' {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  return envSecret.length >= 16 ? 'env' : 'db_meta';
}

function getSessionSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) return envSecret;
  if (!persistedSessionSecret) {
    persistedSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return persistedSessionSecret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export interface SessionPayload {
  userId: string;
  role: UserRole;
  centerId: string | null;
  exp: number;
}

export function signToken(payload: Omit<SessionPayload, 'exp'>, ttlHours = 24 * 7): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + ttlHours * 3600 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.userId || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export interface AuthenticatedUser {
  id: string;
  national_id: string;
  full_name: string;
  role: UserRole;
  center_id: string | null;
  status: string;
  must_change_password: number;
  linked_entity_id: string | null;
  permissions: PermissionKey[];
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

export const ALL_PERMISSIONS: PermissionKey[] = [
  'view_all_centers',
  'manage_centers',
  'manage_admins',
  'manage_students',
  'manage_teachers',
  'manage_circles',
  'manage_attendance',
  'approve_dropout',
  'manage_recitations',
  'manage_plans',
  'manage_exams',
  'approve_exam_results',
  'issue_certificates',
  'manage_admin_affairs',
  'manage_courses',
  'manage_activities',
  'send_notifications',
  'export_reports',
  'import_bulk',
  'manage_backups',
  'view_audit_logs',
  'manage_settings',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  super_admin: ALL_PERMISSIONS,
  admin: [
    'manage_students',
    'manage_teachers',
    'manage_circles',
    'manage_attendance',
    'approve_dropout',
    'manage_recitations',
    'manage_plans',
    'manage_exams',
    'approve_exam_results',
    'issue_certificates',
    'manage_admin_affairs',
    'manage_courses',
    'manage_activities',
    'send_notifications',
    'export_reports',
    'import_bulk',
    'manage_backups',
    'view_audit_logs',
    'manage_settings',
  ],
  teacher: ['manage_students', 'manage_attendance', 'manage_recitations', 'manage_plans', 'export_reports'],
  student: [],
};

export async function loadUserWithPermissions(db: ItqanDb, userId: string): Promise<AuthenticatedUser | null> {
  const row = await queryOne<{
    id: string;
    national_id: string;
    full_name: string;
    role: UserRole;
    center_id: string | null;
    status: string;
    must_change_password: number;
    linked_entity_id: string | null;
  }>(
    db,
    'SELECT id, national_id, full_name, role, center_id, status, must_change_password, linked_entity_id FROM users WHERE id = ? AND deleted = 0',
    [userId]
  );
  if (!row) return null;

  if (row.role === 'super_admin') {
    return { ...row, permissions: ALL_PERMISSIONS };
  }

  const perms = await queryAll<{ permission_key: PermissionKey }>(
    db,
    'SELECT permission_key FROM user_permissions WHERE user_id = ?',
    [userId]
  );

  const permList = perms.length > 0 ? perms.map((p) => p.permission_key) : DEFAULT_ROLE_PERMISSIONS[row.role] || [];
  return { ...row, permissions: permList };
}

export function createAuthMiddleware(getDbFn: () => Promise<ItqanDb>) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          error: 'مطلوب تسجيل الدخول للوصول إلى هذا المورد',
          code: 'SESSION_REQUIRED',
        });
        return;
      }
      const token = authHeader.slice(7).trim();
      const payload = verifyToken(token);
      if (!payload) {
        res.status(401).json({
          error: 'انتهت صلاحية الجلسة أو رمز المصادقة غير صالح — يرجى تسجيل الدخول مجددًا',
          code: 'SESSION_EXPIRED',
        });
        return;
      }
      const db = await getDbFn();
      const user = await loadUserWithPermissions(db, payload.userId);
      if (!user) {
        res.status(401).json({
          error: 'تعذر العثور على الحساب أو انتهت الجلسة',
          code: 'ACCOUNT_NOT_FOUND',
        });
        return;
      }
      if (user.status !== 'نشط') {
        res.status(403).json({
          error: 'هذا الحساب موقوف يدويًا من قِبل الإدارة — تواصل مع مسؤول النظام لإعادة التفعيل',
          code: 'ACCOUNT_DEACTIVATED',
        });
        return;
      }
      req.authUser = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requirePermission(perm: PermissionKey) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'غير مصرح' });
      return;
    }
    if (user.role === 'super_admin' || user.permissions.includes(perm)) {
      next();
      return;
    }
    res.status(403).json({ error: 'ليس لديك صلاحية تنفيذ هذا الإجراء' });
  };
}

export async function appendAuditLog(
  db: ItqanDb,
  params: {
    userId: string;
    userName: string;
    centerId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    beforeValue?: string;
    afterValue?: string;
    deviceId?: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  await runSql(
    db,
    `INSERT INTO audit_logs (id, user_id, user_name, center_id, action, entity_type, entity_id, before_value, after_value, device_id, sync_status, version, created_at, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'متزامن', 1, ?, ?, 0)`,
    [
      crypto.randomUUID(),
      params.userId,
      params.userName,
      params.centerId,
      params.action,
      params.entityType,
      params.entityId,
      params.beforeValue || '',
      params.afterValue || '',
      params.deviceId || 'server',
      now,
      now,
    ]
  );
}
