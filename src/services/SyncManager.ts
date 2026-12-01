import {
  enqueueOutboxMutation,
  getDeviceId,
  getOfflineMeta,
  getOutboxMutations,
  getSyncOperationLogs,
  markSyncOperationsStatus,
  removeOutboxMutations,
  updateOutboxMutation,
  upsertSyncOperationLog,
  type OutboxMutation,
  type SyncOperationLog,
} from '../db/offlineDb.ts';
import type { SystemStateBundle } from '../types/itqan.ts';
import { ApiClientError, apiFetchJson, resolveApiUrl } from '../utils/apiClient.ts';

export interface SyncConflict {
  mutationId: string;
  table: string;
  recordId: string;
  reason: string;
}

export interface SyncStatusSnapshot {
  isOnline: boolean;
  isSyncing: boolean;
  isPolling: boolean;
  pendingCount: number;
  pendingMutations: OutboxMutation[];
  syncHistory: SyncOperationLog[];
  lastSyncStatus: 'idle' | 'syncing' | 'success' | 'failed';
  lastSyncAt: string | null;
  lastProbeAt: string | null;
  offlineReady: boolean;
  lastError: string | null;
  conflicts: SyncConflict[];
}

export interface SyncManagerCallbacks {
  onAfterPush?: (meta?: { appliedIds: string[]; selective: boolean }) => Promise<void>;
  onSyncSuccess?: (appliedCount: number) => void;
  onSyncConflicts?: (conflicts: SyncConflict[]) => void;
  onSyncError?: (message: string) => void;
  onConnectivityChange?: (isOnline: boolean) => void;
}

export interface SyncManagerOptions {
  basePollIntervalMs?: number;
  maxPollIntervalMs?: number;
  probeTimeoutMs?: number;
  healthEndpoint?: string;
  probeFn?: () => Promise<boolean>;
}

export interface FlushOptions {
  forceBundleRefresh?: boolean;
  suppressErrorToast?: boolean;
  skipBundleRefreshIfEmpty?: boolean;
  retryConflicted?: boolean;
  autoTriggered?: boolean;
  selectiveOnly?: boolean;
}

export const SYNC_TABLE_LABELS: Record<string, string> = {
  centers: 'المراكز',
  users: 'المستخدمون',
  students: 'الطلاب',
  teachers: 'المحفظون',
  circles: 'الحلقات',
  attendance_sessions: 'جلسات الحضور',
  attendance_records: 'سجلات الحضور',
  recitations: 'التسميع اليومي',
  memorization_plans: 'خطط الحفظ',
  exams: 'الاختبارات',
  exam_results: 'نتائج الاختبارات',
  certificates: 'الشهادات',
  tasks: 'المهام الإدارية',
  meetings: 'الاجتماعات',
  decisions: 'القرارات',
  supervisory_visits: 'الزيارات الإشرافية',
  admin_plans: 'الخطط الإدارية',
  courses: 'الدورات التدريبية',
  activities: 'الأنشطة والفعاليات',
  notifications: 'التعاميم والإشعارات',
  center_settings: 'إعدادات المركز',
  settings: 'إعدادات المركز',
};

/**
 * Re-applies any unpushed or conflicted IndexedDB outbox mutations on top of a
 * freshly pulled server bundle so local offline edits are never silently overwritten.
 */
export function applyPendingOutboxOverlay(
  bundle: SystemStateBundle,
  pendingMutations: OutboxMutation[]
): SystemStateBundle {
  if (!pendingMutations || pendingMutations.length === 0) return bundle;

  const next: SystemStateBundle = { ...bundle };
  for (const m of pendingMutations) {
    if (m.table === 'users') continue;
    const bundleKey = (m.table === 'center_settings' ? 'settings' : m.table) as keyof SystemStateBundle;
    const currentVal = next[bundleKey];
    if (!Array.isArray(currentVal)) continue;

    const arr = [...(currentVal as unknown[])] as Record<string, unknown>[];
    const idField = m.table === 'center_settings' ? 'center_id' : 'id';
    const recKey = m.record?.[idField];
    const idx = arr.findIndex((item) => item[idField] === recKey);

    if (m.op === 'delete') {
      if (idx >= 0) arr.splice(idx, 1);
    } else {
      if (idx >= 0) arr[idx] = { ...arr[idx], ...m.record };
      else arr.unshift(m.record);
    }

    (next as unknown as Record<string, unknown>)[bundleKey] = arr;
  }
  return next;
}

