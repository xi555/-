import { openDB, type IDBPDatabase } from 'idb';
import type {
  AttendanceRecord,
  Certificate,
  ExamResult,
  MemorizationPlan,
  Recitation,
  Student,
  SystemStateBundle,
  UserAccount,
} from '../types/itqan.ts';
import { decryptPayload, encryptPayload, type EncryptedEnvelope } from '../utils/crypto.ts';

const DB_NAME = 'itqan_offline_db';
const DB_VERSION = 3;

export type SyncOperationStatus = 'قيد الانتظار' | 'تمت المزامنة' | 'فشلت';

export interface SyncOperationLog {
  id: string;
  table: string;
  op: 'upsert' | 'delete';
  record_id: string;
  label: string;
  status: SyncOperationStatus;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface OutboxMutation {
  id: string;
  table: string;
  op: 'upsert' | 'delete';
  record: Record<string, unknown>;
  base_version?: number;
  owner_user_id?: string;
  created_at: string;
  attempts: number;
  last_error?: string;
}

export interface OfflineAuthVaultEntry {
  national_id: string;
  user: UserAccount;
  token: string;
  saved_at: string;
  expires_at: string;
  envelope: EncryptedEnvelope;
}

export interface CachedStudentProfile {
  student_id: string;
  student: Student;
  center_name: string;
  circle_name: string;
  teacher_name: string;
  stats: {
    unique_ayahs: number;
    completion_percent: number;
    completed_surahs_count: number;
    review_level: string;
    attendance_count: number;
    recitation_count: number;
  };
  attendance_records: AttendanceRecord[];
  recitations: Recitation[];
  exam_results: Array<ExamResult & { exam_name?: string; exam_date?: string }>;
  certificates: Certificate[];
  plans: MemorizationPlan[];
  cached_at: string;
}

export interface CachedOfflineReport {
  id: string;
  report_type: string;
  title: string;
  date: string;
  date_from: string;
  date_to: string;
  columns: string[];
  rows: Array<Record<string, string | number>>;
  source_mode: 'daily_auto' | 'weekly_pack';
  cached_at: string;
}

export interface WeeklyReportsPackMeta {
  downloadedAt: string;
  fromDate: string;
  toDate: string;
  reportCount: number;
  totalRows: number;
}

let idbPromise: Promise<IDBPDatabase> | null = null;

export function getOfflineDb(): Promise<IDBPDatabase> {
  if (!idbPromise) {
    idbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('bundle')) {
          db.createObjectStore('bundle');
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('offline_auth')) {
          db.createObjectStore('offline_auth', { keyPath: 'national_id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
        if (!db.objectStoreNames.contains('student_profiles_cache')) {
          db.createObjectStore('student_profiles_cache', { keyPath: 'student_id' });
        }
        if (!db.objectStoreNames.contains('offline_reports_cache')) {
          db.createObjectStore('offline_reports_cache', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('sync_history')) {
          db.createObjectStore('sync_history', { keyPath: 'id' });
        }
      },
    }).then((db) => {
      try {
        void navigator.storage?.persist?.();
      } catch {
        // ignore storage persist errors
      }
      return db;
    });
  }
  return idbPromise;
}

export function getDeviceId(): string {
  const key = 'itqan_device_id';
  try {
    let existing = localStorage.getItem(key);
    if (!existing) {
      existing = `dev-${crypto.randomUUID().slice(0, 12)}`;
      localStorage.setItem(key, existing);
    }
    return existing;
  } catch {
    return 'dev-web';
  }
}

function bundleHasMeaningfulData(bundle: SystemStateBundle | null | undefined): boolean {
  if (!bundle) return false;
  return (
    (bundle.centers?.length || 0) > 0 ||
    (bundle.students?.length || 0) > 0 ||
    (bundle.teachers?.length || 0) > 0 ||
    (bundle.certificates?.length || 0) > 0 ||
    (bundle.recitations?.length || 0) > 0 ||
    (bundle.settings?.length || 0) > 0
  );
}

export async function saveBundleToIdb(bundle: SystemStateBundle, scopeKey?: string): Promise<void> {
  const db = await getOfflineDb();
  const resolvedScope = (scopeKey || bundle.current_user?.national_id || '').trim();
  if (resolvedScope) {
    await db.put('bundle', bundle, `bundle_${resolvedScope}`);
    if (bundleHasMeaningfulData(bundle)) {
      await db.put('bundle', bundle, `bundle_backup_${resolvedScope}`);
    }
  }
  await db.put('bundle', bundle, 'current_bundle');
  if (bundleHasMeaningfulData(bundle)) {
    await db.put('bundle', bundle, 'bundle_safety_backup');
  }
  await db.put('meta', new Date().toISOString(), 'last_sync_at');
  await db.put('meta', true, 'offline_ready');
  try {
    await navigator.storage?.persist?.();
  } catch {
    // ignore storage persist errors
  }
}

export async function loadBundleFromIdb(scopeKey?: string): Promise<SystemStateBundle | null> {
  const db = await getOfflineDb();
  const resolvedScope = (scopeKey || '').trim();
  if (resolvedScope) {
    const scoped = (await db.get('bundle', `bundle_${resolvedScope}`)) as SystemStateBundle | undefined;
    if (scoped) return scoped;
    const scopedBackup = (await db.get('bundle', `bundle_backup_${resolvedScope}`)) as
      | SystemStateBundle
      | undefined;
    if (scopedBackup) return scopedBackup;
    const legacy = (await db.get('bundle', 'current_bundle')) as SystemStateBundle | undefined;
    if (legacy && legacy.current_user?.national_id === resolvedScope) {
      return legacy;
    }
    return null;
  }
  const data = (await db.get('bundle', 'current_bundle')) as SystemStateBundle | undefined;
  if (data) return data;
  const backup = (await db.get('bundle', 'bundle_safety_backup')) as SystemStateBundle | undefined;
  return backup || null;
}

export async function getLastServerInstanceId(scopeKey?: string): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await getOfflineDb();
  const resolvedScope = (scopeKey || '').trim();
  if (resolvedScope) {
    const scoped = (await db.get('meta', `last_server_instance_id_${resolvedScope}`)) as
      | string
      | undefined;
    if (scoped) return scoped;
  }
  const val = (await db.get('meta', 'last_server_instance_id')) as string | undefined;
  return val || null;
}

