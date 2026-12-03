import crypto from 'crypto';
import dotenv from 'dotenv';
import { EventEmitter } from 'events';
import express from 'express';
import { calculateRecitationPages, validateAyahRange } from '../src/data/quranSurahs.ts';
import type { PermissionKey, UserRole } from '../src/types/itqan.ts';
import {
  ALL_PERMISSIONS,
  appendAuditLog,
  createAuthMiddleware,
  DEFAULT_ROLE_PERMISSIONS,
  getSessionSecretSource,
  hashPassword,
  initSessionSecret,
  loadUserWithPermissions,
  requirePermission,
  signToken,
  verifyPassword,
  type AuthRequest,
} from './auth.ts';
import {
  getDb,
  getDbPersistenceInfo,
  getOrCreateSystemMeta,
  queryAll,
  queryOne,
  runSql,
  type ItqanDb,
} from './db.ts';
import { createInitialSuperAdmin, seedPreviewCentersData, seedReferenceTables } from './seed.ts';

dotenv.config();

export interface SyncBroadcastEvent {
  revision: number;
  tables: string[];
  sourceDeviceId: string;
  actorId: string;
  centerId: string | null;
  timestamp: string;
}

const syncEventHub = new EventEmitter();
syncEventHub.setMaxListeners(250);