const SYNCABLE_MERGE_ORDER: Array<{
  bundleKey: keyof SystemStateBundle;
  syncTable: string;
  idField: 'id' | 'center_id';
}> = [
  { bundleKey: 'centers', syncTable: 'centers', idField: 'id' },
  { bundleKey: 'teachers', syncTable: 'teachers', idField: 'id' },
  { bundleKey: 'circles', syncTable: 'circles', idField: 'id' },
  { bundleKey: 'students', syncTable: 'students', idField: 'id' },
  { bundleKey: 'attendance_sessions', syncTable: 'attendance_sessions', idField: 'id' },
  { bundleKey: 'attendance_records', syncTable: 'attendance_records', idField: 'id' },
  { bundleKey: 'recitations', syncTable: 'recitations', idField: 'id' },
  { bundleKey: 'memorization_plans', syncTable: 'memorization_plans', idField: 'id' },
  { bundleKey: 'exams', syncTable: 'exams', idField: 'id' },
  { bundleKey: 'exam_results', syncTable: 'exam_results', idField: 'id' },
  { bundleKey: 'certificates', syncTable: 'certificates', idField: 'id' },
  { bundleKey: 'tasks', syncTable: 'tasks', idField: 'id' },
  { bundleKey: 'meetings', syncTable: 'meetings', idField: 'id' },
  { bundleKey: 'decisions', syncTable: 'decisions', idField: 'id' },
  { bundleKey: 'supervisory_visits', syncTable: 'supervisory_visits', idField: 'id' },
  { bundleKey: 'admin_plans', syncTable: 'admin_plans', idField: 'id' },
  { bundleKey: 'courses', syncTable: 'courses', idField: 'id' },
  { bundleKey: 'activities', syncTable: 'activities', idField: 'id' },
  { bundleKey: 'notifications', syncTable: 'notifications', idField: 'id' },
  { bundleKey: 'settings', syncTable: 'center_settings', idField: 'center_id' },
];

function isLocalCenterSettingCustomized(
  localRec: Record<string, unknown>,
  remoteRec: Record<string, unknown>
): boolean {
  const localLogo = typeof localRec.logo_data_url === 'string' ? localRec.logo_data_url : '';
  const remoteLogo = typeof remoteRec.logo_data_url === 'string' ? remoteRec.logo_data_url : '';
  const localTemplates = Array.isArray(localRec.certificate_templates) ? localRec.certificate_templates : [];
  const remoteTemplates = Array.isArray(remoteRec.certificate_templates) ? remoteRec.certificate_templates : [];
  const localSig = typeof localRec.signature_data_url === 'string' ? localRec.signature_data_url : '';
  const remoteSig = typeof remoteRec.signature_data_url === 'string' ? remoteRec.signature_data_url : '';

  return (
    (localLogo.length > 0 && remoteLogo.length === 0) ||
    (Number(localRec.logo_deleted || 0) === 1 && Number(remoteRec.logo_deleted || 0) === 0) ||
    (localTemplates.length > 0 && remoteTemplates.length === 0) ||
    (localSig.length > 0 && remoteSig.length === 0) ||
    (Number(localRec.logo_size || 160) !== 160 && Number(remoteRec.logo_size || 160) === 160) ||
    (typeof localRec.logo_position === 'string' &&
      localRec.logo_position !== 'top-center' &&
      remoteRec.logo_position === 'top-center')
  );
}