export async function setLastServerInstanceId(instanceId: string, scopeKey?: string): Promise<void> {
  if (typeof indexedDB === 'undefined' || !instanceId) return;
  const db = await getOfflineDb();
  const resolvedScope = (scopeKey || '').trim();
  if (resolvedScope) {
    await db.put('meta', instanceId, `last_server_instance_id_${resolvedScope}`);
  }
  await db.put('meta', instanceId, 'last_server_instance_id');
}

export async function getOfflineMeta(): Promise<{ lastSyncAt: string | null; offlineReady: boolean }> {
  const db = await getOfflineDb();
  const lastSyncAt = (await db.get('meta', 'last_sync_at')) as string | undefined;
  const offlineReady = Boolean(await db.get('meta', 'offline_ready'));
  return { lastSyncAt: lastSyncAt || null, offlineReady };
}

function getOutboxRecordKey(table: string, record: Record<string, unknown>): string {
  return table === 'center_settings' ? String(record.center_id || '') : String(record.id || '');
}

export async function enqueueOutboxMutation(
  mutation: Omit<OutboxMutation, 'attempts' | 'created_at'>
): Promise<OutboxMutation> {
  const db = await getOfflineDb();
  const targetKey = getOutboxRecordKey(mutation.table, mutation.record);
  const incomingOwner = mutation.owner_user_id || '';
  const existingAll = (await db.getAll('outbox')) as OutboxMutation[];
  const existingSame = targetKey
    ? existingAll.find(
        (m) =>
          (m.owner_user_id || '') === incomingOwner &&
          m.table === mutation.table &&
          getOutboxRecordKey(m.table, m.record) === targetKey
      )
    : undefined;

  if (existingSame) {
    // If record was created locally offline (base_version === 0) and then deleted before syncing,
    // remove the pending upsert instead of sending redundant create+delete to the server.
    if (
      mutation.op === 'delete' &&
      existingSame.op === 'upsert' &&
      (existingSame.base_version ?? 0) === 0
    ) {
      await db.delete('outbox', existingSame.id);
      return {
        ...existingSame,
        op: 'delete',
        record: mutation.record,
        last_error: undefined,
      };
    }

    if (existingSame.op === 'upsert' && mutation.op === 'upsert') {
      const updated: OutboxMutation = {
        ...existingSame,
        record: { ...existingSame.record, ...mutation.record },
        base_version: existingSame.base_version ?? mutation.base_version,
        owner_user_id: existingSame.owner_user_id ?? mutation.owner_user_id,
        last_error: undefined,
      };
      await db.put('outbox', updated);
      return updated;
    }

    const replaced: OutboxMutation = {
      ...existingSame,
      op: mutation.op,
      record: mutation.record,
      base_version: existingSame.base_version ?? mutation.base_version,
      owner_user_id: existingSame.owner_user_id ?? mutation.owner_user_id,
      last_error: undefined,
    };
    await db.put('outbox', replaced);
    return replaced;
  }

  const entry: OutboxMutation = {
    ...mutation,
    created_at: new Date().toISOString(),
    attempts: 0,
  };
  await db.put('outbox', entry);
  return entry;
}