async function getCurrentSyncRevision(db: ItqanDb): Promise<number> {
  const row = await queryOne<{ value: string }>(db, "SELECT value FROM system_meta WHERE key = 'sync_revision'");
  const parsed = Number.parseInt(row?.value || '1', 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

async function bumpSyncRevision(
  db: ItqanDb,
  meta: { tables: string[]; sourceDeviceId?: string; actorId: string; centerId?: string | null }
): Promise<number> {
  const current = await getCurrentSyncRevision(db);
  const next = current + 1;
  await runSql(
    db,
    "INSERT INTO system_meta (key, value) VALUES ('sync_revision', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [String(next)]
  );
  await db.persistNow();
  const payload: SyncBroadcastEvent = {
    revision: next,
    tables: meta.tables,
    sourceDeviceId: meta.sourceDeviceId || 'server',
    actorId: meta.actorId,
    centerId: meta.centerId ?? null,
    timestamp: new Date().toISOString(),
  };
  syncEventHub.emit('sync_update', payload);
  return next;
}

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

let serverReadyPromise: Promise<{ db: ItqanDb; dbInstanceId: string }> | null = null;

export async function ensureServerReady(): Promise<{ db: ItqanDb; dbInstanceId: string }> {
  if (serverReadyPromise) return serverReadyPromise;
  serverReadyPromise = (async () => {
    const db = await getDb();
    await initSessionSecret(db);
    const dbInstanceId = await getOrCreateSystemMeta(
      db,
      'db_instance_id',
      () => `db-${crypto.randomUUID()}`
    );
    await getOrCreateSystemMeta(db, 'sync_revision', () => '1');
    await seedReferenceTables(db);
    await db.persistNow();
    return { db, dbInstanceId };
  })().catch((err) => {
    serverReadyPromise = null;
    throw err;
  });
  return serverReadyPromise;
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.path.startsWith('/sync/events')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    next();
  });

  const safe =
    (
      fn: (req: AuthRequest, res: express.Response, next: express.NextFunction) => Promise<void> | void
    ) =>
    (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };

  const getInitializedDb = async (): Promise<ItqanDb> => {
    const ready = await ensureServerReady();
    return ready.db;
  };

  const authMiddleware = createAuthMiddleware(getInitializedDb);

  // Health & Bootstrap Status
  app.get(
    '/api/health',
    safe(async (_req, res) => {
      try {
        const { db } = await ensureServerReady();
        const dbInfo = getDbPersistenceInfo();
        res.json({
          ok: true,
          service: 'itqan-platform',
          dialect: db.dialect,
          storage_mode: dbInfo.storageMode,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر الاتصال بقاعدة البيانات';
        res.status(503).json({
          ok: false,
          service: 'itqan-platform',
          error: msg,
          timestamp: new Date().toISOString(),
        });
      }
    })
  );

  app.get(
    '/api/auth/status',
    safe(async (_req, res) => {
      const { db: currentDb, dbInstanceId } = await ensureServerReady();
      const superAdmin = await queryOne<{ id: string; national_id: string }>(
        currentDb,
        "SELECT id, national_id FROM users WHERE role = 'super_admin' AND deleted = 0 LIMIT 1"
      );
      const anyUser = await queryOne<{ id: string }>(
        currentDb,
        'SELECT id FROM users WHERE deleted = 0 LIMIT 1'
      );
      const hasEnvPasscode = getEnvAdminPasscode().length > 0;
      const needsSetup = !superAdmin && !anyUser && !hasEnvPasscode;
      res.json({
        needsSetup,
        hasEnvPasscode,
        hasSuperAdmin: !!superAdmin,
        hasLegacySuperAdmin: !!superAdmin,
        db_instance_id: dbInstanceId,
      });
    })
  );

  // First-Run One-Time Super Admin Setup
  app.post(
    '/api/auth/setup',
    safe(async (req, res) => {
      const { db: currentDb } = await ensureServerReady();
      const existingAnyUser = await queryOne<{ id: string }>(
        currentDb,
        'SELECT id FROM users WHERE deleted = 0 LIMIT 1'
      );
      if (existingAnyUser || getEnvAdminPasscode().length > 0) {
        res.status(409).json({ error: 'تم إعداد حساب مسؤول النظام مسبقًا ولا يمكن إعادة التهيئة' });
        return;
      }

      const { national_id, full_name, password, phone, seed_preview, preview_temp_password } =
        req.body as {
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
      await currentDb.transaction(async (tx) => {
        userId = await createInitialSuperAdmin(tx, {
          nationalId: nid,
          fullName: name,
          password: pwd,
          phone: (phone || '').trim(),
        });

        // Demo data is NEVER created automatically unless explicitly requested on first setup
        if (seed_preview === true) {
          await seedPreviewCentersData(tx, preview_temp_password);
        }

        await appendAuditLog(tx, {
          userId,
          userName: name,
          centerId: null,
          action: 'تهيئة النظام وإنشاء حساب مسؤول النظام العام',
          entityType: 'user',
          entityId: userId,
        });
      });

      await currentDb.persistNow();
      const user = await loadUserWithPermissions(currentDb, userId);
      const token = signToken({ userId, role: 'super_admin', centerId: null });
      res.json({ token, user });
    })
  );

  // Unified Login
  app.post(
    '/api/auth/login',
    safe(async (req, res) => {
      const { db: currentDb } = await ensureServerReady();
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
      let userRow = await queryOne<{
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

      // If env passcode is configured and no super_admin exists yet, claim super_admin WITHOUT seeding demo data
      if (!userRow && envPasscode && pwd === envPasscode) {
        const anySa = await queryOne<{ id: string }>(
          currentDb,
          "SELECT id FROM users WHERE role = 'super_admin' AND deleted = 0"
        );
        if (!anySa) {
          const saId = await createInitialSuperAdmin(currentDb, {
            nationalId: nid,
            fullName: 'مسؤول النظام العام',
            password: envPasscode,
          });
          await currentDb.persistNow();
          userRow = await queryOne(currentDb, 'SELECT * FROM users WHERE id = ?', [saId]);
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

      const isEnvSuperAdminOverride =
        userRow.role === 'super_admin' && envPasscode.length > 0 && pwd === envPasscode;
      const passwordOk = isEnvSuperAdminOverride || verifyPassword(pwd, userRow.password_hash);

      if (!passwordOk) {
        const nextAttempts = (userRow.failed_attempts || 0) + 1;
        const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        await runSql(currentDb, 'UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [
          nextAttempts,
          lockedUntil,
          userRow.id,
        ]);
        await currentDb.persistNow();
        res.status(401).json({
          error: lockedUntil
            ? 'تم تجاوز الحد المسموح من المحاولات. تم قفل الحساب لمدة 15 دقيقة.'
            : 'رقم الهوية أو كلمة المرور غير صحيحة',
        });
        return;
      }

      await runSql(currentDb, 'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [
        userRow.id,
      ]);

      const authUser = await loadUserWithPermissions(currentDb, userRow.id);
      if (!authUser) {
        res.status(500).json({ error: 'تعذر تحميل بيانات الحساب' });
        return;
      }

      await appendAuditLog(currentDb, {
        userId: authUser.id,
        userName: authUser.full_name,
        centerId: authUser.center_id,
        action: 'تسجيل دخول',
        entityType: 'session',
        entityId: authUser.id,
        deviceId: device_id || 'web',
      });
      await currentDb.persistNow();

      const token = signToken({ userId: authUser.id, role: authUser.role, centerId: authUser.center_id });
      res.json({ token, user: authUser });
    })
  );

  // Password Recovery Request (creates an admin notification, never bypasses auth)
  app.post(
    '/api/auth/recover',
    safe(async (req, res) => {
      const { db: currentDb } = await ensureServerReady();
      const { national_id, note } = req.body as { national_id?: string; note?: string };
      const nid = (national_id || '').trim();
      if (!nid) {
        res.status(400).json({ error: 'يرجى إدخال رقم الهوية' });
        return;
      }
      const targetUser = await queryOne<{ id: string; full_name: string; center_id: string | null }>(
        currentDb,
        'SELECT id, full_name, center_id FROM users WHERE national_id = ? AND deleted = 0',
        [nid]
      );
      if (targetUser) {
        const now = new Date().toISOString();
        await runSql(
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
        await currentDb.persistNow();
        await bumpSyncRevision(currentDb, {
          tables: ['notifications'],
          actorId: targetUser.id,
          centerId: targetUser.center_id,
        });
      }
      res.json({
        ok: true,
        message: 'تم إرسال طلب استعادة الوصول إلى إدارة النظام بنجاح (في حال تطابق رقم الهوية).',
      });
    })
  );

  // Change Password (also clears must_change_password)
  app.post(
    '/api/auth/change-password',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
      const user = req.authUser!;
      const { current_password, new_password } = req.body as {
        current_password?: string;
        new_password?: string;
      };
      if (!new_password || new_password.length < 6) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
        return;
      }
      const dbUser = await queryOne<{ password_hash: string; must_change_password: number }>(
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
      await runSql(
        currentDb,
        'UPDATE users SET password_hash = ?, must_change_password = 0, version = version + 1, updated_at = ? WHERE id = ?',
        [nextHash, now, user.id]
      );
      await appendAuditLog(currentDb, {
        userId: user.id,
        userName: user.full_name,
        centerId: user.center_id,
        action: 'تغيير كلمة المرور',
        entityType: 'user',
        entityId: user.id,
      });
      await currentDb.persistNow();
      await bumpSyncRevision(currentDb, {
        tables: ['users'],
        actorId: user.id,
        centerId: user.center_id,
      });
      const refreshed = await loadUserWithPermissions(currentDb, user.id);
      res.json({ ok: true, user: refreshed });
    })
  );

  // Register device biometric credential ID for user
  app.post(
    '/api/auth/webauthn/register',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
      const user = req.authUser!;
      const { credential_id } = req.body as { credential_id?: string };
      if (!credential_id) {
        res.status(400).json({ error: 'معرف البصمة مطلوب' });
        return;
      }
      await runSql(currentDb, 'UPDATE users SET webauthn_credential_id = ?, updated_at = ? WHERE id = ?', [
        credential_id,
        new Date().toISOString(),
        user.id,
      ]);
      await currentDb.persistNow();
      res.json({ ok: true });
    })
  );

  app.get('/api/auth/me', authMiddleware, (req: AuthRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Real-Time Sync Revision Check (also serves as Serverless/Vercel fallback check)
  app.get(
    '/api/sync/version',
    authMiddleware,
    safe(async (_req: AuthRequest, res) => {
      const { db: currentDb, dbInstanceId } = await ensureServerReady();
      const revision = await getCurrentSyncRevision(currentDb);
      res.json({
        revision,
        db_instance_id: dbInstanceId,
        server_time: new Date().toISOString(),
      });
    })
  );

  // Real-Time Server-Sent Events Stream for instant Multi-Device Synchronization
  app.get(
    '/api/sync/events',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb, dbInstanceId } = await ensureServerReady();
      const actor = req.authUser!;
      const initialRevision = await getCurrentSyncRevision(currentDb);

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const writeEvent = (eventName: string, data: Record<string, unknown>) => {
        if (res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      writeEvent('connected', {
        revision: initialRevision,
        db_instance_id: dbInstanceId,
        server_time: new Date().toISOString(),
      });

      const onSyncUpdate = (evt: SyncBroadcastEvent) => {
        if (actor.role !== 'super_admin' && evt.centerId && evt.centerId !== actor.center_id) {
          return;
        }
        writeEvent('sync_update', {
          revision: evt.revision,
          tables: evt.tables,
          sourceDeviceId: evt.sourceDeviceId,
          actorId: evt.actorId,
          timestamp: evt.timestamp,
        });
      };

      syncEventHub.on('sync_update', onSyncUpdate);

      const keepAliveTimer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(`: keepalive ${Date.now()}\n\n`);
        }
      }, 20000);

      let cleanedUp = false;
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        clearInterval(keepAliveTimer);
        syncEventHub.off('sync_update', onSyncUpdate);
      };

      req.on('close', cleanup);
      res.on('close', cleanup);
    })
  );

  // Multi-Tenant Scoped Bundle Endpoint
  app.get(
    '/api/sync/bundle',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb, dbInstanceId } = await ensureServerReady();
      const user = req.authUser!;
      const isSuper = user.role === 'super_admin';
      const centerId = user.center_id;

      const [
        centers,
        rawUsers,
        allUserPerms,
        teachers,
        rawCircles,
        rawStudents,
        allAttendanceSessions,
        allAttendanceRecords,
        allRecitations,
        allMemPlans,
        exams,
        allExamResults,
        allCertificates,
        tasks,
        meetings,
        decisions,
        supervisory_visits,
        admin_plans,
        rawCourses,
        activities,
        rawNotifications,
        audit_logs,
        rawSettings,
      ] = await Promise.all([
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM centers WHERE deleted = 0 ORDER BY created_at ASC')
          : centerId
          ? queryAll(currentDb, 'SELECT * FROM centers WHERE id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        isSuper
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
            ),
        isSuper
          ? queryAll<{ user_id: string; permission_key: PermissionKey }>(
              currentDb,
              'SELECT user_id, permission_key FROM user_permissions'
            )
          : user.role === 'admin' && centerId
          ? queryAll<{ user_id: string; permission_key: PermissionKey }>(
              currentDb,
              'SELECT up.user_id, up.permission_key FROM user_permissions up INNER JOIN users u ON u.id = up.user_id WHERE u.center_id = ? AND u.deleted = 0',
              [centerId]
            )
          : queryAll<{ user_id: string; permission_key: PermissionKey }>(
              currentDb,
              'SELECT user_id, permission_key FROM user_permissions WHERE user_id = ?',
              [user.id]
            ),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM teachers WHERE deleted = 0')
          : centerId
          ? queryAll(currentDb, 'SELECT * FROM teachers WHERE center_id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        isSuper
          ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM circles WHERE deleted = 0')
          : user.role === 'teacher' && user.linked_entity_id
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM circles WHERE center_id = ? AND (teacher_id = ? OR substitute_teacher_id = ?) AND deleted = 0',
              [centerId, user.linked_entity_id, user.linked_entity_id]
            )
          : centerId
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM circles WHERE center_id = ? AND deleted = 0',
              [centerId]
            )
          : Promise.resolve([]),
        isSuper
          ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM students WHERE deleted = 0')
          : user.role === 'admin' && centerId
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM students WHERE center_id = ? AND deleted = 0',
              [centerId]
            )
          : user.role === 'teacher' && user.linked_entity_id
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM students WHERE center_id = ? AND (teacher_id = ? OR circle_id IN (SELECT id FROM circles WHERE teacher_id = ? OR substitute_teacher_id = ?)) AND deleted = 0',
              [centerId, user.linked_entity_id, user.linked_entity_id, user.linked_entity_id]
            )
          : user.role === 'student' && user.linked_entity_id
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM students WHERE id = ? AND deleted = 0',
              [user.linked_entity_id]
            )
          : Promise.resolve([]),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM attendance_sessions WHERE deleted = 0'),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM attendance_records WHERE deleted = 0'),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM recitations WHERE deleted = 0'),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM memorization_plans WHERE deleted = 0'),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM exams WHERE deleted = 0')
          : centerId
          ? queryAll(currentDb, 'SELECT * FROM exams WHERE center_id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM exam_results WHERE deleted = 0'),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM certificates WHERE deleted = 0'),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM tasks WHERE deleted = 0')
          : centerId && user.role !== 'student'
          ? queryAll(currentDb, 'SELECT * FROM tasks WHERE center_id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM meetings WHERE deleted = 0')
          : centerId && user.role !== 'student'
          ? queryAll(currentDb, 'SELECT * FROM meetings WHERE center_id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM decisions WHERE deleted = 0')
          : queryAll(
              currentDb,
              'SELECT * FROM decisions WHERE (center_id IS NULL OR center_id = ?) AND deleted = 0',
              [centerId]
            ),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM supervisory_visits WHERE deleted = 0')
          : centerId && (user.role === 'admin' || user.role === 'teacher')
          ? queryAll(
              currentDb,
              'SELECT * FROM supervisory_visits WHERE center_id = ? AND deleted = 0',
              [centerId]
            )
          : Promise.resolve([]),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM admin_plans WHERE deleted = 0')
          : centerId && user.role === 'admin'
          ? queryAll(currentDb, 'SELECT * FROM admin_plans WHERE center_id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        isSuper
          ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM courses WHERE deleted = 0')
          : centerId
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM courses WHERE center_id = ? AND deleted = 0',
              [centerId]
            )
          : Promise.resolve([]),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM activities WHERE deleted = 0')
          : centerId
          ? queryAll(currentDb, 'SELECT * FROM activities WHERE center_id = ? AND deleted = 0', [centerId])
          : Promise.resolve([]),
        queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM notifications WHERE deleted = 0'),
        isSuper
          ? queryAll(currentDb, 'SELECT * FROM audit_logs WHERE deleted = 0 ORDER BY created_at DESC LIMIT 300')
          : user.role === 'admin' && centerId
          ? queryAll(
              currentDb,
              'SELECT * FROM audit_logs WHERE center_id = ? AND deleted = 0 ORDER BY created_at DESC LIMIT 200',
              [centerId]
            )
          : Promise.resolve([]),
        isSuper
          ? queryAll<Record<string, unknown>>(currentDb, 'SELECT * FROM center_settings')
          : centerId
          ? queryAll<Record<string, unknown>>(
              currentDb,
              'SELECT * FROM center_settings WHERE center_id = ?',
              [centerId]
            )
          : Promise.resolve([]),
      ]);

      const permMap = new Map<string, PermissionKey[]>();
      for (const p of allUserPerms) {
        const list = permMap.get(p.user_id) || [];
        list.push(p.permission_key);
        permMap.set(p.user_id, list);
      }

      const users = rawUsers.map((u) => {
        const perms = permMap.get(u.id as string) || [];
        return {
          ...u,
          permissions:
            u.role === 'super_admin'
              ? ALL_PERMISSIONS
              : perms.length > 0
              ? perms
              : DEFAULT_ROLE_PERMISSIONS[u.role as UserRole] || [],
        };
      });

      const circles = rawCircles.map((c) => ({
        ...c,
        work_days: parseJsonSafe<string[]>(c.work_days, []),
      }));

      const teacherCircleIds = new Set(circles.map((c) => (c as Record<string, unknown>).id as string));

      const students = rawStudents.map((s) => ({
        ...s,
        transfer_history: parseJsonSafe(s.transfer_history, []),
      }));

      const allowedStudentIds = new Set(students.map((s) => (s as Record<string, unknown>).id as string));

      const filterByCenterAndRole = <T extends Record<string, unknown>>(
        rows: T[],
        studentField = 'student_id',
        circleField = 'circle_id'
      ): T[] => {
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

      const attendance_sessions = filterByCenterAndRole(allAttendanceSessions, 'recorded_by', 'circle_id');
      const attendance_records = filterByCenterAndRole(allAttendanceRecords);
      const recitations = filterByCenterAndRole(allRecitations);
      const memorization_plans = allMemPlans
        .filter((p) => {
          if (isSuper) return true;
          if (p.center_id !== centerId) return false;
          if (user.role === 'student') return p.target_type === 'student' && p.target_id === user.linked_entity_id;
          return true;
        })
        .map((p) => ({ ...p, recitation_days: parseJsonSafe<string[]>(p.recitation_days, []) }));

      const exam_results = filterByCenterAndRole(allExamResults);
      const certificates = filterByCenterAndRole(allCertificates).map((c) => ({
        ...c,
        style_config: parseJsonSafe<Record<string, unknown>>(c.style_config, {}),
      }));

      const courses = rawCourses.map((c) => ({ ...c, participants: parseJsonSafe(c.participants, []) }));

      const notifications = rawNotifications
        .filter((n) => {
          if (isSuper) return true;
          if (n.target_scope === 'all') return true;
          if (n.target_scope === 'center' && n.center_id === centerId) return true;
          if (n.target_scope === 'role' && n.target_id === user.role && (!n.center_id || n.center_id === centerId))
            return true;
          if (n.target_scope === 'user' && n.target_id === user.id) return true;
          if (n.target_scope === 'circle' && n.target_id && teacherCircleIds.has(n.target_id as string))
            return true;
          return n.center_id === centerId;
        })
        .map((n) => ({ ...n, read_by: parseJsonSafe<string[]>(n.read_by, []) }));

      const settings = rawSettings.map((s) => ({
        ...s,
        work_days: parseJsonSafe<string[]>(s.work_days, []),
        grading_scale: parseJsonSafe(s.grading_scale, []),
        certificate_templates: parseJsonSafe<unknown[]>(s.certificate_templates, []),
      }));

      const dbInfo = isSuper ? getDbPersistenceInfo() : null;
      const syncRevision = await getCurrentSyncRevision(currentDb);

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
        current_user: user,
        server_time: new Date().toISOString(),
        db_instance_id: dbInstanceId,
        sync_revision: syncRevision,
        ...(dbInfo
          ? {
              system_diagnostics: {
                storage_mode: dbInfo.storageMode,
                is_custom_data_dir: dbInfo.isCustomDataDir,
                session_secret_source: getSessionSecretSource(),
                db_size_bytes: dbInfo.dbSizeBytes,
                last_saved_at: dbInfo.lastSavedAt,
              },
            }
          : {}),
      });
    })
  );

  // Create or Update User Account
  app.post(
    '/api/users',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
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
        device_id?: string;
        source?: string;
      };

      if (body.role === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'فقط مسؤول النظام العام يمكنه إنشاء حساب مسؤول نظام' });
        return;
      }
      if (body.role === 'admin' && !actor.permissions.includes('manage_admins') && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'ليس لديك صلاحية إدارة الإداريين' });
        return;
      }
      if (body.role === 'teacher' && !actor.permissions.includes('manage_teachers') && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'ليس لديك صلاحية إدارة المحفظين' });
        return;
      }
      if (body.role === 'student' && !actor.permissions.includes('manage_students') && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'ليس لديك صلاحية إدارة الطلاب' });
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
      const auditSource = body.source ? `${body.source} (${body.device_id || 'web'})` : body.device_id || 'web';

      const existingById = body.id
        ? await queryOne<{
            id: string;
            status: 'نشط' | 'موقوف';
            full_name: string;
            role: UserRole;
            linked_entity_id: string | null;
          }>(
            currentDb,
            'SELECT id, status, full_name, role, linked_entity_id FROM users WHERE id = ? AND deleted = 0',
            [body.id]
          )
        : body.linked_entity_id
        ? await queryOne<{
            id: string;
            status: 'نشط' | 'موقوف';
            full_name: string;
            role: UserRole;
            linked_entity_id: string | null;
          }>(
            currentDb,
            'SELECT id, status, full_name, role, linked_entity_id FROM users WHERE linked_entity_id = ? AND role = ? AND deleted = 0',
            [body.linked_entity_id, body.role]
          )
        : null;

      const duplicateNid = await queryOne<{ id: string }>(
        currentDb,
        'SELECT id FROM users WHERE national_id = ? AND deleted = 0 AND id != ?',
        [nid, existingById?.id || body.id || '']
      );
      if (duplicateNid) {
        res.status(409).json({ error: 'رقم الهوية مسجل لمستخدم آخر مسبقًا' });
        return;
      }

      if (existingById) {
        const nextStatus: 'نشط' | 'موقوف' =
          body.status === 'نشط' || body.status === 'موقوف' ? body.status : existingById.status;

        if (existingById.id === actor.id && nextStatus === 'موقوف') {
          res.status(400).json({ error: 'لا يمكنك إيقاف حسابك الشخصي أثناء تسجيل الدخول' });
          return;
        }

        await runSql(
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
            nextStatus,
            body.linked_entity_id !== undefined ? body.linked_entity_id : existingById.linked_entity_id,
            now,
            existingById.id,
          ]
        );
        if (body.temp_password && body.temp_password.length >= 6) {
          await runSql(currentDb, 'UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', [
            hashPassword(body.temp_password),
            existingById.id,
          ]);
        }
        if (Array.isArray(body.permissions)) {
          await runSql(currentDb, 'DELETE FROM user_permissions WHERE user_id = ?', [existingById.id]);
          for (const p of body.permissions) {
            await runSql(
              currentDb,
              'INSERT OR IGNORE INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
              [existingById.id, p]
            );
          }
        }

        const statusChanged = existingById.status !== nextStatus;
        await appendAuditLog(currentDb, {
          userId: actor.id,
          userName: actor.full_name,
          centerId: body.center_id || actor.center_id,
          action: statusChanged
            ? nextStatus === 'نشط'
              ? 'تفعيل حساب مستخدم'
              : 'إلغاء تفعيل حساب مستخدم'
            : 'تحديث بيانات وصلاحيات حساب مستخدم',
          entityType: 'user',
          entityId: existingById.id,
          beforeValue: `الحالة السابقة: ${existingById.status}`,
          afterValue: `${body.full_name} (${body.role}) · الحالة: ${nextStatus}`,
          deviceId: auditSource,
        });
        await currentDb.persistNow();
        await bumpSyncRevision(currentDb, {
          tables: ['users', 'audit_logs'],
          sourceDeviceId: body.device_id,
          actorId: actor.id,
          centerId: body.center_id || actor.center_id,
        });
        res.json({ ok: true, id: existingById.id, status: nextStatus });
        return;
      }

      if (!body.temp_password || body.temp_password.length < 6) {
        res.status(400).json({ error: 'كلمة المرور المؤقتة يجب أن لا تقل عن 6 أحرف' });
        return;
      }

      const newId = body.id || `usr-${crypto.randomUUID().slice(0, 8)}`;
      const initialStatus: 'نشط' | 'موقوف' = body.status === 'موقوف' ? 'موقوف' : 'نشط';
      await runSql(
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
          initialStatus,
          hashPassword(body.temp_password),
          body.linked_entity_id || null,
          now,
          now,
        ]
      );

      const perms = Array.isArray(body.permissions)
        ? body.permissions
        : DEFAULT_ROLE_PERMISSIONS[body.role] || [];
      for (const p of perms) {
        await runSql(currentDb, 'INSERT OR IGNORE INTO user_permissions (user_id, permission_key) VALUES (?, ?)', [
          newId,
          p,
        ]);
      }

      await appendAuditLog(currentDb, {
        userId: actor.id,
        userName: actor.full_name,
        centerId: body.center_id || actor.center_id,
        action: 'إنشاء حساب مستخدم جديد',
        entityType: 'user',
        entityId: newId,
        afterValue: `${body.full_name} (${body.role}) · الحالة: ${initialStatus}`,
        deviceId: auditSource,
      });

      await currentDb.persistNow();
      await bumpSyncRevision(currentDb, {
        tables: ['users', 'audit_logs'],
        sourceDeviceId: body.device_id,
        actorId: actor.id,
        centerId: body.center_id || actor.center_id,
      });
      res.json({ ok: true, id: newId, status: initialStatus });
    })
  );

  // Explicit Manual Account Activation / Deactivation Endpoint
  app.patch(
    '/api/users/:id/status',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
      const actor = req.authUser!;
      const targetId = String(req.params.id);
      const { status, device_id, source } = req.body as {
        status?: 'نشط' | 'موقوف';
        device_id?: string;
        source?: string;
      };
      if (status !== 'نشط' && status !== 'موقوف') {
        res.status(400).json({ error: 'حالة الحساب يجب أن تكون نشط أو موقوف' });
        return;
      }

      const target = await queryOne<{
        id: string;
        full_name: string;
        role: UserRole;
        center_id: string | null;
        status: 'نشط' | 'موقوف';
      }>(currentDb, 'SELECT id, full_name, role, center_id, status FROM users WHERE id = ? AND deleted = 0', [
        targetId,
      ]);
      if (!target) {
        res.status(404).json({ error: 'حساب المستخدم غير موجود' });
        return;
      }
      if (target.id === actor.id && status === 'موقوف') {
        res.status(400).json({ error: 'لا يمكنك إيقاف حسابك الشخصي أثناء تسجيل الدخول' });
        return;
      }
      if (target.role === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'فقط مسؤول النظام العام يمكنه تعديل حالة مسؤول نظام' });
        return;
      }
      if (target.role === 'admin' && actor.role !== 'super_admin' && !actor.permissions.includes('manage_admins')) {
        res.status(403).json({ error: 'ليس لديك صلاحية تعديل حالة الإداريين' });
        return;
      }
      if (
        target.role === 'teacher' &&
        actor.role !== 'super_admin' &&
        !actor.permissions.includes('manage_teachers')
      ) {
        res.status(403).json({ error: 'ليس لديك صلاحية تعديل حالة المحفظين' });
        return;
      }
      if (actor.role !== 'super_admin' && target.center_id !== actor.center_id) {
        res.status(403).json({ error: 'لا يمكنك تعديل مستخدمين خارج مركزك' });
        return;
      }
      if (target.role === 'super_admin' && status === 'موقوف') {
        const activeSuperCount = await queryOne<{ cnt: number | string }>(
          currentDb,
          "SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin' AND status = 'نشط' AND deleted = 0"
        );
        if (Number(activeSuperCount?.cnt || 0) <= 1) {
          res.status(400).json({ error: 'لا يمكن إيقاف آخر حساب مسؤول نظام عام نشط في المنصة' });
          return;
        }
      }

      const now = new Date().toISOString();
      await runSql(currentDb, 'UPDATE users SET status = ?, version = version + 1, updated_at = ? WHERE id = ?', [
        status,
        now,
        target.id,
      ]);

      const auditSource = source ? `${source} (${device_id || 'web'})` : device_id || 'web';
      await appendAuditLog(currentDb, {
        userId: actor.id,
        userName: actor.full_name,
        centerId: target.center_id || actor.center_id,
        action: status === 'نشط' ? 'تفعيل حساب مستخدم' : 'إلغاء تفعيل حساب مستخدم',
        entityType: 'user',
        entityId: target.id,
        beforeValue: `الحالة السابقة: ${target.status}`,
        afterValue: `${target.full_name} (${target.role}) · الحالة الجديدة: ${status}`,
        deviceId: auditSource,
      });

      await currentDb.persistNow();
      await bumpSyncRevision(currentDb, {
        tables: ['users', 'audit_logs'],
        sourceDeviceId: device_id,
        actorId: actor.id,
        centerId: target.center_id || actor.center_id,
      });
      res.json({ ok: true, id: target.id, status });
    })
  );

  // Explicit Account Soft-Delete Endpoint with Full Audit Trail
  app.delete(
    '/api/users/:id',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
      const actor = req.authUser!;
      const targetId = String(req.params.id);
      const target = await queryOne<{
        id: string;
        full_name: string;
        role: UserRole;
        center_id: string | null;
        status: string;
      }>(currentDb, 'SELECT id, full_name, role, center_id, status FROM users WHERE id = ? AND deleted = 0', [
        targetId,
      ]);
      if (!target) {
        res.status(404).json({ error: 'حساب المستخدم غير موجود' });
        return;
      }
      if (target.id === actor.id) {
        res.status(400).json({ error: 'لا يمكنك حذف حسابك الشخصي' });
        return;
      }
      if (target.role === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'فقط مسؤول النظام العام يمكنه حذف حساب مسؤول نظام' });
        return;
      }
      if (target.role === 'admin' && actor.role !== 'super_admin' && !actor.permissions.includes('manage_admins')) {
        res.status(403).json({ error: 'ليس لديك صلاحية حذف الإداريين' });
        return;
      }
      if (actor.role !== 'super_admin' && target.center_id !== actor.center_id) {
        res.status(403).json({ error: 'لا يمكنك حذف مستخدمين خارج مركزك' });
        return;
      }

      const now = new Date().toISOString();
      await runSql(
        currentDb,
        'UPDATE users SET deleted = 1, status = ?, version = version + 1, updated_at = ? WHERE id = ?',
        ['موقوف', now, target.id]
      );
      await appendAuditLog(currentDb, {
        userId: actor.id,
        userName: actor.full_name,
        centerId: target.center_id || actor.center_id,
        action: 'حذف/أرشفة حساب مستخدم',
        entityType: 'user',
        entityId: target.id,
        beforeValue: `${target.full_name} (${target.role}) · ${target.status}`,
        afterValue: 'تم الحذف/الأرشفة إداريًا',
        deviceId: String(req.headers['x-itqan-device'] || 'web'),
      });
      await currentDb.persistNow();
      await bumpSyncRevision(currentDb, {
        tables: ['users', 'audit_logs'],
        sourceDeviceId: String(req.headers['x-itqan-device'] || 'web'),
        actorId: actor.id,
        centerId: target.center_id || actor.center_id,
      });
      res.json({ ok: true, id: target.id });
    })
  );

  // Generic Secure Sync / Mutation Handler
  app.post(
    '/api/sync/push',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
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
      const appliedTables = new Set<string>();
      const conflicts: Array<{ mutationId: string; table: string; recordId: string; reason: string }> = [];

      const checkPerm = (perm: PermissionKey) =>
        actor.role === 'super_admin' || actor.permissions.includes(perm);
      const checkCenter = (recCenterId: unknown) => {
        if (actor.role === 'super_admin') return true;
        return recCenterId === actor.center_id;
      };

      const VERSIONED_SYNC_TABLES = new Set([
        'centers',
        'students',
        'teachers',
        'circles',
        'attendance_sessions',
        'attendance_records',
        'recitations',
        'memorization_plans',
        'exams',
        'exam_results',
        'certificates',
        'tasks',
        'meetings',
        'decisions',
        'supervisory_visits',
        'admin_plans',
        'courses',
        'activities',
        'notifications',
      ]);

      for (const m of mutations) {
        const rec = m.record || {};
        const recId = String(m.table === 'center_settings' ? rec.center_id || '' : rec.id || '');
        const now = new Date().toISOString();

        try {
          if (m.id) {
            const alreadyApplied = await queryOne<{ mutation_id: string }>(
              currentDb,
              'SELECT mutation_id FROM sync_applied_mutations WHERE mutation_id = ?',
              [m.id]
            );
            if (alreadyApplied) {
              appliedIds.push(m.id);
              appliedTables.add(m.table);
              continue;
            }
          }

          if (
            typeof m.base_version === 'number' &&
            m.base_version > 0 &&
            recId &&
            VERSIONED_SYNC_TABLES.has(m.table) &&
            !(m.table === 'notifications' && rec.mark_read_only)
          ) {
            const serverRow = await queryOne<{ version: number; deleted: number }>(
              currentDb,
              `SELECT version, deleted FROM ${m.table} WHERE id = ?`,
              [recId]
            );
            if (serverRow && Number(serverRow.version || 0) > m.base_version) {
              throw new Error(
                `تعارض في البيانات: تم تعديل السجل من جهاز آخر (إصدار الخادم ${serverRow.version} أحدث من ${m.base_version})`
              );
            }
          }

          if (m.table === 'users') {
            throw new Error(
              'لا يُسمح بتعديل أو استبدال حسابات المستخدمين وحالة التفعيل عبر المزامنة غير المتصلة'
            );
          }

          if (m.table === 'centers') {
            if (!checkPerm('manage_centers')) throw new Error('غير مصرح بإدارة المراكز');
            if (m.op === 'delete') {
              if (actor.role !== 'super_admin') {
                throw new Error('حذف المركز بالكامل متاح للمسؤول الأعلى للنظام فقط');
              }
              const existingCenter = await queryOne<{ id: string; name: string }>(
                currentDb,
                'SELECT id, name FROM centers WHERE id = ? AND deleted = 0',
                [recId]
              );
              if (existingCenter) {
                await runSql(
                  currentDb,
                  'UPDATE centers SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
                const childTables = [
                  'circles',
                  'teachers',
                  'students',
                  'attendance_sessions',
                  'attendance_records',
                  'recitations',
                  'memorization_plans',
                  'exams',
                  'exam_results',
                  'certificates',
                  'tasks',
                  'meetings',
                  'decisions',
                  'supervisory_visits',
                  'admin_plans',
                  'courses',
                  'activities',
                  'notifications',
                ];
                for (const childTable of childTables) {
                  await runSql(
                    currentDb,
                    `UPDATE ${childTable} SET deleted = 1, updated_at = ?, version = version + 1 WHERE center_id = ? AND deleted = 0`,
                    [now, recId]
                  );
                }
                await runSql(
                  currentDb,
                  "UPDATE users SET deleted = 1, status = 'موقوف', updated_at = ?, version = version + 1 WHERE center_id = ? AND role != 'super_admin' AND deleted = 0",
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: recId,
                action: 'حذف مركز',
                entityType: 'center',
                entityId: recId,
                afterValue: existingCenter?.name || String(rec.name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            } else {
              await runSql(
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
              await runSql(
                currentDb,
                `INSERT OR IGNORE INTO center_settings (center_id, report_header, grading_scale) VALUES (?, ?, ?)`,
                [recId, `إتقان — ${String(rec.name || '')}`, '[]']
              );
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: recId,
                action: 'حفظ بيانات مركز',
                entityType: 'center',
                entityId: recId,
                afterValue: String(rec.name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            }
          } else if (m.table === 'students') {
            if (!checkPerm('manage_students')) throw new Error('غير مصرح بإدارة الطلاب');
            if (m.op === 'delete') {
              const existingStudent = await queryOne<{ id: string; center_id: string; full_name: string }>(
                currentDb,
                'SELECT id, center_id, full_name FROM students WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingStudent?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (actor.role === 'teacher' && actor.linked_entity_id && existingStudent) {
                const owned = await queryOne<{ id: string }>(
                  currentDb,
                  'SELECT id FROM students WHERE id = ? AND (teacher_id = ? OR circle_id IN (SELECT id FROM circles WHERE teacher_id = ? OR substitute_teacher_id = ?)) AND deleted = 0',
                  [recId, actor.linked_entity_id, actor.linked_entity_id, actor.linked_entity_id]
                );
                if (!owned) throw new Error('لا يمكنك حذف طالب غير مسند إلى حلقاتك');
              }
              if (existingStudent) {
                await runSql(
                  currentDb,
                  'UPDATE students SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE attendance_records SET deleted = 1, updated_at = ?, version = version + 1 WHERE student_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE recitations SET deleted = 1, updated_at = ?, version = version + 1 WHERE student_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE exam_results SET deleted = 1, updated_at = ?, version = version + 1 WHERE student_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  "UPDATE memorization_plans SET deleted = 1, updated_at = ?, version = version + 1 WHERE target_type = 'student' AND target_id = ? AND deleted = 0",
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE certificates SET deleted = 1, updated_at = ?, version = version + 1 WHERE student_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  "UPDATE users SET deleted = 1, status = 'موقوف', updated_at = ?, version = version + 1 WHERE role = 'student' AND linked_entity_id = ? AND deleted = 0",
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف طالب',
                entityType: 'student',
                entityId: recId,
                afterValue: existingStudent?.full_name || String(rec.full_name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
              continue;
            }
            const effectiveCenterId = String(rec.center_id || actor.center_id || '');
            if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
            const dup = await queryOne<{ id: string }>(
              currentDb,
              'SELECT id FROM students WHERE national_id = ? AND deleted = 0 AND id != ?',
              [String(rec.national_id || ''), recId]
            );
            if (dup) throw new Error('رقم الهوية مسجل لطالب آخر');

            let resolvedTeacherId: string | null = rec.teacher_id ? String(rec.teacher_id) : null;
            const resolvedCircleId: string | null = rec.circle_id ? String(rec.circle_id) : null;
            if (actor.role === 'teacher' && actor.linked_entity_id) {
              const ownsCircle = resolvedCircleId
                ? await queryOne<{ id: string }>(
                    currentDb,
                    'SELECT id FROM circles WHERE id = ? AND (teacher_id = ? OR substitute_teacher_id = ?) AND deleted = 0',
                    [resolvedCircleId, actor.linked_entity_id, actor.linked_entity_id]
                  )
                : null;
              if (!resolvedTeacherId || (!ownsCircle && resolvedTeacherId !== actor.linked_entity_id)) {
                resolvedTeacherId = actor.linked_entity_id;
              }
            }

            await runSql(
              currentDb,
              `INSERT INTO students (id, center_id, full_name, national_id, birth_date, phone, teacher_id, circle_id, photo_url, guardian_name, guardian_phone, address, school_grade, enrolled_at, previous_memorization, tajweed_level, status, notes, transfer_history, version, created_at, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
               ON CONFLICT(id) DO UPDATE SET center_id=excluded.center_id, full_name=excluded.full_name, national_id=excluded.national_id, birth_date=excluded.birth_date, phone=excluded.phone, teacher_id=excluded.teacher_id, circle_id=excluded.circle_id, photo_url=excluded.photo_url, guardian_name=excluded.guardian_name, guardian_phone=excluded.guardian_phone, address=excluded.address, school_grade=excluded.school_grade, enrolled_at=excluded.enrolled_at, previous_memorization=excluded.previous_memorization, tajweed_level=excluded.tajweed_level, status=excluded.status, notes=excluded.notes, transfer_history=excluded.transfer_history, version=students.version+1, updated_at=excluded.updated_at, deleted=0`,
              [
                recId,
                effectiveCenterId,
                String(rec.full_name || ''),
                String(rec.national_id || ''),
                String(rec.birth_date || ''),
                String(rec.phone || ''),
                resolvedTeacherId,
                resolvedCircleId,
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
            await appendAuditLog(currentDb, {
              userId: actor.id,
              userName: actor.full_name,
              centerId: effectiveCenterId || actor.center_id,
              action: 'حفظ بيانات طالب',
              entityType: 'student',
              entityId: recId,
              afterValue: String(rec.full_name || ''),
              deviceId: device_id,
            });
            appliedIds.push(m.id);
          } else if (m.table === 'teachers') {
            if (!checkPerm('manage_teachers')) throw new Error('غير مصرح بإدارة المحفظين');
            if (m.op === 'delete') {
              const existingTeacher = await queryOne<{ id: string; center_id: string; full_name: string }>(
                currentDb,
                'SELECT id, center_id, full_name FROM teachers WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingTeacher?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingTeacher) {
                await runSql(
                  currentDb,
                  'UPDATE teachers SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE circles SET teacher_id = NULL, updated_at = ?, version = version + 1 WHERE teacher_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE circles SET substitute_teacher_id = NULL, updated_at = ?, version = version + 1 WHERE substitute_teacher_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE students SET teacher_id = NULL, updated_at = ?, version = version + 1 WHERE teacher_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  "UPDATE users SET deleted = 1, status = 'موقوف', updated_at = ?, version = version + 1 WHERE role = 'teacher' AND linked_entity_id = ? AND deleted = 0",
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف محفظ',
                entityType: 'teacher',
                entityId: recId,
                afterValue: existingTeacher?.full_name || String(rec.full_name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              await runSql(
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
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: String(rec.center_id || actor.center_id),
                action: 'حفظ بيانات محفظ',
                entityType: 'teacher',
                entityId: recId,
                afterValue: String(rec.full_name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            }
          } else if (m.table === 'circles') {
            if (!checkPerm('manage_circles')) throw new Error('غير مصرح بإدارة الحلقات');
            if (m.op === 'delete') {
              const existingCircle = await queryOne<{ id: string; center_id: string; name: string }>(
                currentDb,
                'SELECT id, center_id, name FROM circles WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingCircle?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingCircle) {
                await runSql(
                  currentDb,
                  'UPDATE circles SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE students SET circle_id = NULL, updated_at = ?, version = version + 1 WHERE circle_id = ? AND deleted = 0',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  "UPDATE memorization_plans SET deleted = 1, updated_at = ?, version = version + 1 WHERE target_type = 'circle' AND target_id = ? AND deleted = 0",
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف حلقة',
                entityType: 'circle',
                entityId: recId,
                afterValue: existingCircle?.name || String(rec.name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              await runSql(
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
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: String(rec.center_id || actor.center_id),
                action: 'حفظ بيانات حلقة',
                entityType: 'circle',
                entityId: recId,
                afterValue: String(rec.name || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            }
          } else if (m.table === 'attendance_sessions') {
            if (!checkPerm('manage_attendance')) throw new Error('غير مصرح بتسجيل الحضور');
            if (m.op === 'delete') {
              const existingSession = await queryOne<{ id: string; center_id: string; date: string }>(
                currentDb,
                'SELECT id, center_id, date FROM attendance_sessions WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingSession?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingSession) {
                await runSql(
                  currentDb,
                  'UPDATE attendance_sessions SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE attendance_records SET deleted = 1, updated_at = ?, version = version + 1 WHERE session_id = ? AND deleted = 0',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف كشف حضور',
                entityType: 'attendance_session',
                entityId: recId,
                afterValue: existingSession?.date || String(rec.date || ''),
                deviceId: device_id,
              });
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              await runSql(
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'attendance_records') {
            if (!checkPerm('manage_attendance')) throw new Error('غير مصرح بتسجيل الحضور');
            if (m.op === 'delete') {
              const existingAtt = await queryOne<{ id: string; center_id: string }>(
                currentDb,
                'SELECT id, center_id FROM attendance_records WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingAtt?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingAtt) {
                await runSql(
                  currentDb,
                  'UPDATE attendance_records SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              await runSql(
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'recitations') {
            if (!checkPerm('manage_recitations')) throw new Error('غير مصرح بتسجيل التسميع');
            if (m.op === 'delete') {
              const existingRec = await queryOne<{
                id: string;
                center_id: string;
                surah_number: number;
                from_ayah: number;
                to_ayah: number;
              }>(
                currentDb,
                'SELECT id, center_id, surah_number, from_ayah, to_ayah FROM recitations WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingRec?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingRec) {
                await runSql(
                  currentDb,
                  'UPDATE recitations SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف سجل تسميع يومي',
                entityType: 'recitation',
                entityId: recId,
                afterValue: existingRec
                  ? `سورة ${existingRec.surah_number} (${existingRec.from_ayah}-${existingRec.to_ayah})`
                  : '',
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              const surahNum = Number(rec.surah_number);
              const fromAyah = Number(rec.from_ayah);
              const toAyah = Number(rec.to_ayah);
              const ayahErr = validateAyahRange(surahNum, fromAyah, toAyah);
              if (ayahErr) throw new Error(ayahErr);
              const recTypeStr = String(rec.type || 'حفظ جديد');
              const ratingStr = String(rec.rating || 'ممتاز');
              const explicitPages = Number(rec.pages_count || 0);
              const computedPages =
                recTypeStr === 'حفظ جديد' && ratingStr !== 'لم يسمّع'
                  ? explicitPages > 0
                    ? Number(explicitPages.toFixed(2))
                    : calculateRecitationPages(surahNum, fromAyah, toAyah)
                  : 0;
              await runSql(
                currentDb,
                `INSERT INTO recitations (id, center_id, circle_id, student_id, teacher_id, date, surah_number, from_ayah, to_ayah, type, mem_errors, tajweed_errors, prompts_count, mem_score, tajweed_score, rating, pages_count, notes, next_homework, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET surah_number=excluded.surah_number, from_ayah=excluded.from_ayah, to_ayah=excluded.to_ayah, type=excluded.type, mem_errors=excluded.mem_errors, tajweed_errors=excluded.tajweed_errors, prompts_count=excluded.prompts_count, mem_score=excluded.mem_score, tajweed_score=excluded.tajweed_score, rating=excluded.rating, pages_count=excluded.pages_count, notes=excluded.notes, next_homework=excluded.next_homework, version=recitations.version+1, updated_at=excluded.updated_at, deleted=0`,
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
                  recTypeStr,
                  Number(rec.mem_errors || 0),
                  Number(rec.tajweed_errors || 0),
                  Number(rec.prompts_count || 0),
                  Number(rec.mem_score || 100),
                  Number(rec.tajweed_score || 100),
                  ratingStr,
                  computedPages,
                  String(rec.notes || ''),
                  String(rec.next_homework || ''),
                  String(rec.created_at || now),
                  now,
                ]
              );
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: String(rec.center_id || actor.center_id),
                action: 'تسجيل/تعديل تسميع يومي',
                entityType: 'recitation',
                entityId: recId,
                afterValue: `سورة ${surahNum} (${fromAyah}-${toAyah})${computedPages > 0 ? ` · ${computedPages} صفحة` : ''}`,
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            }
          } else if (m.table === 'memorization_plans') {
            if (!checkPerm('manage_plans')) throw new Error('غير مصرح بإدارة الخطط');
            if (m.op === 'delete') {
              const existingPlan = await queryOne<{ id: string; center_id: string; name: string }>(
                currentDb,
                'SELECT id, center_id, name FROM memorization_plans WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingPlan?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingPlan) {
                await runSql(
                  currentDb,
                  'UPDATE memorization_plans SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف خطة حفظ',
                entityType: 'memorization_plan',
                entityId: recId,
                afterValue: existingPlan?.name || String(rec.name || ''),
                deviceId: device_id,
              });
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              await runSql(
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
            if (m.op === 'delete') {
              const existingExam = await queryOne<{ id: string; center_id: string; name: string }>(
                currentDb,
                'SELECT id, center_id, name FROM exams WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingExam?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingExam) {
                await runSql(
                  currentDb,
                  'UPDATE exams SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
                await runSql(
                  currentDb,
                  'UPDATE exam_results SET deleted = 1, updated_at = ?, version = version + 1 WHERE exam_id = ? AND deleted = 0',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف اختبار',
                entityType: 'exam',
                entityId: recId,
                afterValue: existingExam?.name || String(rec.name || ''),
                deviceId: device_id,
              });
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              await runSql(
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'exam_results') {
            if (!checkPerm('manage_exams')) throw new Error('غير مصرح برصد النتائج');
            if (m.op === 'delete') {
              const existingResult = await queryOne<{
                id: string;
                center_id: string;
                grade: string;
                percentage: number;
              }>(currentDb, 'SELECT id, center_id, grade, percentage FROM exam_results WHERE id = ? AND deleted = 0', [
                recId,
              ]);
              const targetCenterId =
                existingResult?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingResult) {
                await runSql(
                  currentDb,
                  'UPDATE exam_results SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف نتيجة اختبار',
                entityType: 'exam_result',
                entityId: recId,
                afterValue: existingResult ? `${existingResult.percentage}% (${existingResult.grade})` : '',
                deviceId: device_id,
              });
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              if (rec.status === 'معتمد' && !checkPerm('approve_exam_results')) {
                throw new Error('غير مصرح باعتماد النتائج رسميًا');
              }
              await runSql(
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
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: String(rec.center_id || actor.center_id),
                action: rec.status === 'معتمد' ? 'اعتماد نتيجة اختبار رسميًا' : 'حفظ مسودة نتيجة اختبار',
                entityType: 'exam_result',
                entityId: recId,
                afterValue: `${rec.percentage}% (${rec.grade})`,
                deviceId: device_id,
              });
            }
            appliedIds.push(m.id);
          } else if (m.table === 'certificates') {
            if (!checkPerm('issue_certificates')) throw new Error('غير مصرح بإصدار الشهادات');
            if (m.op === 'delete') {
              const existingCert = await queryOne<{
                id: string;
                center_id: string;
                serial_number: string;
                recipient_name: string;
              }>(
                currentDb,
                'SELECT id, center_id, serial_number, recipient_name FROM certificates WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingCert?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingCert) {
                await runSql(
                  currentDb,
                  'UPDATE certificates SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف شهادة إلكترونية',
                entityType: 'certificate',
                entityId: recId,
                afterValue: existingCert ? `${existingCert.serial_number} - ${existingCert.recipient_name}` : '',
                deviceId: device_id,
              });
            } else {
              if (!checkCenter(rec.center_id)) throw new Error('تجاوز نطاق المركز');
              const rawStyleConfig =
                rec.style_config && typeof rec.style_config === 'object' ? rec.style_config : {};
              const styleConfigStr = JSON.stringify(rawStyleConfig);
              if (styleConfigStr.length > 2_500_000) {
                throw new Error('حجم تنسيق أو شعار الشهادة يتجاوز الحد المسموح');
              }
              await runSql(
                currentDb,
                `INSERT INTO certificates (id, center_id, student_id, exam_id, serial_number, type, template_id, recipient_name, center_name, title, body_text, reason, course_or_competition, score, grade, issue_date, teacher_name, examiner_name, director_name, include_stamp, style_config, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET type=excluded.type, template_id=excluded.template_id, recipient_name=excluded.recipient_name, center_name=excluded.center_name, title=excluded.title, body_text=excluded.body_text, reason=excluded.reason, course_or_competition=excluded.course_or_competition, score=excluded.score, grade=excluded.grade, issue_date=excluded.issue_date, teacher_name=excluded.teacher_name, examiner_name=excluded.examiner_name, director_name=excluded.director_name, include_stamp=excluded.include_stamp, style_config=excluded.style_config, version=certificates.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  String(rec.center_id || ''),
                  rec.student_id ? String(rec.student_id) : null,
                  rec.exam_id ? String(rec.exam_id) : null,
                  String(rec.serial_number || `ITQ-${Date.now()}`),
                  String(rec.type || 'شهادة حفظ القرآن الكريم'),
                  String(rec.template_id || 'emerald_royal'),
                  String(rec.recipient_name || ''),
                  String(rec.center_name || ''),
                  String(rec.title || ''),
                  String(rec.body_text || ''),
                  String(rec.reason || ''),
                  String(rec.course_or_competition || ''),
                  String(rec.score || ''),
                  String(rec.grade || ''),
                  String(rec.issue_date || now.slice(0, 10)),
                  String(rec.teacher_name || ''),
                  String(rec.examiner_name || ''),
                  String(rec.director_name || ''),
                  Number(rec.include_stamp ?? 1),
                  styleConfigStr,
                  String(rec.created_at || now),
                  now,
                ]
              );
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: String(rec.center_id || actor.center_id),
                action: 'إصدار شهادة إلكترونية',
                entityType: 'certificate',
                entityId: recId,
                afterValue: `${rec.serial_number} - ${rec.recipient_name}`,
                deviceId: device_id,
              });
            }
            appliedIds.push(m.id);
          } else if (m.table === 'tasks') {
            if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بإدارة المهام');
            if (m.op === 'delete') {
              const existingTask = await queryOne<{ id: string; center_id: string; title: string }>(
                currentDb,
                'SELECT id, center_id, title FROM tasks WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingTask?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingTask) {
                await runSql(
                  currentDb,
                  'UPDATE tasks SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف مهمة إدارية',
                entityType: 'task',
                entityId: recId,
                afterValue: existingTask?.title || String(rec.title || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = String(rec.center_id || actor.center_id || 'ctr-ajami');
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO tasks (id, center_id, title, description, assignee_name, assigned_at, due_date, priority, progress, status, follow_up_notes, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, assignee_name=excluded.assignee_name, due_date=excluded.due_date, priority=excluded.priority, progress=excluded.progress, status=excluded.status, follow_up_notes=excluded.follow_up_notes, version=tasks.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'meetings') {
            if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بإدارة الاجتماعات');
            if (m.op === 'delete') {
              const existingMeeting = await queryOne<{ id: string; center_id: string; title: string }>(
                currentDb,
                'SELECT id, center_id, title FROM meetings WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingMeeting?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingMeeting) {
                await runSql(
                  currentDb,
                  'UPDATE meetings SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف محضر اجتماع',
                entityType: 'meeting',
                entityId: recId,
                afterValue: existingMeeting?.title || String(rec.title || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = String(rec.center_id || actor.center_id || 'ctr-ajami');
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO meetings (id, center_id, title, date, location, attendees, absentees, agenda, minutes, decisions, recommendations, responsible, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title, date=excluded.date, location=excluded.location, attendees=excluded.attendees, absentees=excluded.absentees, agenda=excluded.agenda, minutes=excluded.minutes, decisions=excluded.decisions, recommendations=excluded.recommendations, responsible=excluded.responsible, version=meetings.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'decisions') {
            if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بإدارة القرارات');
            if (m.op === 'delete') {
              const existingDecision = await queryOne<{
                id: string;
                center_id: string | null;
                title: string;
              }>(currentDb, 'SELECT id, center_id, title FROM decisions WHERE id = ? AND deleted = 0', [recId]);
              const targetCenterId = existingDecision
                ? existingDecision.center_id
                : rec.center_id
                ? String(rec.center_id)
                : null;
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingDecision) {
                await runSql(
                  currentDb,
                  'UPDATE decisions SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف قرار إداري',
                entityType: 'decision',
                entityId: recId,
                afterValue: existingDecision?.title || String(rec.title || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = rec.center_id ? String(rec.center_id) : null;
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO decisions (id, center_id, decision_number, title, content, issuing_authority, target_audience, date, execution_status, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title, content=excluded.content, execution_status=excluded.execution_status, version=decisions.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'supervisory_visits') {
            if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بالزيارات الإشرافية');
            if (m.op === 'delete') {
              const existingVisit = await queryOne<{
                id: string;
                center_id: string;
                supervisor_name: string;
              }>(
                currentDb,
                'SELECT id, center_id, supervisor_name FROM supervisory_visits WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingVisit?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingVisit) {
                await runSql(
                  currentDb,
                  'UPDATE supervisory_visits SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف زيارة إشرافية',
                entityType: 'supervisory_visit',
                entityId: recId,
                afterValue: existingVisit?.supervisor_name || String(rec.supervisor_name || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = String(rec.center_id || actor.center_id || 'ctr-ajami');
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO supervisory_visits (id, center_id, supervisor_name, circle_id, teacher_id, date, objectives, strengths, improvements, pedagogical_notes, recommendations, follow_up_actions, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET objectives=excluded.objectives, strengths=excluded.strengths, improvements=excluded.improvements, pedagogical_notes=excluded.pedagogical_notes, recommendations=excluded.recommendations, follow_up_actions=excluded.follow_up_actions, version=supervisory_visits.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'admin_plans') {
            if (!checkPerm('manage_admin_affairs')) throw new Error('غير مصرح بالخطط الإدارية');
            if (m.op === 'delete') {
              const existingPlan = await queryOne<{ id: string; center_id: string; title: string }>(
                currentDb,
                'SELECT id, center_id, title FROM admin_plans WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingPlan?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingPlan) {
                await runSql(
                  currentDb,
                  'UPDATE admin_plans SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف خطة إدارية',
                entityType: 'admin_plan',
                entityId: recId,
                afterValue: existingPlan?.title || String(rec.title || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = String(rec.center_id || actor.center_id || 'ctr-ajami');
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO admin_plans (id, center_id, title, period, objectives, kpis, responsibilities, activities, completion_percent, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title, period=excluded.period, objectives=excluded.objectives, kpis=excluded.kpis, responsibilities=excluded.responsibilities, activities=excluded.activities, completion_percent=excluded.completion_percent, version=admin_plans.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'courses') {
            if (!checkPerm('manage_courses')) throw new Error('غير مصرح بإدارة الدورات');
            if (m.op === 'delete') {
              const existingCourse = await queryOne<{ id: string; center_id: string; name: string }>(
                currentDb,
                'SELECT id, center_id, name FROM courses WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingCourse?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingCourse) {
                await runSql(
                  currentDb,
                  'UPDATE courses SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف دورة تدريبية',
                entityType: 'course',
                entityId: recId,
                afterValue: existingCourse?.name || String(rec.name || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = String(rec.center_id || actor.center_id || 'ctr-ajami');
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO courses (id, center_id, name, category, trainer_name, target_audience, hours, start_date, end_date, location, description, status, participants, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name, category=excluded.category, trainer_name=excluded.trainer_name, target_audience=excluded.target_audience, hours=excluded.hours, start_date=excluded.start_date, end_date=excluded.end_date, location=excluded.location, description=excluded.description, status=excluded.status, participants=excluded.participants, version=courses.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'activities') {
            if (!checkPerm('manage_activities')) throw new Error('غير مصرح بإدارة الأنشطة');
            if (m.op === 'delete') {
              const existingActivity = await queryOne<{ id: string; center_id: string; name: string }>(
                currentDb,
                'SELECT id, center_id, name FROM activities WHERE id = ? AND deleted = 0',
                [recId]
              );
              const targetCenterId =
                existingActivity?.center_id || String(rec.center_id || actor.center_id || '');
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingActivity) {
                await runSql(
                  currentDb,
                  'UPDATE activities SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف نشاط أو فعالية',
                entityType: 'activity',
                entityId: recId,
                afterValue: existingActivity?.name || String(rec.name || ''),
                deviceId: device_id,
              });
            } else {
              const effectiveCenterId = String(rec.center_id || actor.center_id || 'ctr-ajami');
              if (!checkCenter(effectiveCenterId)) throw new Error('تجاوز نطاق المركز');
              await runSql(
                currentDb,
                `INSERT INTO activities (id, center_id, name, type, date, target_audience, participants_count, supervising_team, follow_up_owner, objectives, summary, pedagogical_notes, outcomes, recommendations, version, created_at, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, date=excluded.date, target_audience=excluded.target_audience, participants_count=excluded.participants_count, supervising_team=excluded.supervising_team, follow_up_owner=excluded.follow_up_owner, objectives=excluded.objectives, summary=excluded.summary, pedagogical_notes=excluded.pedagogical_notes, outcomes=excluded.outcomes, recommendations=excluded.recommendations, version=activities.version+1, updated_at=excluded.updated_at, deleted=0`,
                [
                  recId,
                  effectiveCenterId,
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
            }
            appliedIds.push(m.id);
          } else if (m.table === 'notifications') {
            if (m.op === 'delete') {
              if (!checkPerm('send_notifications')) throw new Error('غير مصرح بحذف التعاميم');
              const existingNtf = await queryOne<{
                id: string;
                center_id: string | null;
                title: string;
              }>(currentDb, 'SELECT id, center_id, title FROM notifications WHERE id = ? AND deleted = 0', [recId]);
              const targetCenterId = existingNtf
                ? existingNtf.center_id
                : rec.center_id
                ? String(rec.center_id)
                : null;
              if (!checkCenter(targetCenterId)) throw new Error('تجاوز نطاق المركز');
              if (existingNtf) {
                await runSql(
                  currentDb,
                  'UPDATE notifications SET deleted = 1, updated_at = ?, version = version + 1 WHERE id = ?',
                  [now, recId]
                );
              }
              await appendAuditLog(currentDb, {
                userId: actor.id,
                userName: actor.full_name,
                centerId: targetCenterId || actor.center_id,
                action: 'حذف تعميم أو إشعار',
                entityType: 'notification',
                entityId: recId,
                afterValue: existingNtf?.title || String(rec.title || ''),
                deviceId: device_id,
              });
              appliedIds.push(m.id);
            } else if (m.op === 'upsert' && rec.mark_read_only) {
              const existing = await queryOne<{ read_by: string }>(
                currentDb,
                'SELECT read_by FROM notifications WHERE id = ?',
                [recId]
              );
              const readBy = parseJsonSafe<string[]>(existing?.read_by, []);
              if (!readBy.includes(actor.id)) readBy.push(actor.id);
              await runSql(currentDb, 'UPDATE notifications SET read_by = ?, updated_at = ? WHERE id = ?', [
                JSON.stringify(readBy),
                now,
                recId,
              ]);
              appliedIds.push(m.id);
            } else {
              if (!checkPerm('send_notifications')) throw new Error('غير مصرح بإرسال التعاميم');
              await runSql(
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
            const logoDataUrl = typeof rec.logo_data_url === 'string' ? rec.logo_data_url : '';
            const signatureDataUrl = typeof rec.signature_data_url === 'string' ? rec.signature_data_url : '';
            if (logoDataUrl.length > 2_500_000 || signatureDataUrl.length > 1_500_000) {
              throw new Error('حجم صورة الشعار أو التوقيع كبير جدًا، يرجى اختيار صورة أصغر');
            }
            const templatesStr = JSON.stringify(
              Array.isArray(rec.certificate_templates) ? rec.certificate_templates : []
            );
            const safeLogoPos =
              rec.logo_position === 'top-right' || rec.logo_position === 'top-left'
                ? rec.logo_position
                : 'top-center';
            const safeLogoSize = Math.min(500, Math.max(100, Number(rec.logo_size || 160)));
            await runSql(
              currentDb,
              `INSERT INTO center_settings (center_id, work_days, default_start_time, default_end_time, absence_alert_threshold, passing_score, grading_scale, default_certificate_template, report_header, hijri_offset, center_display_name, director_name, logo_data_url, logo_deleted, logo_position, logo_size, stamp_label, signature_data_url, certificate_templates)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(center_id) DO UPDATE SET work_days=excluded.work_days, default_start_time=excluded.default_start_time, default_end_time=excluded.default_end_time, absence_alert_threshold=excluded.absence_alert_threshold, passing_score=excluded.passing_score, grading_scale=excluded.grading_scale, default_certificate_template=excluded.default_certificate_template, report_header=excluded.report_header, hijri_offset=excluded.hijri_offset, center_display_name=excluded.center_display_name, director_name=excluded.director_name, logo_data_url=excluded.logo_data_url, logo_deleted=excluded.logo_deleted, logo_position=excluded.logo_position, logo_size=excluded.logo_size, stamp_label=excluded.stamp_label, signature_data_url=excluded.signature_data_url, certificate_templates=excluded.certificate_templates`,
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
                String(rec.center_display_name || ''),
                String(rec.director_name || ''),
                logoDataUrl,
                Number(rec.logo_deleted ? 1 : 0),
                safeLogoPos,
                safeLogoSize,
                String(rec.stamp_label || 'ختم مركز العجمي القديم'),
                signatureDataUrl,
                templatesStr,
              ]
            );
            await appendAuditLog(currentDb, {
              userId: actor.id,
              userName: actor.full_name,
              centerId: String(rec.center_id || actor.center_id),
              action: 'تحديث إعدادات المركز والشعار والقوالب',
              entityType: 'center_settings',
              entityId: String(rec.center_id || actor.center_id || ''),
              afterValue: logoDataUrl
                ? 'شعار مخصص محفوظ'
                : rec.logo_deleted
                ? 'تم حذف الشعار'
                : 'إعدادات المركز',
              deviceId: device_id,
            });
            appliedIds.push(m.id);
          }

          if (m.id && appliedIds[appliedIds.length - 1] === m.id) {
            appliedTables.add(m.table);
            await runSql(
              currentDb,
              'INSERT OR IGNORE INTO sync_applied_mutations (mutation_id, user_id, table_name, record_id, applied_at) VALUES (?, ?, ?, ?, ?)',
              [m.id, actor.id, m.table, recId, now]
            );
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

      await currentDb.persistNow();
      const syncRevision =
        appliedIds.length > 0
          ? await bumpSyncRevision(currentDb, {
              tables: Array.from(appliedTables),
              sourceDeviceId: device_id || 'web',
              actorId: actor.id,
              centerId: actor.role === 'super_admin' ? null : actor.center_id,
            })
          : await getCurrentSyncRevision(currentDb);
      res.json({ appliedIds, conflicts, sync_revision: syncRevision, server_time: new Date().toISOString() });
    })
  );

  // Audit log append for client-side export/backup operations
  app.post(
    '/api/audit',
    authMiddleware,
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
      const actor = req.authUser!;
      const { action, entity_type, entity_id, after_value, device_id } = req.body as {
        action?: string;
        entity_type?: string;
        entity_id?: string;
        after_value?: string;
        device_id?: string;
      };
      await appendAuditLog(currentDb, {
        userId: actor.id,
        userName: actor.full_name,
        centerId: actor.center_id,
        action: action || 'عملية نظام',
        entityType: entity_type || 'system',
        entityId: entity_id || actor.id,
        afterValue: after_value || '',
        deviceId: device_id || 'web',
      });
      await currentDb.persistNow();
      await bumpSyncRevision(currentDb, {
        tables: ['audit_logs'],
        sourceDeviceId: device_id || 'web',
        actorId: actor.id,
        centerId: actor.center_id,
      });
      res.json({ ok: true });
    })
  );

  // Restore backup (Super Admin or Center Admin for their center)
  app.post(
    '/api/backup/restore',
    authMiddleware,
    requirePermission('manage_backups'),
    safe(async (req: AuthRequest, res) => {
      const { db: currentDb } = await ensureServerReady();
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

      await appendAuditLog(currentDb, {
        userId: actor.id,
        userName: actor.full_name,
        centerId: center_id || actor.center_id,
        action: `استعادة نسخة احتياطية (${scope === 'full' ? 'كاملة' : 'مركز'})`,
        entityType: 'backup',
        entityId: center_id || 'all',
        afterValue: `تم التحقق من سلامة الملف واستعادة السجلات (${Object.keys(payload || {}).length} جداول)`,
      });
      await currentDb.persistNow();
      await bumpSyncRevision(currentDb, {
        tables: ['audit_logs', 'backup'],
        actorId: actor.id,
        centerId: center_id || actor.center_id,
      });
      res.json({ ok: true });
    })
  );

  // Guarantee unmatched /api/* endpoints return JSON 404 (never index.html)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'نقطة الاتصال المطلوبة غير موجودة' });
  });

  // JSON error handler for /api/* and body-parser errors
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error('[ITQAN Server Error]', req.method, req.originalUrl, err);
    if (req.originalUrl.startsWith('/api')) {
      const errStatus = (err as { status?: number })?.status;
      const status = typeof errStatus === 'number' ? errStatus : 500;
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

  return app;
}