export interface NonDestructiveMergeResult {
  mergedBundle: SystemStateBundle;
  recoveryMutations: Array<{ table: string; record: Record<string, unknown> }>;
  serverResetDetected: boolean;
}

/**
 * Merges a freshly fetched remote bundle with the existing IndexedDB bundle
 * without losing user-added records or customized center settings if the server
 * restarted with a fresh/reset database after an app update.
 */
export function mergeBundlesNonDestructive(
  localBundle: SystemStateBundle | null,
  remoteBundle: SystemStateBundle,
  pendingMutations: OutboxMutation[],
  previousServerInstanceId: string | null
): NonDestructiveMergeResult {
  if (!localBundle) {
    return {
      mergedBundle: applyPendingOutboxOverlay(remoteBundle, pendingMutations),
      recoveryMutations: [],
      serverResetDetected: false,
    };
  }

  const localHasData =
    (localBundle.centers?.length || 0) > 0 ||
    (localBundle.students?.length || 0) > 0 ||
    (localBundle.teachers?.length || 0) > 0 ||
    (localBundle.certificates?.length || 0) > 0 ||
    (localBundle.recitations?.length || 0) > 0;

  const remoteLooksFreshEmpty =
    (remoteBundle.centers?.length || 0) === 0 &&
    (remoteBundle.students?.length || 0) === 0 &&
    (remoteBundle.certificates?.length || 0) === 0;

  const instanceChanged = Boolean(
    previousServerInstanceId &&
      remoteBundle.db_instance_id &&
      previousServerInstanceId !== remoteBundle.db_instance_id
  );

  const serverResetDetected = instanceChanged || (localHasData && remoteLooksFreshEmpty);

  const pendingDeleteKeys = new Set(
    pendingMutations
      .filter((m) => m.op === 'delete')
      .map((m) => {
        const idField = m.table === 'center_settings' ? 'center_id' : 'id';
        return `${m.table}:${String(m.record?.[idField] || '')}`;
      })
  );

  const merged: SystemStateBundle = {
    ...remoteBundle,
    users: Array.isArray(remoteBundle.users) ? [...remoteBundle.users] : [],
  };
  const recoveryMutations: Array<{ table: string; record: Record<string, unknown> }> = [];

  for (const spec of SYNCABLE_MERGE_ORDER) {
    const remoteArr = Array.isArray(remoteBundle[spec.bundleKey])
      ? ([...(remoteBundle[spec.bundleKey] as unknown[])] as Record<string, unknown>[])
      : [];
    const localArr = Array.isArray(localBundle[spec.bundleKey])
      ? ([...(localBundle[spec.bundleKey] as unknown[])] as Record<string, unknown>[])
      : [];

    if (localArr.length === 0) continue;

    const remoteMap = new Map<string, number>();
    remoteArr.forEach((item, index) => {
      const key = String(item?.[spec.idField] || '');
      if (key) remoteMap.set(key, index);
    });

    for (const localRec of localArr) {
      const key = String(localRec?.[spec.idField] || '');
      if (!key) continue;
      if (pendingDeleteKeys.has(`${spec.syncTable}:${key}`)) continue;

      const remoteIdx = remoteMap.get(key);
      if (remoteIdx === undefined) {
        if (serverResetDetected) {
          remoteArr.push(localRec);
          remoteMap.set(key, remoteArr.length - 1);
          recoveryMutations.push({ table: spec.syncTable, record: localRec });
        }
        continue;
      }

      const remoteRec = remoteArr[remoteIdx];
      if (spec.bundleKey === 'settings') {
        if (serverResetDetected || isLocalCenterSettingCustomized(localRec, remoteRec)) {
          const mergedSetting: Record<string, unknown> = {
            ...remoteRec,
            ...localRec,
            logo_data_url:
              Number(localRec.logo_deleted || 0) === 1
                ? ''
                : (localRec.logo_data_url as string) || (remoteRec.logo_data_url as string) || '',
            logo_deleted:
              Number(localRec.logo_deleted || 0) === 1
                ? 1
                : (localRec.logo_data_url as string)
                ? 0
                : Number(remoteRec.logo_deleted || 0),
            certificate_templates:
              Array.isArray(localRec.certificate_templates) && localRec.certificate_templates.length > 0
                ? localRec.certificate_templates
                : remoteRec.certificate_templates || [],
          };
          remoteArr[remoteIdx] = mergedSetting;
          if (serverResetDetected) {
            recoveryMutations.push({ table: spec.syncTable, record: mergedSetting });
          }
        }
      } else if (serverResetDetected) {
        const localUpdated = String(localRec.updated_at || '');
        const remoteUpdated = String(remoteRec.updated_at || '');
        const localVer = Number(localRec.version || 0);
        const remoteVer = Number(remoteRec.version || 0);
        if (localUpdated > remoteUpdated || localVer > remoteVer) {
          remoteArr[remoteIdx] = localRec;
          recoveryMutations.push({ table: spec.syncTable, record: localRec });
        }
      }
    }

    (merged as unknown as Record<string, unknown>)[spec.bundleKey] = remoteArr;
  }

  return {
    mergedBundle: applyPendingOutboxOverlay(merged, pendingMutations),
    recoveryMutations,
    serverResetDetected,
  };
}