export async function updateOutboxMutation(mutation: OutboxMutation): Promise<void> {
  const db = await getOfflineDb();
  await db.put('outbox', mutation);
}

export async function getOutboxMutations(ownerUserId?: string): Promise<OutboxMutation[]> {
  const db = await getOfflineDb();
  const items = (await db.getAll('outbox')) as OutboxMutation[];
  const filtered = ownerUserId
    ? items.filter((m) => !m.owner_user_id || m.owner_user_id === ownerUserId)
    : items;
  return filtered.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function getOutboxCount(ownerUserId?: string): Promise<number> {
  if (!ownerUserId) {
    const db = await getOfflineDb();
    return db.count('outbox');
  }
  const items = await getOutboxMutations(ownerUserId);
  return items.length;
}

export async function removeOutboxMutations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getOfflineDb();
  const tx = db.transaction('outbox', 'readwrite');
  for (const id of ids) {
    await tx.store.delete(id);
  }
  await tx.done;
}

export async function clearOutbox(): Promise<void> {
  const db = await getOfflineDb();
  await db.clear('outbox');
}

export async function saveOfflineCredential(
  nationalId: string,
  password: string,
  user: UserAccount,
  token: string,
  graceDays = 30
): Promise<void> {
  const db = await getOfflineDb();
  const now = new Date();
  const expires = new Date(now.getTime() + graceDays * 86400000);
  const envelope = await encryptPayload({ user, token, verified: true }, password, 'auth_vault');
  const entry: OfflineAuthVaultEntry = {
    national_id: nationalId,
    user,
    token,
    saved_at: now.toISOString(),
    expires_at: expires.toISOString(),
    envelope,
  };
  await db.put('offline_auth', entry);
}

export async function verifyOfflineLogin(
  nationalId: string,
  password: string
): Promise<{ user: UserAccount; token: string } | null> {
  const db = await getOfflineDb();
  const entry = (await db.get('offline_auth', nationalId)) as OfflineAuthVaultEntry | undefined;
  if (!entry) return null;
  if (new Date(entry.expires_at).getTime() < Date.now()) {
    throw new Error('انتهت مدة السماح بالدخول المحلي دون إنترنت. يرجى الاتصال بالإنترنت لتحديث الجلسة.');
  }
  try {
    const decrypted = await decryptPayload<{ user: UserAccount; token: string; verified: boolean }>(
      entry.envelope,
      password
    );
    if (decrypted.user.status !== 'نشط') {
      throw new Error('الحساب موقوف');
    }
    return { user: decrypted.user, token: decrypted.token };
  } catch (err) {
    if (err instanceof Error && err.message.includes('موقوف')) throw err;
    return null;
  }
}

export async function getRememberedOfflineProfile(nationalId: string): Promise<UserAccount | null> {
  const db = await getOfflineDb();
  const entry = (await db.get('offline_auth', nationalId)) as OfflineAuthVaultEntry | undefined;
  if (!entry) return null;
  if (new Date(entry.expires_at).getTime() < Date.now()) return null;
  return entry.user;
}

export async function getSavedOfflineProfiles(): Promise<UserAccount[]> {
  const db = await getOfflineDb();
  const entries = (await db.getAll('offline_auth')) as OfflineAuthVaultEntry[];
  const now = Date.now();
  return entries
    .filter((e) => new Date(e.expires_at).getTime() >= now && e.user?.status === 'نشط')
    .map((e) => e.user);
}

export async function updateOfflineVaultUserMeta(user: UserAccount): Promise<void> {
  if (typeof indexedDB === 'undefined' || !user?.national_id) return;
  const db = await getOfflineDb();
  const entry = (await db.get('offline_auth', user.national_id)) as OfflineAuthVaultEntry | undefined;
  if (!entry) return;
  await db.put('offline_auth', {
    ...entry,
    user,
  });
}

export async function saveActiveSession(nationalId: string, graceDays = 30): Promise<void> {
  const db = await getOfflineDb();
  const now = new Date();
  const expires = new Date(now.getTime() + graceDays * 86400000);
  await db.put(
    'meta',
    {
      national_id: nationalId,
      saved_at: now.toISOString(),
      expires_at: expires.toISOString(),
    },
    'active_session'
  );
}

