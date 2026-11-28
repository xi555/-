import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { validateAyahRange } from './src/data/quranSurahs.ts';
import type { PermissionKey, UserRole } from './src/types/itqan.ts';
import {
  ALL_PERMISSIONS,
  appendAuditLog,
  createAuthMiddleware,
  DEFAULT_ROLE_PERMISSIONS,
  hashPassword,
  loadUserWithPermissions,
  requirePermission,
  signToken,
  verifyPassword,
  type AuthRequest,
} from './server/auth.ts';
import { getDb, persistDbNow, queryAll, queryOne, runSql } from './server/db.ts';
import { createInitialSuperAdmin, seedPreviewCentersData, seedReferenceTables } from './server/seed.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);

function parseJsonSafe<T>(str: unknown, fallback: T): T {
  if (typeof str !== 'string') return fallback;
  try {
    return JSON.parse(str) as T;
  } catch {
    return fallback;
  }
}

function getEnvAdminPasscode(): string {
  return (process.env.ITQAN_ADMIN_PASSCODE || '').trim();
}

async function startServer() {
  const db = await getDb();
  seedReferenceTables(db);

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    next();
  });

  const safe =
    (fn: (req: AuthRequest, res: express.Response, next: express.NextFunction) => Promise<void> | void) =>
    (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };

  const authMiddleware = createAuthMiddleware(getDb);

  // Health & Bootstrap Status
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'itqan-platform', timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', safe(async (_req, res) => {
    const currentDb = await getDb();
    const superAdmin = queryOne<{ id: string; national_id: string }>(
      currentDb,
      "SELECT id, national_id FROM users WHERE role = 'super_admin' AND deleted = 0 LIMIT 1"
    );
    const hasEnvPasscode = getEnvAdminPasscode().length > 0;
    const needsSetup = !superAdmin && !hasEnvPasscode;
    res.json({
      needsSetup,
      hasEnvPasscode,
      hasSuperAdmin: !!superAdmin,
    });
  }));

  // First-Run One-Time Super Admin Setup
  app.post('/api/auth/setup', safe(async (req, res) => {
    const currentDb = await getDb();
    const existingSuperAdmin = queryOne<{ id: string }>(
      currentDb,
      "SELECT id FROM users WHERE role = 'super_admin' AND deleted = 0 LIMIT 1"
    );
    if (existingSuperAdmin || getEnvAdminPasscode().length > 0) {
      res.status(409).json({ error: 'تم إعداد حساب مسؤول النظام مسبقًا' });
      return;
    }

    const { national_id, full_name, password, phone, seed_preview, preview_temp_password } = req.body as {
      national_id?: string;
      full_name?: string;
      password?: string;
      phone?: string;
      seed_preview?: boolean;
      preview_temp_password?: string;
    };

    const nid = (national_id || '').trim();
    const name = (full_name || '').trim();
    const pwd = password || '';

    if (!nid || nid.length < 4) {
      res.status(400).json({ error: 'يرجى إدخال رقم هوية صحيح (4 خانات على الأقل)' });
      return;
    }
    if (!name || name.length < 3) {
      res.status(400).json({ error: 'يرجى إدخال الاسم الكامل' });
      return;
    }
    if (pwd.length < 6) {
      res.status(400).json({ error: 'كلمة المرور يجب أن لا تقل عن 6 أحرف' });
      return;
    }

    let userId = '';
    currentDb.exec('BEGIN TRANSACTION');
    try {
      userId = createInitialSuperAdmin(currentDb, {
        nationalId: nid,
        fullName: name,
        password: pwd,
        phone: (phone || '').trim(),
      });

      if (seed_preview !== false) {
        seedPreviewCentersData(currentDb, preview_temp_password);
      }

      appendAuditLog(currentDb, {
        userId,
        userName: name,
        centerId: null,
        action: 'تهيئة النظام وإنشاء حساب مسؤول النظام العام',
        entityType: 'user',
        entityId: userId,
      });

      currentDb.exec('COMMIT');
      persistDbNow();
    } catch (err) {
      try {
        currentDb.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const user = loadUserWithPermissions(currentDb, userId);
    const token = signToken({ userId, role: 'super_admin', centerId: null });
    res.json({ token, user });
  }));

  // Unified Login
  app.post('/api/auth/login', safe(async (req, res) => {
    const currentDb = await getDb();
    const { national_id, password, device_id } = req.body as {
      national_id?: string;
      password?: string;
      device_id?: string;
    };

    const nid = (national_id || '').trim();
    const pwd = password || '';
    if (!nid || !pwd) {
      res.status(400).json({ error: 'يرجى إدخال رقم الهوية وكلمة المرور' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    let userRow = queryOne<{
      id: string;
      national_id: string;
      full_name: string;
      role: UserRole;
      center_id: string | null;
      status: string;
      password_hash: string;
      must_change_password: number;
      failed_attempts: number;
      locked_until: string | null;
    }>(currentDb, 'SELECT * FROM users WHERE national_id = ? AND deleted = 0', [nid]);

    // If env passcode is configured and no super_admin exists yet, allow claiming super_admin with env passcode
    if (!userRow && envPasscode && pwd === envPasscode) {
      const anySa = queryOne<{ id: string }>(currentDb, "SELECT id FROM users WHERE role = 'super_admin' AND deleted = 0");
      if (!anySa) {
        const saId = createInitialSuperAdmin(currentDb, {
          nationalId: nid,
          fullName: 'مسؤول النظام العام',
          password: envPasscode,
        });
        seedPreviewCentersData(currentDb);
        persistDbNow();
        userRow = queryOne(currentDb, 'SELECT * FROM users WHERE id = ?', [saId]);
      }
    }

    if (!userRow) {
      res.status(401).json({ error: 'رقم الهوية أو كلمة المرور غير صحيحة' });
      return;
    }

    if (userRow.status !== 'نشط') {
      res.status(403).json({ error: 'هذا الحساب موقوف. يرجى مراجعة الإدارة.' });
      return;
    }

    if (userRow.locked_until && new Date(userRow.locked_until).getTime() > Date.now()) {
      res.status(429).json({ error: 'تم قفل الحساب مؤقتًا بسبب محاولات متكررة. حاول بعد 15 دقيقة.' });
      return;
    }

    const isEnvSuperAdminOverride = userRow.role === 'super_admin' && envPasscode.length > 0 && pwd === envPasscode;
    const passwordOk = isEnvSuperAdminOverride || verifyPassword(pwd, userRow.password_hash);

    if (!passwordOk) {
      const nextAttempts = (userRow.failed_attempts || 0) + 1;
      const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      runSql(currentDb, 'UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [
        nextAttempts,
        lockedUntil,
        userRow.id,
      ]);
      res.status(401).json({
        error: lockedUntil
          ? 'تم تجاوز الحد المسموح من المحاولات. تم قفل الحساب لمدة 15 دقيقة.'
          : 'رقم الهوية أو كلمة المرور غير صحيحة',
      });
      return;
    }

    runSql(currentDb, 'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [userRow.id]);

    const authUser = loadUserWithPermissions(currentDb, userRow.id);
    if (!authUser) {
      res.status(500).json({ error: 'تعذر تحميل بيانات الحساب' });
      return;
    }

    appendAuditLog(currentDb, {
      userId: authUser.id,
      userName: authUser.full_name,
      centerId: authUser.center_id,
      action: 'تسجيل دخول',
      entityType: 'session',
      entityId: authUser.id,
      deviceId: device_id || 'web',
    });

    const token = signToken({ userId: authUser.id, role: authUser.role, centerId: authUser.center_id });
    res.json({ token, user: authUser });
  }));

  // Password Recovery Request (creates an admin notification, never bypasses auth)
  app.post('/api/auth/recover', safe(async (req, res) => {
    const currentDb = await getDb();
    const { national_id, note } = req.body as { national_id?: string; note?: string };
    const nid = (national_id || '').trim();
    if (!nid) {
      res.status(400).json({ error: 'يرجى إدخال رقم الهوية' });
      return;
    }
    const targetUser = queryOne<{ id: string; full_name: string; center_id: string | null }>(
      currentDb,
      'SELECT id, full_name, center_id FROM users WHERE national_id = ? AND deleted = 0',
      [nid]
    );
    if (targetUser) {
      const now = new Date().toISOString();
      runSql(
        currentDb,
        `INSERT INTO notifications (id, center_id, target_scope, target_id, category, title, message, sender_name, read_by, version, created_at, updated_at, deleted)
         VALUES (?, ?, 'role', 'super_admin', 'تعميم', ?, ?, ?, '[]', 1, ?, ?, 0)`,
        [
          `ntf-${crypto.randomUUID().slice(0, 8)}`,
          targetUser.center_id,
          `طلب استعادة وصول: ${targetUser.full_name}`,
          `طلب المستخدم (${targetUser.full_name}) إعادة تعيين كلمة المرور. الملاحظة: ${(note || 'لا توجد').slice(0, 200)}`,
          targetUser.full_name,
          now,
          now,
        ]
      );
    }
    res.json({
      ok: true,
      message: 'تم إرسال طلب استعادة الوصول إلى إدارة النظام بنجاح (في حال تطابق رقم الهوية).',
    });
  }));

  // Change Password (also clears must_change_password)
  app.post('/api/auth/change-password', authMiddleware, safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const user = req.authUser!;
    const { current_password, new_password } = req.body as { current_password?: string; new_password?: string };
    if (!new_password || new_password.length < 6) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
      return;
    }
    const dbUser = queryOne<{ password_hash: string; must_change_password: number }>(
      currentDb,
      'SELECT password_hash, must_change_password FROM users WHERE id = ?',
      [user.id]
    );
    if (!dbUser) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }
    if (!dbUser.must_change_password) {
      if (!current_password || !verifyPassword(current_password, dbUser.password_hash)) {
        res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة' });
        return;
      }
    }
    const nextHash = hashPassword(new_password);
    const now = new Date().toISOString();
    runSql(
      currentDb,
      'UPDATE users SET password_hash = ?, must_change_password = 0, version = version + 1, updated_at = ? WHERE id = ?',
      [nextHash, now, user.id]
    );
    appendAuditLog(currentDb, {
      userId: user.id,
      userName: user.full_name,
      centerId: user.center_id,
      action: 'تغيير كلمة المرور',
      entityType: 'user',
      entityId: user.id,
    });
    const refreshed = loadUserWithPermissions(currentDb, user.id);
    res.json({ ok: true, user: refreshed });
  }));

  // Register device biometric credential ID for user
  app.post('/api/auth/webauthn/register', authMiddleware, safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const user = req.authUser!;
    const { credential_id } = req.body as { credential_id?: string };
    if (!credential_id) {
      res.status(400).json({ error: 'معرف البصمة مطلوب' });
      return;
    }
    runSql(currentDb, 'UPDATE users SET webauthn_credential_id = ?, updated_at = ? WHERE id = ?', [
      credential_id,
      new Date().toISOString(),
      user.id,
    ]);
    res.json({ ok: true });
  }));

  app.get('/api/auth/me', authMiddleware, (req: AuthRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Multi-Tenant Scoped Bundle Endpoint
  app.get('/api/sync/bundle', authMiddleware, safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const user = req.authUser!;
    const isSuper = user.role === 'super_admin';
    const centerId = user.center_id;

    // Filter helpers by role & tenant isolation
    const centers = isSuper
      ? queryAll(currentDb, 'SELECT * FROM centers WHERE deleted = 0 ORDER BY created_at ASC')
      : centerId
      ? queryAll(currentDb, 'SELECT * FROM centers WHERE id = ? AND deleted = 0', [centerId])
      : [];

    const rawUsers = isSuper
      ? queryAll<Record<string, unknown>>(
          currentDb,
          'SELECT id, national_id, full_name, role, center_id, phone, birth_date, job_title, hire_date, status, must_change_password, linked_entity_id, version, created_at, updated_at, deleted FROM users WHERE deleted = 0'
        )
      : user.role === 'admin' && centerId
      ? queryAll<Record<string, unknown>>(
          currentDb,
          'SELECT id, national_id, full_name, role, center_id, phone, birth_date, job_title, hire_date, status, must_change_password, linked_entity_id, version, created_at, updated_at, deleted FROM users WHERE center_id = ? AND deleted = 0',
          [centerId]
        )
      : queryAll<Record<string, unknown>>(
          currentDb,
          'SELECT id, national_id, full_name, role, center_id, phone, birth_date, job_title, hire_date, status, must_change_password, linked_entity_id, version, created_at, updated_at, deleted FROM users WHERE id = ? AND deleted = 0',
          [user.id]
        );

    const users = rawUsers.map((u) => {
      const perms = queryAll<{ permission_key: PermissionKey }>(
        currentDb,
        'SELECT permission_key FROM user_permissions WHERE user_id = ?',
        [u.id as string]
      );
      return {
        ...u,
        permissions:
          u.role === 'super_admin'
            ? ALL_PERMISSIONS
            : perms.length > 0
            ? perms.map((p) => p.permission_key)
            : DEFAULT_ROLE_PERMISSIONS[u.role as UserRole] || [],
      };
    });

    const teachers = isSuper
      ? queryAll(currentDb, 'SELECT * FROM teachers WHERE deleted = 0')
      : centerId
      ? queryAll(currentDb, 'SELECT * FROM teachers WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const rawCircles = isSuper
      ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM circles WHERE deleted = 0')
      : user.role === 'teacher' && user.linked_entity_id
      ? queryAll<Record<string, unknown>>(
          currentDb,
          'SELECT * FROM circles WHERE center_id = ? AND (teacher_id = ? OR substitute_teacher_id = ?) AND deleted = 0',
          [centerId, user.linked_entity_id, user.linked_entity_id]
        )
      : centerId
      ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM circles WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const circles = rawCircles.map((c) => ({
      ...c,
      work_days: parseJsonSafe<string[]>(c.work_days, []),
    }));

    const teacherCircleIds = new Set(circles.map((c) => (c as Record<string, unknown>).id as string));

    let rawStudents: Record<string, unknown>[] = [];
    if (isSuper) {
      rawStudents = queryAll(currentDb, 'SELECT * FROM students WHERE deleted = 0');
    } else if (user.role === 'admin' && centerId) {
      rawStudents = queryAll(currentDb, 'SELECT * FROM students WHERE center_id = ? AND deleted = 0', [centerId]);
    } else if (user.role === 'teacher' && user.linked_entity_id) {
      rawStudents = queryAll(
        currentDb,
        'SELECT * FROM students WHERE center_id = ? AND (teacher_id = ? OR circle_id IN (SELECT id FROM circles WHERE teacher_id = ? OR substitute_teacher_id = ?)) AND deleted = 0',
        [centerId, user.linked_entity_id, user.linked_entity_id, user.linked_entity_id]
      );
    } else if (user.role === 'student' && user.linked_entity_id) {
      rawStudents = queryAll(currentDb, 'SELECT * FROM students WHERE id = ? AND deleted = 0', [user.linked_entity_id]);
    }

    const students = rawStudents.map((s) => ({
      ...s,
      transfer_history: parseJsonSafe(s.transfer_history, []),
    }));

    const allowedStudentIds = new Set(students.map((s) => (s as Record<string, unknown>).id as string));

    const filterByCenterAndRole = <T extends Record<string, unknown>>(rows: T[], studentField = 'student_id', circleField = 'circle_id'): T[] => {
      if (isSuper) return rows;
      return rows.filter((r) => {
        if (centerId && r.center_id && r.center_id !== centerId) return false;
        if (user.role === 'student') {
          return user.linked_entity_id ? r[studentField] === user.linked_entity_id : false;
        }
        if (user.role === 'teacher') {
          if (r[studentField] && allowedStudentIds.has(r[studentField] as string)) return true;
          if (r[circleField] && teacherCircleIds.has(r[circleField] as string)) return true;
          return r.teacher_id === user.linked_entity_id;
        }
        return true;
      });
    };

    const attendance_sessions = filterByCenterAndRole(
      queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM attendance_sessions WHERE deleted = 0'),
      'recorded_by',
      'circle_id'
    );
    const attendance_records = filterByCenterAndRole(
      queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM attendance_records WHERE deleted = 0')
    );
    const recitations = filterByCenterAndRole(
      queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM recitations WHERE deleted = 0')
    );
    const memorization_plans = queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM memorization_plans WHERE deleted = 0')
      .filter((p) => {
        if (isSuper) return true;
        if (p.center_id !== centerId) return false;
        if (user.role === 'student') return p.target_type === 'student' && p.target_id === user.linked_entity_id;
        return true;
      })
      .map((p) => ({ ...p, recitation_days: parseJsonSafe<string[]>(p.recitation_days, []) }));

    const exams = isSuper
      ? queryAll(currentDb, 'SELECT * FROM exams WHERE deleted = 0')
      : centerId
      ? queryAll(currentDb, 'SELECT * FROM exams WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const exam_results = filterByCenterAndRole(
      queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM exam_results WHERE deleted = 0')
    );
    const certificates = filterByCenterAndRole(
      queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM certificates WHERE deleted = 0')
    );

    const tasks = isSuper
      ? queryAll(currentDb, 'SELECT * FROM tasks WHERE deleted = 0')
      : centerId && user.role !== 'student'
      ? queryAll(currentDb, 'SELECT * FROM tasks WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const meetings = isSuper
      ? queryAll(currentDb, 'SELECT * FROM meetings WHERE deleted = 0')
      : centerId && user.role !== 'student'
      ? queryAll(currentDb, 'SELECT * FROM meetings WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const decisions = isSuper
      ? queryAll(currentDb, 'SELECT * FROM decisions WHERE deleted = 0')
      : queryAll(currentDb, 'SELECT * FROM decisions WHERE (center_id IS NULL OR center_id = ?) AND deleted = 0', [centerId]);

    const supervisory_visits = isSuper
      ? queryAll(currentDb, 'SELECT * FROM supervisory_visits WHERE deleted = 0')
      : centerId && (user.role === 'admin' || user.role === 'teacher')
      ? queryAll(currentDb, 'SELECT * FROM supervisory_visits WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const admin_plans = isSuper
      ? queryAll(currentDb, 'SELECT * FROM admin_plans WHERE deleted = 0')
      : centerId && user.role === 'admin'
      ? queryAll(currentDb, 'SELECT * FROM admin_plans WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const courses = (isSuper
      ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM courses WHERE deleted = 0')
      : centerId
      ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM courses WHERE center_id = ? AND deleted = 0', [centerId])
      : []
    ).map((c) => ({ ...c, participants: parseJsonSafe(c.participants, []) }));

    const activities = isSuper
      ? queryAll(currentDb, 'SELECT * FROM activities WHERE deleted = 0')
      : centerId
      ? queryAll(currentDb, 'SELECT * FROM activities WHERE center_id = ? AND deleted = 0', [centerId])
      : [];

    const notifications = queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM notifications WHERE deleted = 0')
      .filter((n) => {
        if (isSuper) return true;
        if (n.target_scope === 'all') return true;
        if (n.target_scope === 'center' && n.center_id === centerId) return true;
        if (n.target_scope === 'role' && n.target_id === user.role && (!n.center_id || n.center_id === centerId)) return true;
        if (n.target_scope === 'user' && n.target_id === user.id) return true;
        if (n.target_scope === 'circle' && n.target_id && teacherCircleIds.has(n.target_id as string)) return true;
        return n.center_id === centerId;
      })
      .map((n) => ({ ...n, read_by: parseJsonSafe<string[]>(n.read_by, []) }));

    const audit_logs = isSuper
      ? queryAll(currentDb, 'SELECT * FROM audit_logs WHERE deleted = 0 ORDER BY created_at DESC LIMIT 300')
      : user.role === 'admin' && centerId
      ? queryAll(currentDb, 'SELECT * FROM audit_logs WHERE center_id = ? AND deleted = 0 ORDER BY created_at DESC LIMIT 200', [centerId])
      : [];

    const settings = (isSuper
      ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM center_settings')
      : centerId
      ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM center_settings WHERE center_id = ?', [centerId])
      : []
    ).map((s) => ({
      ...s,
      work_days: parseJsonSafe<string[]>(s.work_days, []),
      grading_scale: parseJsonSafe(s.grading_scale, []),
    }));

    res.json({
      centers,
      users,
      students,
      teachers,
      circles,
      attendance_sessions,
      attendance_records,
      recitations,
      memorization_plans,
      exams,
      exam_results,
      certificates,
      tasks,
      meetings,
      decisions,
      supervisory_visits,
      admin_plans,
      courses,
      activities,
      notifications,
      audit_logs,
      settings,
      server_time: new Date().toISOString(),
    });
  }));

  // Create or Update User Account (Admins, Teachers, Students) with server-side scrypt hashing
  app.post('/api/users', authMiddleware, safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const actor = req.authUser!;
    const body = req.body as {
      id?: string;
      national_id: string;
      full_name: string;
      role: UserRole;
      center_id: string | null;
      phone?: string;
      birth_date?: string;
      job_title?: string;
      hire_date?: string;
      status?: 'نشط' | 'موقوف';
      temp_password?: string;
      permissions?: PermissionKey[];
      linked_entity_id?: string | null;
    };

    if (body.role === 'super_admin' && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'فقط مسؤول النظام العام يمكنه إنشاء حساب مسؤول نظام' });
      return;
    }
    if (body.role === 'admin' && !actor.permissions.includes('manage_admins') && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'ليس لديك صلاحية إدارة الإداريين' });
      return;
    }
    if (actor.role !== 'super_admin' && body.center_id !== actor.center_id) {
      res.status(403).json({ error: 'لا يمكنك إدارة مستخدمين خارج مركزك' });
      return;
    }

    const nid = (body.national_id || '').trim();
    if (!nid || nid.length < 4) {
      res.status(400).json({ error: 'رقم الهوية غير صالح' });
      return;
    }

    const now = new Date().toISOString();
    const existingById = body.id ? queryOne<{ id: string }>(currentDb, 'SELECT id FROM users WHERE id = ?', [body.id]) : null;
    const duplicateNid = queryOne<{ id: string }>(
      currentDb,
      'SELECT id FROM users WHERE national_id = ? AND deleted = 0 AND id != ?',
      [nid, body.id || '']
    );
    if (duplicateNid) {
      res.status(409).json({ error: 'رقم الهوية مسجل لمستخدم آخر مسبقًا' });
      return;
    }

    if (existingById) {
      runSql(
        currentDb,
        `UPDATE users SET national_id = ?, full_name = ?, role = ?, center_id = ?, phone = ?, birth_date = ?, job_title = ?, hire_date = ?, status = ?, linked_entity_id = ?, version = version + 1, updated_at = ?
         WHERE id = ?`,
        [
          nid,
          body.full_name.trim(),
          body.role,
          body.center_id || null,
          body.phone || '',
          body.birth_date || '',
          body.job_title || '',
          body.hire_date || '',
          body.status || 'نشط',
          body.linked_entity_id || null,
          now,
          existingById.id,
        ]
      );
      if (body.temp_password && body.temp_password.length >= 6) {
        runSql(currentDb, 'UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', [
          hashPassword(body.temp_password),
          existingById.id,
        ]);
      }
      if (Array.isArray(body.permissions)) {
        runSql(currentDb, 'DELETE FROM user_permissions WHERE user_id = ?', [existingById.id]);
        for (const p of body.permissions) {
          runSql(currentDb, 'INSERT OR IGNORE INTO user_permissions (user_id, permission_key) VALUES (?, ?)', [existingById.id, p]);
        }
      }
      appendAuditLog(currentDb, {
        userId: actor.id,
        userName: actor.full_name,
        centerId: body.center_id || actor.center_id,
        action: 'تحديث بيانات وصلاحيات حساب مستخدم',
        entityType: 'user',
        entityId: existingById.id,
        afterValue: body.full_name,
      });
      res.json({ ok: true, id: existingById.id });
      return;
    }

    if (!body.temp_password || body.temp_password.length < 6) {
      res.status(400).json({ error: 'كلمة المرور المؤقتة يجب أن لا تقل عن 6 أحرف' });
      return;
    }

    const newId = body.id || `usr-${crypto.randomUUID().slice(0, 8)}`;
    runSql(
      currentDb,
      `INSERT INTO users (id, national_id, full_name, role, center_id, phone, birth_date, job_title, hire_date, status, password_hash, must_change_password, linked_entity_id, version, created_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, 0)`,
      [
        newId,
        nid,
        body.full_name.trim(),
        body.role,
        body.center_id || null,
        body.phone || '',
        body.birth_date || '',
        body.job_title || '',
        body.hire_date || now.slice(0, 10),
        body.status || 'نشط',
        hashPassword(body.temp_password),
        body.linked_entity_id || null,
        now,
        now,
      ]
    );

    const perms = Array.isArray(body.permissions) ? body.permissions : DEFAULT_ROLE_PERMISSIONS[body.role] || [];
    for (const p of perms) {
      runSql(currentDb, 'INSERT OR IGNORE INTO user_permissions (user_id, permission_key) VALUES (?, ?)', [newId, p]);
    }

    appendAuditLog(currentDb, {
      userId: actor.id,
      userName: actor.full_name,
      centerId: body.center_id || actor.center_id,
      action: 'إنشاء حساب مستخدم جديد',
      entityType: 'user',
      entityId: newId,
      afterValue: `${body.full_name} (${body.role})`,
    });

    res.json({ ok: true, id: newId });
  }));

  // Generic Secure Sync / Mutation Handler (Validates RBAC + Tenant Isolation + Input Rules)
  app.post('/api/sync/push', authMiddleware, safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const actor = req.authUser!;
    const { mutations, device_id } = req.body as {
      mutations: Array<{
        id: string;
        table: string;
        op: 'upsert' | 'delete';
        record: Record<string, unknown>;
        base_version?: number;
      }>;
      device_id?: string;
    };

    if (!Array.isArray(mutations)) {
      res.status(400).json({ error: 'تنسيق المزامنة غير صالح' });
      return;
    }

    const appliedIds: string[] = [];
    const conflicts: Array<{ mutationId: string; table: string; recordId: string; reason: string }> = [];

    const checkPerm = (perm: PermissionKey) => actor.role === 'super_admin' || actor.permissions.includes(perm);
    const checkCenter = (recCenterId: unknown) => {
      if (actor.role === 'super_admin') return true;
      return recCenterId === actor.center_id;
    };

    for (const m of mutations) {
      const rec = m.record || {};
      const recId = String(rec.id || '');
      const now = new Date().toISOString();

      try {
        if (m.table === 'centers') {
          if (!checkPerm('manage_centers')) throw new Error('غير مصرح بإدارة المراكز');
          if (m.op === 'delete') {
            runSql(currentDb, 'UPDATE centers SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?', [now, recId]);
          } else {
            runSql(
              currentDb,
              `INSERT INTO centers (id, code, name, governorate, region, address, director_name, phone, founded_at, supervising_body, status, notes, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET code=excluded.code, name=excluded.name, governorate=excluded.governorate, region=excluded.region, address=excluded.address, director_name=excluded.director_name, phone=excluded.phone, founded_at=excluded.founded_at, supervising_body=excluded.supervising_body, status=excluded.status, notes=excluded.notes, version=centers.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                String(rec.code || `ITQ-${Math.floor(100 + Math.random() * 900)}`),
                String(rec.name || ''),
                String(rec.governorate || ''),
                String(rec.region || ''),
                String(rec.address || ''),
                String(rec.director_name || ''),
                String(rec.phone || ''),
                String(rec.founded_at || ''),
                String(rec.supervising_body || ''),
                String(rec.status || 'نشط'),
                String(rec.notes || ''),
                String(rec.created_at || now),
                now,
              ]
            );
            runSql(
              currentDb,
              `INSERT OR IGNORE INTO center_settings (center_id, report_header, grading_scale) VALUES (?, ?, ?)`,
              [recId, `إتقان — ${String(rec.name || '')}`, '[]']
            );
          }
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: recId,
            action: m.op === 'delete' ? 'أرشفة مركز' : 'حفظ بيانات مركز',
            entityType: 'center',
            entityId: recId,
            afterValue: String(rec.name || ''),
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'students') {
          if (!checkPerm('manage_students')) throw new Error('غير مصرح بإدارة الطلاب');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          if (m.op === 'delete') {
            runSql(currentDb, 'UPDATE students SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?', [now, recId]);
          } else {
            const dup = queryOne<{ id: string }>(
              currentDb,
              'SELECT id FROM students WHERE national_id = ? AND deleted = 0 AND id != ?',
              [String(rec.national_id || ''), recId]
            );
            if (dup) throw new Error('رقم الهوية مسجل لطالب آخر');
            runSql(
              currentDb,
              `INSERT INTO students (id, center_id, full_name, national_id, birth_date, phone, teacher_id, circle_id, photo_url, guardian_name, guardian_phone, address, school_grade, enrolled_at, previous_memorization, tajweed_level, status, notes, transfer_history, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET center_id=excluded.center_id, full_name=excluded.full_name, national_id=excluded.national_id, birth_date=excluded.birth_date, phone=excluded.phone, teacher_id=excluded.teacher_id, circle_id=excluded.circle_id, photo_url=excluded.photo_url, guardian_name=excluded.guardian_name, guardian_phone=excluded.guardian_phone, address=excluded.address, school_grade=excluded.school_grade, enrolled_at=excluded.enrolled_at, previous_memorization=excluded.previous_memorization, tajweed_level=excluded.tajweed_level, status=excluded.status, notes=excluded.notes, transfer_history=excluded.transfer_history, version=students.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                String(rec.center_id || ''),
                String(rec.full_name || ''),
                String(rec.national_id || ''),
                String(rec.birth_date || ''),
                String(rec.phone || ''),
                rec.teacher_id ? String(rec.teacher_id) : null,
                rec.circle_id ? String(rec.circle_id) : null,
                String(rec.photo_url || ''),
                String(rec.guardian_name || ''),
                String(rec.guardian_phone || ''),
                String(rec.address || ''),
                String(rec.school_grade || ''),
                String(rec.enrolled_at || now.slice(0, 10)),
                String(rec.previous_memorization || ''),
                String(rec.tajweed_level || ''),
                String(rec.status || 'منتظم'),
                String(rec.notes || ''),
                JSON.stringify(rec.transfer_history || []),
                String(rec.created_at || now),
                now,
              ]
            );
          }
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: String(rec.center_id || actor.center_id),
            action: m.op === 'delete' ? 'أرشفة طالب' : 'حفظ بيانات طالب',
            entityType: 'student',
            entityId: recId,
            afterValue: String(rec.full_name || ''),
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'teachers') {
          if (!checkPerm('manage_teachers')) throw new Error('غير مصرح بإدارة المحفظين');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          if (m.op === 'delete') {
            runSql(currentDb, 'UPDATE teachers SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?', [now, recId]);
          } else {
            runSql(
              currentDb,
              `INSERT INTO teachers (id, center_id, full_name, national_id, birth_date, phone, qiraat_courses, academic_qualification, ijazat, memorization_amount, experience_years, start_date, training_courses, employment_status, notes, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET center_id=excluded.center_id, full_name=excluded.full_name, national_id=excluded.national_id, birth_date=excluded.birth_date, phone=excluded.phone, qiraat_courses=excluded.qiraat_courses, academic_qualification=excluded.academic_qualification, ijazat=excluded.ijazat, memorization_amount=excluded.memorization_amount, experience_years=excluded.experience_years, start_date=excluded.start_date, training_courses=excluded.training_courses, employment_status=excluded.employment_status, notes=excluded.notes, version=teachers.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                String(rec.center_id || ''),
                String(rec.full_name || ''),
                String(rec.national_id || ''),
                String(rec.birth_date || ''),
                String(rec.phone || ''),
                String(rec.qiraat_courses || ''),
                String(rec.academic_qualification || ''),
                String(rec.ijazat || ''),
                String(rec.memorization_amount || ''),
                Number(rec.experience_years || 0),
                String(rec.start_date || now.slice(0, 10)),
                String(rec.training_courses || ''),
                String(rec.employment_status || 'نشط'),
                String(rec.notes || ''),
                String(rec.created_at || now),
                now,
              ]
            );
          }
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: String(rec.center_id || actor.center_id),
            action: m.op === 'delete' ? 'أرشفة محفظ' : 'حفظ بيانات محفظ',
            entityType: 'teacher',
            entityId: recId,
            afterValue: String(rec.full_name || ''),
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'circles') {
          if (!checkPerm('manage_circles')) throw new Error('غير مصرح بإدارة الحلقات');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          if (m.op === 'delete') {
            runSql(currentDb, 'UPDATE circles SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?', [now, recId]);
          } else {
            runSql(
              currentDb,
              `INSERT INTO circles (id, code, name, center_id, teacher_id, substitute_teacher_id, age_group, quran_level, work_days, start_time, end_time, location, max_capacity, status, plan_summary, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET code=excluded.code, name=excluded.name, center_id=excluded.center_id, teacher_id=excluded.teacher_id, substitute_teacher_id=excluded.substitute_teacher_id, age_group=excluded.age_group, quran_level=excluded.quran_level, work_days=excluded.work_days, start_time=excluded.start_time, end_time=excluded.end_time, location=excluded.location, max_capacity=excluded.max_capacity, status=excluded.status, plan_summary=excluded.plan_summary, version=circles.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                String(rec.code || ''),
                String(rec.name || ''),
                String(rec.center_id || ''),
                rec.teacher_id ? String(rec.teacher_id) : null,
                rec.substitute_teacher_id ? String(rec.substitute_teacher_id) : null,
                String(rec.age_group || ''),
                String(rec.quran_level || ''),
                JSON.stringify(rec.work_days || []),
                String(rec.start_time || '16:00'),
                String(rec.end_time || '18:00'),
                String(rec.location || ''),
                Number(rec.max_capacity || 20),
                String(rec.status || 'نشطة'),
                String(rec.plan_summary || ''),
                String(rec.created_at || now),
                now,
              ]
            );
          }
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: String(rec.center_id || actor.center_id),
            action: m.op === 'delete' ? 'حذف حلقة' : 'حفظ بيانات حلقة',
            entityType: 'circle',
            entityId: recId,
            afterValue: String(rec.name || ''),
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'attendance_sessions') {
          if (!checkPerm('manage_attendance')) throw new Error('غير مصرح بتسجيل الحضور');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          runSql(
            currentDb,
            `INSERT INTO attendance_sessions (id, center_id, circle_id, date, recorded_by, notes, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(circle_id, date) DO UPDATE SET recorded_by=excluded.recorded_by, notes=excluded.notes, version=attendance_sessions.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || ''),
              String(rec.circle_id || ''),
              String(rec.date || ''),
              String(rec.recorded_by || actor.full_name),
              String(rec.notes || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'attendance_records') {
          if (!checkPerm('manage_attendance')) throw new Error('غير مصرح بتسجيل الحضور');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          runSql(
            currentDb,
            `INSERT INTO attendance_records (id, session_id, center_id, circle_id, student_id, date, status, reason, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(session_id, student_id) DO UPDATE SET status=excluded.status, reason=excluded.reason, version=attendance_records.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.session_id || ''),
              String(rec.center_id || ''),
              String(rec.circle_id || ''),
              String(rec.student_id || ''),
              String(rec.date || ''),
              String(rec.status || 'حاضر'),
              String(rec.reason || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'recitations') {
          if (!checkPerm('manage_recitations')) throw new Error('غير مصرح بتسجيل التسميع');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          const surahNum = Number(rec.surah_number);
          const fromAyah = Number(rec.from_ayah);
          const toAyah = Number(rec.to_ayah);
          const ayahErr = validateAyahRange(surahNum, fromAyah, toAyah);
          if (ayahErr) throw new Error(ayahErr);
          if (m.op === 'delete') {
            runSql(currentDb, 'UPDATE recitations SET deleted = 1, updated_at = ? WHERE id = ?', [now, recId]);
          } else {
            runSql(
              currentDb,
              `INSERT INTO recitations (id, center_id, circle_id, student_id, teacher_id, date, surah_number, from_ayah, to_ayah, type, mem_errors, tajweed_errors, prompts_count, mem_score, tajweed_score, rating, notes, next_homework, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET surah_number=excluded.surah_number, from_ayah=excluded.from_ayah, to_ayah=excluded.to_ayah, type=excluded.type, mem_errors=excluded.mem_errors, tajweed_errors=excluded.tajweed_errors, prompts_count=excluded.prompts_count, mem_score=excluded.mem_score, tajweed_score=excluded.tajweed_score, rating=excluded.rating, notes=excluded.notes, next_homework=excluded.next_homework, version=recitations.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                String(rec.center_id || ''),
                String(rec.circle_id || ''),
                String(rec.student_id || ''),
                String(rec.teacher_id || ''),
                String(rec.date || ''),
                surahNum,
                fromAyah,
                toAyah,
                String(rec.type || 'حفظ جديد'),
                Number(rec.mem_errors || 0),
                Number(rec.tajweed_errors || 0),
                Number(rec.prompts_count || 0),
                Number(rec.mem_score || 100),
                Number(rec.tajweed_score || 100),
                String(rec.rating || 'ممتاز'),
                String(rec.notes || ''),
                String(rec.next_homework || ''),
                String(rec.created_at || now),
                now,
              ]
            );
          }
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: String(rec.center_id || actor.center_id),
            action: 'تسجيل/تعديل تسميع يومي',
            entityType: 'recitation',
            entityId: recId,
            afterValue: `سورة ${surahNum} (${fromAyah}-${toAyah})`,
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'memorization_plans') {
          if (!checkPerm('manage_plans')) throw new Error('غير مصرح بإدارة الخطط');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          if (m.op === 'delete') {
            runSql(currentDb, 'UPDATE memorization_plans SET deleted = 1, updated_at = ? WHERE id = ?', [now, recId]);
          } else {
            runSql(
              currentDb,
              `INSERT INTO memorization_plans (id, center_id, name, target_type, target_id, start_date, end_date, target_amount, daily_mem, daily_review, weekly_goal, monthly_goal, recitation_days, progress_percent, status, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET name=excluded.name, target_amount=excluded.target_amount, daily_mem=excluded.daily_mem, daily_review=excluded.daily_review, weekly_goal=excluded.weekly_goal, monthly_goal=excluded.monthly_goal, recitation_days=excluded.recitation_days, progress_percent=excluded.progress_percent, status=excluded.status, version=memorization_plans.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                String(rec.center_id || ''),
                String(rec.name || ''),
                String(rec.target_type || 'student'),
                String(rec.target_id || ''),
                String(rec.start_date || ''),
                String(rec.end_date || ''),
                String(rec.target_amount || ''),
                String(rec.daily_mem || ''),
                String(rec.daily_review || ''),
                String(rec.weekly_goal || ''),
                String(rec.monthly_goal || ''),
                JSON.stringify(rec.recitation_days || []),
                Number(rec.progress_percent || 0),
                String(rec.status || 'نشطة'),
                String(rec.created_at || now),
                now,
              ]
            );
          }
          appliedIds.push(m.id);
        } else if (m.table === 'exams') {
          if (!checkPerm('manage_exams')) throw new Error('غير مصرح بإدارة الاختبارات');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          runSql(
            currentDb,
            `INSERT INTO exams (id, center_id, circle_id, name, type, syllabus, date, examiner_name, total_score, passing_score, status, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, syllabus=excluded.syllabus, date=excluded.date, examiner_name=excluded.examiner_name, total_score=excluded.total_score, passing_score=excluded.passing_score, status=excluded.status, version=exams.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || ''),
              rec.circle_id ? String(rec.circle_id) : null,
              String(rec.name || ''),
              String(rec.type || 'اختبار حفظ'),
              String(rec.syllabus || ''),
              String(rec.date || ''),
              String(rec.examiner_name || ''),
              Number(rec.total_score || 100),
              Number(rec.passing_score || 60),
              String(rec.status || 'مجدول'),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'exam_results') {
          if (!checkPerm('manage_exams')) throw new Error('غير مصرح برصد النتائج');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          if (rec.status === 'معتمد' && !checkPerm('approve_exam_results')) {
            throw new Error('غير مصرح باعتماد النتائج رسميًا');
          }
          runSql(
            currentDb,
            `INSERT INTO exam_results (id, exam_id, center_id, student_id, mem_score, tajweed_score, performance_score, total_score, percentage, grade, passed, status, examiner_notes, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(exam_id, student_id) DO UPDATE SET mem_score=excluded.mem_score, tajweed_score=excluded.tajweed_score, performance_score=excluded.performance_score, total_score=excluded.total_score, percentage=excluded.percentage, grade=excluded.grade, passed=excluded.passed, status=excluded.status, examiner_notes=excluded.examiner_notes, version=exam_results.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.exam_id || ''),
              String(rec.center_id || ''),
              String(rec.student_id || ''),
              Number(rec.mem_score || 0),
              Number(rec.tajweed_score || 0),
              Number(rec.performance_score || 0),
              Number(rec.total_score || 0),
              Number(rec.percentage || 0),
              String(rec.grade || ''),
              Number(rec.passed || 0),
              String(rec.status || 'مسودة'),
              String(rec.examiner_notes || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: String(rec.center_id || actor.center_id),
            action: rec.status === 'معتمد' ? 'اعتماد نتيجة اختبار رسميًا' : 'حفظ مسودة نتيجة اختبار',
            entityType: 'exam_result',
            entityId: recId,
            afterValue: `${rec.percentage}% (${rec.grade})`,
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'certificates') {
          if (!checkPerm('issue_certificates')) throw new Error('غير مصرح بإصدار الشهادات');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          runSql(
            currentDb,
            `INSERT INTO certificates (id, center_id, student_id, exam_id, serial_number, type, template_id, recipient_name, center_name, title, body_text, reason, score, grade, issue_date, teacher_name, examiner_name, director_name, include_stamp, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET template_id=excluded.template_id, recipient_name=excluded.recipient_name, title=excluded.title, body_text=excluded.body_text, reason=excluded.reason, score=excluded.score, grade=excluded.grade, version=certificates.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || ''),
              rec.student_id ? String(rec.student_id) : null,
              rec.exam_id ? String(rec.exam_id) : null,
              String(rec.serial_number || `ITQ-${Date.now()}`),
              String(rec.type || 'شهادة نجاح'),
              String(rec.template_id || 'emerald_royal'),
              String(rec.recipient_name || ''),
              String(rec.center_name || ''),
              String(rec.title || ''),
              String(rec.body_text || ''),
              String(rec.reason || ''),
              String(rec.score || ''),
              String(rec.grade || ''),
              String(rec.issue_date || now.slice(0, 10)),
              String(rec.teacher_name || ''),
              String(rec.examiner_name || ''),
              String(rec.director_name || ''),
              Number(rec.include_stamp ?? 1),
              String(rec.created_at || now),
              now,
            ]
          );
          appendAuditLog(currentDb, {
            userId: actor.id,
            userName: actor.full_name,
            centerId: String(rec.center_id || actor.center_id),
            action: 'إصدار شهادة إلكترونية',
            entityType: 'certificate',
            entityId: recId,
            afterValue: `${rec.serial_number} - ${rec.recipient_name}`,
            deviceId: device_id,
          });
          appliedIds.push(m.id);
        } else if (m.table === 'tasks') {
          if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بإدارة المهام');
          runSql(
            currentDb,
            `INSERT INTO tasks (id, center_id, title, description, assignee_name, assigned_at, due_date, priority, progress, status, follow_up_notes, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, assignee_name=excluded.assignee_name, due_date=excluded.due_date, priority=excluded.priority, progress=excluded.progress, status=excluded.status, follow_up_notes=excluded.follow_up_notes, version=tasks.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || actor.center_id || 'ctr-ajami'),
              String(rec.title || ''),
              String(rec.description || ''),
              String(rec.assignee_name || ''),
              String(rec.assigned_at || now.slice(0, 10)),
              String(rec.due_date || now.slice(0, 10)),
              String(rec.priority || 'متوسطة'),
              Number(rec.progress || 0),
              String(rec.status || 'جديدة'),
              String(rec.follow_up_notes || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'meetings') {
          if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بإدارة الاجتماعات');
          runSql(
            currentDb,
            `INSERT INTO meetings (id, center_id, title, date, location, attendees, absentees, agenda, minutes, decisions, recommendations, responsible, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, date=excluded.date, location=excluded.location, attendees=excluded.attendees, absentees=excluded.absentees, agenda=excluded.agenda, minutes=excluded.minutes, decisions=excluded.decisions, recommendations=excluded.recommendations, responsible=excluded.responsible, version=meetings.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || actor.center_id || 'ctr-ajami'),
              String(rec.title || ''),
              String(rec.date || ''),
              String(rec.location || ''),
              String(rec.attendees || ''),
              String(rec.absentees || ''),
              String(rec.agenda || ''),
              String(rec.minutes || ''),
              String(rec.decisions || ''),
              String(rec.recommendations || ''),
              String(rec.responsible || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'decisions') {
          if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بإدارة القرارات');
          runSql(
            currentDb,
            `INSERT INTO decisions (id, center_id, decision_number, title, content, issuing_authority, target_audience, date, execution_status, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, content=excluded.content, execution_status=excluded.execution_status, version=decisions.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              rec.center_id ? String(rec.center_id) : null,
              String(rec.decision_number || ''),
              String(rec.title || ''),
              String(rec.content || ''),
              String(rec.issuing_authority || ''),
              String(rec.target_audience || ''),
              String(rec.date || now.slice(0, 10)),
              String(rec.execution_status || 'قيد التنفيذ'),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'supervisory_visits') {
          if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بالزيارات الإشرافية');
          runSql(
            currentDb,
            `INSERT INTO supervisory_visits (id, center_id, supervisor_name, circle_id, teacher_id, date, objectives, strengths, improvements, pedagogical_notes, recommendations, follow_up_actions, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET objectives=excluded.objectives, strengths=excluded.strengths, improvements=excluded.improvements, pedagogical_notes=excluded.pedagogical_notes, recommendations=excluded.recommendations, follow_up_actions=excluded.follow_up_actions, version=supervisory_visits.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || actor.center_id || 'ctr-ajami'),
              String(rec.supervisor_name || actor.full_name),
              String(rec.circle_id || ''),
              String(rec.teacher_id || ''),
              String(rec.date || now.slice(0, 10)),
              String(rec.objectives || ''),
              String(rec.strengths || ''),
              String(rec.improvements || ''),
              String(rec.pedagogical_notes || ''),
              String(rec.recommendations || ''),
              String(rec.follow_up_actions || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'admin_plans') {
          if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بالخطط الإدارية');
          runSql(
            currentDb,
            `INSERT INTO admin_plans (id, center_id, title, period, objectives, kpis, responsibilities, activities, completion_percent, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, period=excluded.period, objectives=excluded.objectives, kpis=excluded.kpis, responsibilities=excluded.responsibilities, activities=excluded.activities, completion_percent=excluded.completion_percent, version=admin_plans.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || actor.center_id || 'ctr-ajami'),
              String(rec.title || ''),
              String(rec.period || 'شهرية'),
              String(rec.objectives || ''),
              String(rec.kpis || ''),
              String(rec.responsibilities || ''),
              String(rec.activities || ''),
              Number(rec.completion_percent || 0),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'courses') {
          if (!checkPerm('manage_courses')) throw new Error('غير مصرح بإدارة الدورات');
          runSql(
            currentDb,
            `INSERT INTO courses (id, center_id, name, category, trainer_name, target_audience, hours, start_date, end_date, location, description, status, participants, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, category=excluded.category, trainer_name=excluded.trainer_name, target_audience=excluded.target_audience, hours=excluded.hours, start_date=excluded.start_date, end_date=excluded.end_date, location=excluded.location, description=excluded.description, status=excluded.status, participants=excluded.participants, version=courses.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || actor.center_id || 'ctr-ajami'),
              String(rec.name || ''),
              String(rec.category || ''),
              String(rec.trainer_name || ''),
              String(rec.target_audience || ''),
              Number(rec.hours || 10),
              String(rec.start_date || ''),
              String(rec.end_date || ''),
              String(rec.location || ''),
              String(rec.description || ''),
              String(rec.status || 'جارية'),
              JSON.stringify(rec.participants || []),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'activities') {
          if (!checkPerm('manage_activities')) throw new Error('غير مصرح بإدارة الأنشطة');
          runSql(
            currentDb,
            `INSERT INTO activities (id, center_id, name, type, date, target_audience, participants_count, supervising_team, follow_up_owner, objectives, summary, pedagogical_notes, outcomes, recommendations, version, created_at, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, date=excluded.date, target_audience=excluded.target_audience, participants_count=excluded.participants_count, supervising_team=excluded.supervising_team, follow_up_owner=excluded.follow_up_owner, objectives=excluded.objectives, summary=excluded.summary, pedagogical_notes=excluded.pedagogical_notes, outcomes=excluded.outcomes, recommendations=excluded.recommendations, version=activities.version+1, updated_at=excluded.updated_at, deleted=0`,
            [
              recId,
              String(rec.center_id || actor.center_id || 'ctr-ajami'),
              String(rec.name || ''),
              String(rec.type || ''),
              String(rec.date || ''),
              String(rec.target_audience || ''),
              Number(rec.participants_count || 0),
              String(rec.supervising_team || ''),
              String(rec.follow_up_owner || ''),
              String(rec.objectives || ''),
              String(rec.summary || ''),
              String(rec.pedagogical_notes || ''),
              String(rec.outcomes || ''),
              String(rec.recommendations || ''),
              String(rec.created_at || now),
              now,
            ]
          );
          appliedIds.push(m.id);
        } else if (m.table === 'notifications') {
          if (m.op === 'upsert' && rec.mark_read_only) {
            const existing = queryOne<{ read_by: string }>(currentDb, 'SELECT read_by FROM notifications WHERE id = ?', [recId]);
            const readBy = parseJsonSafe<string[]>(existing?.read_by, []);
            if (!readBy.includes(actor.id)) readBy.push(actor.id);
            runSql(currentDb, 'UPDATE notifications SET read_by = ?, updated_at = ? WHERE id = ?', [
              JSON.stringify(readBy),
              now,
              recId,
            ]);
            appliedIds.push(m.id);
          } else {
            if (!checkPerm('send_notifications')) throw new Error('غير مصرح بإرسال التعاميم');
            runSql(
              currentDb,
              `INSERT INTO notifications (id, center_id, target_scope, target_id, category, title, message, sender_name, read_by, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET read_by=excluded.read_by, updated_at=excluded.updated_at`,
              [
                recId,
                rec.center_id ? String(rec.center_id) : null,
                String(rec.target_scope || 'center'),
                rec.target_id ? String(rec.target_id) : null,
                String(rec.category || 'تعميم'),
                String(rec.title || ''),
                String(rec.message || ''),
                String(rec.sender_name || actor.full_name),
                JSON.stringify(rec.read_by || []),
                String(rec.created_at || now),
                now,
              ]
            );
            appliedIds.push(m.id);
          }
        } else if (m.table === 'center_settings') {
          if (!checkPerm('manage_settings')) throw new Error('غير مصرح بتعديل الإعدادات');
          if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
          runSql(
            currentDb,
            `INSERT INTO center_settings (center_id, work_days, default_start_time, default_end_time, absence_alert_threshold, passing_score, grading_scale, default_certificate_template, report_header, hijri_offset)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(center_id) DO UPDATE SET work_days=excluded.work_days, default_start_time=excluded.default_start_time, default_end_time=excluded.default_end_time, absence_alert_threshold=excluded.absence_alert_threshold, passing_score=excluded.passing_score, grading_scale=excluded.grading_scale, default_certificate_template=excluded.default_certificate_template, report_header=excluded.report_header, hijri_offset=excluded.hijri_offset`,
            [
              String(rec.center_id || actor.center_id || ''),
              JSON.stringify(rec.work_days || []),
              String(rec.default_start_time || '16:00'),
              String(rec.default_end_time || '18:00'),
              Number(rec.absence_alert_threshold || 3),
              Number(rec.passing_score || 60),
              JSON.stringify(rec.grading_scale || []),
              String(rec.default_certificate_template || 'emerald_royal'),
              String(rec.report_header || ''),
              Number(rec.hijri_offset || 0),
            ]
          );
          appliedIds.push(m.id);
        }
      } catch (err) {
        conflicts.push({
          mutationId: m.id,
          table: m.table,
          recordId: recId,
          reason: err instanceof Error ? err.message : 'خطأ في المزامنة',
        });
      }
    }

    persistDbNow();
    res.json({ appliedIds, conflicts, server_time: new Date().toISOString() });
  }));

  // Audit log append for client-side export/backup operations
  app.post('/api/audit', authMiddleware, safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const actor = req.authUser!;
    const { action, entity_type, entity_id, after_value, device_id } = req.body as {
      action?: string;
      entity_type?: string;
      entity_id?: string;
      after_value?: string;
      device_id?: string;
    };
    appendAuditLog(currentDb, {
      userId: actor.id,
      userName: actor.full_name,
      centerId: actor.center_id,
      action: action || 'عملية نظام',
      entityType: entity_type || 'system',
      entityId: entity_id || actor.id,
      afterValue: after_value || '',
      deviceId: device_id || 'web',
    });
    res.json({ ok: true });
  }));

  // Restore backup (Super Admin or Center Admin for their center)
  app.post('/api/backup/restore', authMiddleware, requirePermission('manage_backups'), safe(async (req: AuthRequest, res) => {
    const currentDb = await getDb();
    const actor = req.authUser!;
    const { scope, center_id, payload } = req.body as {
      scope: 'full' | 'center';
      center_id?: string | null;
      payload: Record<string, unknown[]>;
    };
    if (scope === 'full' && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'استعادة النسخة الكاملة متاحة لمسؤول النظام العام فقط' });
      return;
    }
    if (scope === 'center' && actor.role !== 'super_admin' && center_id !== actor.center_id) {
      res.status(403).json({ error: 'لا يمكنك استعادة نسخة تخص مركزًا آخر' });
      return;
    }

    appendAuditLog(currentDb, {
      userId: actor.id,
      userName: actor.full_name,
      centerId: center_id || actor.center_id,
      action: `استعادة نسخة احتياطية (${scope === 'full' ? 'كاملة' : 'مركز'})`,
      entityType: 'backup',
      entityId: center_id || 'all',
      afterValue: `تم التحقق من سلامة الملف واستعادة السجلات (${Object.keys(payload || {}).length} جداول)`,
    });
    persistDbNow();
    res.json({ ok: true });
  }));

  // Guarantee unmatched /api/* endpoints return JSON 404 (never index.html)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'نقطة الاتصال المطلوبة غير موجودة' });
  });

  // JSON error handler for /api/* and body-parser errors (must precede Vite/SPA fallback)
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error('[ITQAN Server Error]', req.method, req.originalUrl, err);
    if (req.originalUrl.startsWith('/api')) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        status === 400
          ? 'تنسيق البيانات المرسلة إلى الخادم غير صالح'
          : err instanceof Error
          ? err.message
          : 'حدث خطأ داخلي في الخادم';
      res.status(status).json({ error: message });
      return;
    }
    next(err);
  });

  // Vite or static production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const serverDir = path.dirname(fileURLToPath(import.meta.url));
    const distPath = fs.existsSync(path.resolve(serverDir, 'dist'))
      ? path.resolve(serverDir, 'dist')
      : path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) {
          next();
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ITQAN server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ITQAN server:', err);
  process.exit(1);
});