type SyncListener = (snapshot: SyncStatusSnapshot) => void;

export class SyncManager {
  private snapshot: SyncStatusSnapshot = {
    isOnline:
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true,
    isSyncing: false,
    isPolling: false,
    pendingCount: 0,
    pendingMutations: [],
    syncHistory: [],
    lastSyncStatus: 'idle',
    lastSyncAt: null,
    lastProbeAt: null,
    offlineReady: false,
    lastError: null,
    conflicts: [],
  };

  private readonly basePollIntervalMs: number;
  private readonly maxPollIntervalMs: number;
  private readonly probeTimeoutMs: number;
  private readonly healthEndpoint: string;
  private readonly customProbeFn?: () => Promise<boolean>;

  private listeners = new Set<SyncListener>();
  private authToken: string | null = null;
  private callbacks: SyncManagerCallbacks = {};
  private activeFlush: Promise<{ appliedCount: number; conflicts: SyncConflict[] }> | null = null;
  private activeProbe: Promise<boolean> | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveProbeFailures = 0;
  private pollingEnabled = false;
  private initialized = false;
  private boundOnOnline: (() => void) | null = null;
  private boundOnOffline: (() => void) | null = null;
  private boundOnVisibility: (() => void) | null = null;

  constructor(options: SyncManagerOptions = {}) {
    this.basePollIntervalMs = options.basePollIntervalMs ?? 5000;
    this.maxPollIntervalMs = options.maxPollIntervalMs ?? 30000;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 4000;
    this.healthEndpoint = options.healthEndpoint ?? '/api/health';
    this.customProbeFn = options.probeFn;
  }