export async function clearActiveSession(): Promise<void> {
  const db = await getOfflineDb();
  await db.delete('meta', 'active_session');
}

export async function restoreActiveOfflineSession(): Promise<{
  user: UserAccount;
  token: string;
  bundle: SystemStateBundle | null;
} | null> {
  const db = await getOfflineDb();
  const active = (await db.get('meta', 'active_session')) as
    | { national_id: string; saved_at: string; expires_at: string }
    | undefined;
  if (!active || new Date(active.expires_at).getTime() < Date.now()) {
    return null;
  }
  const entry = (await db.get('offline_auth', active.national_id)) as OfflineAuthVaultEntry | undefined;
  if (!entry || new Date(entry.expires_at).getTime() < Date.now() || entry.user?.status !== 'نشط') {
    return null;
  }
  const bundle = await loadBundleFromIdb(active.national_id);
  return {
    user: entry.user,
    token: entry.token,
    bundle,
  };
}

export async function saveStudentProfilesCache(profiles: CachedStudentProfile[]): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await getOfflineDb();
  const tx = db.transaction('student_profiles_cache', 'readwrite');
  for (const profile of profiles) {
    await tx.store.put(profile);
  }
  await tx.done;
}

export async function getCachedStudentProfile(studentId: string): Promise<CachedStudentProfile | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await getOfflineDb();
  const entry = (await db.get('student_profiles_cache', studentId)) as CachedStudentProfile | undefined;
  return entry || null;
}

export async function getAllCachedStudentProfiles(): Promise<CachedStudentProfile[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await getOfflineDb();
  return (await db.getAll('student_profiles_cache')) as CachedStudentProfile[];
}

export async function saveOfflineReportsCache(reports: CachedOfflineReport[]): Promise<void> {
  if (typeof indexedDB === 'undefined' || reports.length === 0) return;
  const db = await getOfflineDb();
  const tx = db.transaction('offline_reports_cache', 'readwrite');
  for (const report of reports) {
    await tx.store.put(report);
  }
  await tx.done;
}

export async function getOfflineReportsCache(): Promise<CachedOfflineReport[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await getOfflineDb();
  const items = (await db.getAll('offline_reports_cache')) as CachedOfflineReport[];
  return items.sort((a, b) => b.date.localeCompare(a.date) || b.cached_at.localeCompare(a.cached_at));
}

export async function clearOfflineReportsCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await getOfflineDb();
  await db.clear('offline_reports_cache');
  await db.delete('meta', 'weekly_reports_pack_meta');
}

export async function saveWeeklyPackMeta(meta: WeeklyReportsPackMeta): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await getOfflineDb();
  await db.put('meta', meta, 'weekly_reports_pack_meta');
}

export async function getWeeklyPackMeta(): Promise<WeeklyReportsPackMeta | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await getOfflineDb();
  const meta = (await db.get('meta', 'weekly_reports_pack_meta')) as WeeklyReportsPackMeta | undefined;
  return meta || null;
}

export async function upsertSyncOperationLog(entry: SyncOperationLog): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await getOfflineDb();
  await db.put('sync_history', entry);
  const all = (await db.getAll('sync_history')) as SyncOperationLog[];
  if (all.length > 100) {
    const sorted = all.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const toDelete = sorted.slice(100);
    const tx = db.transaction('sync_history', 'readwrite');
    for (const item of toDelete) {
      await tx.store.delete(item.id);
    }
    await tx.done;
  }
}

export async function markSyncOperationsStatus(
  ids: string[],
  status: SyncOperationStatus,
  errorById: Record<string, string> = {}
): Promise<void> {
  if (typeof indexedDB === 'undefined' || ids.length === 0) return;
  const db = await getOfflineDb();
  const now = new Date().toISOString();
  const tx = db.transaction('sync_history', 'readwrite');
  for (const id of ids) {
    const existing = (await tx.store.get(id)) as SyncOperationLog | undefined;
    if (existing) {
      await tx.store.put({
        ...existing,
        status,
        error: status === 'تمت المزامنة' ? undefined : errorById[id] || existing.error,
        updated_at: now,
      });
    }
  }
  await tx.done;
}

export async function getSyncOperationLogs(): Promise<SyncOperationLog[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await getOfflineDb();
  const items = (await db.getAll('sync_history')) as SyncOperationLog[];
  return items.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function clearSyncOperationLogs(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await getOfflineDb();
  await db.clear('sync_history');
}