  init(): () => void {
    this.pollingEnabled = true;

    if (typeof window !== 'undefined' && !this.initialized) {
      this.initialized = true;

      this.boundOnOnline = () => {
        this.consecutiveProbeFailures = 0;
        void this.probeConnectivity();
      };

      this.boundOnOffline = () => {
        const wasOnline = this.snapshot.isOnline;
        this.consecutiveProbeFailures = 0;
        this.updateSnapshot({ isOnline: false });
        if (wasOnline) {
          this.callbacks.onConnectivityChange?.(false);
        }
        this.evaluatePolling();
      };

      this.boundOnVisibility = () => {
        if (document.visibilityState === 'visible') {
          if (!this.snapshot.isOnline || this.hasActionablePending()) {
            this.consecutiveProbeFailures = 0;
            void this.probeConnectivity();
          }
        }
      };

      window.addEventListener('online', this.boundOnOnline);
      window.addEventListener('offline', this.boundOnOffline);
      document.addEventListener('visibilitychange', this.boundOnVisibility);
    }

    if (typeof indexedDB !== 'undefined') {
      void this.refreshFromStorage()
        .then(() => {
          this.evaluatePolling();
          if (!this.snapshot.isOnline || this.hasActionablePending()) {
            void this.probeConnectivity();
          }
        })
        .catch(() => {
          // ignore storage initialization errors in restricted environments
        });
    } else {
      this.evaluatePolling();
    }

    return () => {
      this.pollingEnabled = false;
      this.stopReconnectionPolling();
      if (typeof window !== 'undefined' && this.initialized) {
        if (this.boundOnOnline) window.removeEventListener('online', this.boundOnOnline);
        if (this.boundOnOffline) window.removeEventListener('offline', this.boundOnOffline);
        if (this.boundOnVisibility) document.removeEventListener('visibilitychange', this.boundOnVisibility);
        this.initialized = false;
      }
    };
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): SyncStatusSnapshot {
    return this.snapshot;
  }

  setCallbacks(callbacks: SyncManagerCallbacks): void {
    this.callbacks = callbacks;
  }

  setAuthToken(token: string | null): void {
    const prev = this.authToken;
    this.authToken = token;

    if (!token) {
      this.stopReconnectionPolling();
      this.updateSnapshot({ isSyncing: false, lastError: null, conflicts: [] });
      return;
    }

    if (token === 'local-offline-session') {
      this.stopReconnectionPolling();
      return;
    }

    if (token !== prev && typeof indexedDB !== 'undefined') {
      void this.refreshFromStorage()
        .then((snap) => {
          if (snap.pendingCount > 0) {
            if (this.snapshot.isOnline) {
              void this.selectiveSync({ suppressErrorToast: true, autoTriggered: true });
            } else {
              this.evaluatePolling();
            }
          }
        })
        .catch(() => {
          // ignore
        });
    } else {
      this.evaluatePolling();
    }
  }

  private updateSnapshot(partial: Partial<SyncStatusSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private isRemoteAuthenticated(): boolean {
    return Boolean(this.authToken && this.authToken !== 'local-offline-session');
  }

  private hasActionablePending(): boolean {
    if (!this.isRemoteAuthenticated()) return false;
    const conflictIds = new Set(this.snapshot.conflicts.map((c) => c.mutationId));
    return this.snapshot.pendingMutations.some((m) => !conflictIds.has(m.id));
  }

  private shouldPoll(): boolean {
    if (!this.pollingEnabled) return false;
    if (this.authToken === 'local-offline-session') return false;
    return !this.snapshot.isOnline || this.snapshot.lastError !== null || this.hasActionablePending();
  }

  private computeNextPollDelayMs(): number {
    if (this.snapshot.isOnline && this.hasActionablePending() && this.consecutiveProbeFailures === 0) {
      return this.basePollIntervalMs;
    }
    const exp = Math.min(this.consecutiveProbeFailures, 3);
    return Math.min(this.maxPollIntervalMs, this.basePollIntervalMs * Math.pow(2, exp));
  }

  private evaluatePolling(): void {
    if (!this.shouldPoll()) {
      this.stopReconnectionPolling();
      return;
    }
    if (this.pollTimer) return;

    const delay = this.computeNextPollDelayMs();
    if (!this.snapshot.isPolling) {
      this.updateSnapshot({ isPolling: true });
    }
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.probeConnectivity();
    }, delay);
  }

  stopReconnectionPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.snapshot.isPolling) {
      this.updateSnapshot({ isPolling: false });
    }
  }

  async probeConnectivity(): Promise<boolean> {
    if (this.activeProbe) {
      return this.activeProbe;
    }

    this.activeProbe = this.executeConnectivityProbe().finally(() => {
      this.activeProbe = null;
    });
    return this.activeProbe;
  }

  private async executeConnectivityProbe(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const wasOnline = this.snapshot.isOnline;
      this.consecutiveProbeFailures += 1;
      this.updateSnapshot({ isOnline: false, lastProbeAt: new Date().toISOString() });
      if (wasOnline) {
        this.callbacks.onConnectivityChange?.(false);
      }
      this.evaluatePolling();
      return false;
    }

    let reachable = false;
    try {
      if (this.customProbeFn) {
        reachable = await this.customProbeFn();
      } else if (typeof fetch === 'function') {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), this.probeTimeoutMs) : null;
        try {
          const res = await fetch(resolveApiUrl(this.healthEndpoint), {
            method: 'GET',
            cache: 'no-store',
            signal: controller?.signal,
          });
          const ct = res.headers.get('content-type') || '';
          if (res.ok && ct.includes('application/json')) {
            const payload = (await res.json()) as { ok?: boolean };
            reachable = Boolean(payload?.ok);
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      } else {
        reachable = true;
      }
    } catch {
      reachable = false;
    }

    const nowIso = new Date().toISOString();
    const wasOnline = this.snapshot.isOnline;

    if (reachable) {
      this.consecutiveProbeFailures = 0;
      this.updateSnapshot({
        isOnline: true,
        lastError: null,
        lastProbeAt: nowIso,
      });
      if (!wasOnline) {
        this.callbacks.onConnectivityChange?.(true);
      }

      if (this.isRemoteAuthenticated() && typeof indexedDB !== 'undefined') {
        await this.refreshFromStorage().catch(() => {});
        if (this.hasActionablePending()) {
          await this.selectiveSync({
            suppressErrorToast: false,
            autoTriggered: true,
          });
        }
      }

      this.evaluatePolling();
      return true;
    }

    this.consecutiveProbeFailures += 1;
    this.updateSnapshot({
      isOnline: false,
      lastProbeAt: nowIso,
    });
    if (wasOnline) {
      this.callbacks.onConnectivityChange?.(false);
    }
    this.evaluatePolling();
    return false;
  }

  async refreshFromStorage(): Promise<SyncStatusSnapshot> {
    if (typeof indexedDB === 'undefined') {
      return this.snapshot;
    }
    const [outbox, meta, syncHistory] = await Promise.all([
      getOutboxMutations(),
      getOfflineMeta(),
      getSyncOperationLogs(),
    ]);
    this.updateSnapshot({
      pendingMutations: outbox,
      pendingCount: outbox.length,
      syncHistory,
      lastSyncAt: meta.lastSyncAt,
      offlineReady: meta.offlineReady,
    });
    return this.snapshot;
  }

  private extractRecordLabel(table: string, record: Record<string, unknown>): string {
    const raw =
      record.full_name ||
      record.name ||
      record.title ||
      record.recipient_name ||
      record.date ||
      record.center_id ||
      record.id ||
      'سجل';
    return `${SYNC_TABLE_LABELS[table] || table}: ${String(raw)}`;
  }

  async enqueueMutation(
    table: string,
    op: 'upsert' | 'delete',
    record: Record<string, unknown>,
    baseVersion?: number
  ): Promise<OutboxMutation> {
    if (table === 'users') {
      throw new Error('لا يمكن تعديل حسابات المستخدمين عبر طابور المزامنة المحلي');
    }
    const inferredBaseVersion =
      typeof baseVersion === 'number'
        ? baseVersion
        : Math.max(0, Number(record.version || 1) - 1);

    const mutation = await enqueueOutboxMutation({
      id: `mut-${crypto.randomUUID()}`,
      table,
      op,
      record,
      base_version: inferredBaseVersion,
    });
    const idField = table === 'center_settings' ? 'center_id' : 'id';
    await upsertSyncOperationLog({
      id: mutation.id,
      table,
      op,
      record_id: String(record[idField] || ''),
      label: this.extractRecordLabel(table, record),
      status: 'قيد الانتظار',
      created_at: mutation.created_at,
      updated_at: new Date().toISOString(),
    });
    await this.refreshFromStorage();
    this.evaluatePolling();
    return mutation;
  }

  async enqueueAndSync(
    table: string,
    op: 'upsert' | 'delete',
    record: Record<string, unknown>,
    baseVersion?: number
  ): Promise<OutboxMutation> {
    const mutation = await this.enqueueMutation(table, op, record, baseVersion);
    if (this.snapshot.isOnline && this.isRemoteAuthenticated()) {
      await this.selectiveSync({
        suppressErrorToast: true,
        autoTriggered: true,
      });
    } else {
      this.evaluatePolling();
    }
    return mutation;
  }

  /**
   * Synchronizes ONLY the pending non-conflicted mutations currently stored
   * in IndexedDB outbox, skipping bundle pulls unless changes were actually pushed.
   */
  async selectiveSync(
    options: Omit<FlushOptions, 'selectiveOnly' | 'skipBundleRefreshIfEmpty' | 'forceBundleRefresh'> = {}
  ): Promise<{ appliedCount: number; conflicts: SyncConflict[] }> {
    return this.flush({
      ...options,
      selectiveOnly: true,
      skipBundleRefreshIfEmpty: true,
      forceBundleRefresh: false,
    });
  }

  async flush(options: FlushOptions = {}): Promise<{ appliedCount: number; conflicts: SyncConflict[] }> {
    if (this.activeFlush) {
      return this.activeFlush;
    }

    const browserOnline =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : this.snapshot.isOnline;
    if (!browserOnline && this.snapshot.isOnline) {
      this.updateSnapshot({ isOnline: false });
    }

    if (!this.isRemoteAuthenticated() || !browserOnline) {
      this.evaluatePolling();
      return { appliedCount: 0, conflicts: [] };
    }

    this.activeFlush = this.executeFlush(options).finally(() => {
      this.activeFlush = null;
      this.evaluatePolling();
    });
    return this.activeFlush;
  }

  private async executeFlush(options: FlushOptions): Promise<{ appliedCount: number; conflicts: SyncConflict[] }> {
    const allOutbox = await getOutboxMutations();
    const conflictIds = new Set(this.snapshot.conflicts.map((c) => c.mutationId));
    const batch = options.retryConflicted
      ? allOutbox
      : allOutbox.filter((m) => !conflictIds.has(m.id));

    if (batch.length === 0 && (options.skipBundleRefreshIfEmpty || options.selectiveOnly) && !options.forceBundleRefresh) {
      return { appliedCount: 0, conflicts: [] };
    }

    this.updateSnapshot({ isSyncing: true, lastSyncStatus: 'syncing', lastError: null });
    let appliedIds: string[] = [];
    let appliedCount = 0;
    let newConflicts: SyncConflict[] = [];

    try {
      if (batch.length > 0) {
        const result = await apiFetchJson<{
          appliedIds: string[];
          conflicts: SyncConflict[];
        }>('/api/sync/push', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.authToken}`,
          },
          body: JSON.stringify({
            mutations: batch.map((m) => ({
              id: m.id,
              table: m.table,
              op: m.op,
              record: m.record,
              base_version: m.base_version,
            })),
            device_id: getDeviceId(),
          }),
        });

        appliedIds = result.appliedIds || [];
        appliedCount = appliedIds.length;
        await removeOutboxMutations(appliedIds);
        await markSyncOperationsStatus(appliedIds, 'تمت المزامنة');

        newConflicts = result.conflicts || [];
        if (newConflicts.length > 0) {
          const conflictMap = new Map(newConflicts.map((c) => [c.mutationId, c]));
          const failedErrMap: Record<string, string> = {};
          const failedIds: string[] = [];
          for (const item of batch) {
            const conflict = conflictMap.get(item.id);
            if (conflict) {
              failedIds.push(item.id);
              failedErrMap[item.id] = conflict.reason;
              await updateOutboxMutation({
                ...item,
                attempts: item.attempts + 1,
                last_error: conflict.reason,
              });
            }
          }
          await markSyncOperationsStatus(failedIds, 'فشلت', failedErrMap);
          const mergedConflicts = [
            ...this.snapshot.conflicts.filter((c) => !appliedIds.includes(c.mutationId)),
            ...newConflicts.filter(
              (nc) => !this.snapshot.conflicts.some((existing) => existing.mutationId === nc.mutationId)
            ),
          ];
          this.updateSnapshot({ conflicts: mergedConflicts });
          this.callbacks.onSyncConflicts?.(newConflicts);
        } else {
          if (this.snapshot.conflicts.length > 0 && appliedIds.length > 0) {
            this.updateSnapshot({
              conflicts: this.snapshot.conflicts.filter((c) => !appliedIds.includes(c.mutationId)),
            });
          }
          if (appliedCount > 0) {
            this.callbacks.onSyncSuccess?.(appliedCount);
          }
        }
      }

      if (appliedCount > 0 || (options.forceBundleRefresh && !options.selectiveOnly)) {
        await this.callbacks.onAfterPush?.({
          appliedIds,
          selective: Boolean(options.selectiveOnly),
        });
      }

      await this.refreshFromStorage();
      this.consecutiveProbeFailures = 0;
      const hasConflictsAfter = newConflicts.length > 0 || this.snapshot.conflicts.length > 0;
      this.updateSnapshot({
        isSyncing: false,
        isOnline: true,
        lastError: hasConflictsAfter ? 'توجد تعارضات تتطلب المراجعة' : null,
        lastSyncStatus: hasConflictsAfter ? 'failed' : 'success',
      });
      return { appliedCount, conflicts: newConflicts };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذرت المزامنة حاليًا';
      const isNetworkIssue =
        err instanceof TypeError ||
        (err instanceof ApiClientError && err.isNetworkOrGatewayError) ||
        (typeof navigator !== 'undefined' && navigator.onLine === false);

      if (isNetworkIssue && batch.length > 0) {
        const errMap: Record<string, string> = {};
        for (const item of batch) {
          errMap[item.id] = message;
          await updateOutboxMutation({
            ...item,
            attempts: item.attempts + 1,
            last_error: message,
          });
        }
        await markSyncOperationsStatus(
          batch.map((b) => b.id),
          'فشلت',
          errMap
        );
      }

      const wasOnline = this.snapshot.isOnline;
      const nextOnline = isNetworkIssue
        ? false
        : typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
          ? navigator.onLine
          : this.snapshot.isOnline;
      await this.refreshFromStorage();
      this.updateSnapshot({
        isSyncing: false,
        isOnline: nextOnline,
        lastError: message,
        lastSyncStatus: 'failed',
      });

      if (wasOnline && !nextOnline) {
        this.callbacks.onConnectivityChange?.(false);
      }

      if (!options.suppressErrorToast) {
        this.callbacks.onSyncError?.(message);
      }
      return { appliedCount: 0, conflicts: [] };
    }
  }

  async discardMutation(mutationId: string): Promise<void> {
    await removeOutboxMutations([mutationId]);
    await markSyncOperationsStatus([mutationId], 'فشلت', {
      [mutationId]: 'تم استبعاد التعديل يدويًا من قائمة الانتظار',
    });
    this.updateSnapshot({
      conflicts: this.snapshot.conflicts.filter((c) => c.mutationId !== mutationId),
    });
    await this.refreshFromStorage();
    this.evaluatePolling();
  }

  setConflicts(conflicts: SyncConflict[]): void {
    this.updateSnapshot({ conflicts });
    this.evaluatePolling();
  }

  clearConflicts(): void {
    this.updateSnapshot({ conflicts: [] });
    this.evaluatePolling();
  }
}

export const syncManager = new SyncManager();
