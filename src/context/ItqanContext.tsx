import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  enqueueOutboxMutation,
  getDeviceId,
  getOfflineMeta,
  getOutboxMutations,
  loadBundleFromIdb,
  removeOutboxMutations,
  saveBundleToIdb,
  saveOfflineCredential,
  verifyOfflineLogin,
  type OutboxMutation,
} from '../db/offlineDb.ts';
import { useOnlineStatus } from '../hooks/usePWA.ts';
import type {
  PermissionKey,
  SystemStateBundle,
  UserAccount,
} from '../types/itqan.ts';
import { ApiClientError, apiFetchJson } from '../utils/apiClient.ts';

export type NavSectionId =
  | 'dashboard'
  | 'centers'
  | 'admins'
  | 'students'
  | 'teachers'
  | 'circles'
  | 'attendance'
  | 'recitations'
  | 'progress'
  | 'exams'
  | 'certificates'
  | 'admin_affairs'
  | 'courses'
  | 'activities'
  | 'notifications'
  | 'calendar'
  | 'reports'
  | 'import'
  | 'communication'
  | 'sync_backup'
  | 'audit_logs'
  | 'settings';

export interface ToastItem {
  id: string;
  title: string;
  type: 'success' | 'error' | 'info' | 'warning';
}

interface ItqanContextValue {
  user: UserAccount | null;
  token: string | null;
  bundle: SystemStateBundle | null;
  isOnline: boolean;
  isSyncing: boolean;
  offlineReady: boolean;
  lastSyncAt: string | null;
  pendingMutations: OutboxMutation[];
  syncConflicts: Array<{ mutationId: string; table: string; recordId: string; reason: string }>;
  activeSection: NavSectionId;
  setActiveSection: (s: NavSectionId) => void;
  selectedCenterFilter: string;
  setSelectedCenterFilter: (centerId: string) => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
  fontSize: 'sm' | 'md' | 'lg';
  setFontSize: (s: 'sm' | 'md' | 'lg') => void;
  appLocked: boolean;
  lockApp: () => void;
  unlockApp: (pin: string) => boolean;
  appLockPin: string | null;
  setAppLockPin: (pin: string | null) => void;
  toasts: ToastItem[];
  notifyToast: (title: string, type?: ToastItem['type']) => void;
  hasPermission: (perm: PermissionKey) => boolean;
  login: (nationalId: string, password: string, rememberId?: boolean) => Promise<void>;
  setupSystem: (payload: {
    national_id: string;
    full_name: string;
    password: string;
    phone?: string;
    seed_preview: boolean;
    preview_temp_password?: string;
  }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => void;
  syncNow: () => Promise<void>;
  mutateRecord: <T extends Record<string, unknown>>(
    table: keyof SystemStateBundle | 'center_settings',
    op: 'upsert' | 'delete',
    record: T
  ) => Promise<void>;
  refreshBundleFromServer: (overrideToken?: string) => Promise<void>;
  createOrUpdateUser: (payload: Record<string, unknown>) => Promise<void>;
  logAuditClient: (action: string, entityType: string, entityId: string, afterValue?: string) => Promise<void>;
  activeStudentIdForProfile: string | null;
  setActiveStudentIdForProfile: (id: string | null) => void;
}

const ItqanContext = createContext<ItqanContextValue | null>(null);

const EMPTY_BUNDLE: SystemStateBundle = {
  centers: [],
  users: [],
  students: [],
  teachers: [],
  circles: [],
  attendance_sessions: [],
  attendance_records: [],
  recitations: [],
  memorization_plans: [],
  exams: [],
  exam_results: [],
  certificates: [],
  tasks: [],
  meetings: [],
  decisions: [],
  supervisory_visits: [],
  admin_plans: [],
  courses: [],
  activities: [],
  notifications: [],
  audit_logs: [],
  settings: [],
  server_time: new Date().toISOString(),
};

export const ItqanProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isOnline = useOnlineStatus();
  const [user, setUser] = useState<UserAccount | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [bundle, setBundle] = useState<SystemStateBundle | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [pendingMutations, setPendingMutations] = useState<OutboxMutation[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<
    Array<{ mutationId: string; table: string; recordId: string; reason: string }>
  >([]);
  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [selectedCenterFilter, setSelectedCenterFilter] = useState<string>('all');
  const [activeStudentIdForProfile, setActiveStudentIdForProfile] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('itqan_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [fontSize, setFontSizeState] = useState<'sm' | 'md' | 'lg'>(() => {
    try {
      return (localStorage.getItem('itqan_font_size') as 'sm' | 'md' | 'lg') || 'md';
    } catch {
      return 'md';
    }
  });

  const [appLockPin, setAppLockPinState] = useState<string | null>(() => {
    try {
      return localStorage.getItem('itqan_app_pin');
    } catch {
      return null;
    }
  });
  const [appLocked, setAppLocked] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('itqan_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    const px = fontSize === 'sm' ? '14px' : fontSize === 'lg' ? '17px' : '15.5px';
    document.documentElement.style.fontSize = px;
    try {
      localStorage.setItem('itqan_font_size', fontSize);
    } catch {
      // ignore
    }
  }, [fontSize]);

  const notifyToast = useCallback((title: string, type: ToastItem['type'] = 'success') => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { id, title, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const refreshPendingState = useCallback(async () => {
    const [outbox, meta] = await Promise.all([getOutboxMutations(), getOfflineMeta()]);
    setPendingMutations(outbox);
    setLastSyncAt(meta.lastSyncAt);
    setOfflineReady(meta.offlineReady);
  }, []);

  useEffect(() => {
    refreshPendingState();
  }, [refreshPendingState]);

  const refreshBundleFromServer = useCallback(
    async (overrideToken?: string) => {
      const authToken = overrideToken || token;
      if (!authToken) return;
      try {
        const data = await apiFetchJson<SystemStateBundle>('/api/sync/bundle', {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        setBundle(data);
        await saveBundleToIdb(data);
        await refreshPendingState();
      } catch (err) {
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
          throw new Error('انتهت صلاحية الجلسة');
        }
        throw err instanceof Error ? err : new Error('تعذر تحميل البيانات من الخادم');
      }
    },
    [token, refreshPendingState]
  );

  const syncNow = useCallback(async () => {
    if (!token || !isOnline || isSyncing) return;
    setIsSyncing(true);
    try {
      const outbox = await getOutboxMutations();
      if (outbox.length > 0) {
        const result = await apiFetchJson<{
          appliedIds: string[];
          conflicts: Array<{ mutationId: string; table: string; recordId: string; reason: string }>;
        }>('/api/sync/push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            mutations: outbox.map((m) => ({
              id: m.id,
              table: m.table,
              op: m.op,
              record: m.record,
            })),
            device_id: getDeviceId(),
          }),
        });
        await removeOutboxMutations(result.appliedIds || []);
        if (result.conflicts && result.conflicts.length > 0) {
          setSyncConflicts(result.conflicts);
          notifyToast(`تمت المزامنة مع وجود ${result.conflicts.length} تعارضات للمراجعة`, 'warning');
        } else if (result.appliedIds.length > 0) {
          notifyToast(`تمت مزامنة ${result.appliedIds.length} تعديلات مع الخادم`, 'success');
        }
      }
      await refreshBundleFromServer();
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذرت المزامنة حاليًا', 'error');
    } finally {
      setIsSyncing(false);
    }
  }, [token, isOnline, isSyncing, refreshBundleFromServer, notifyToast]);

  // Auto-sync when connectivity returns
  useEffect(() => {
    if (isOnline && token && pendingMutations.length > 0) {
      syncNow();
    }
  }, [isOnline, token, pendingMutations.length, syncNow]);

  const login = useCallback(
    async (nationalId: string, password: string, rememberId = true) => {
      if (rememberId) {
        try {
          localStorage.setItem('itqan_remembered_nid', nationalId);
        } catch {
          // ignore
        }
      }

      if (isOnline) {
        try {
          const data = await apiFetchJson<{ token: string; user: UserAccount }>('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({
              national_id: nationalId,
              password,
              device_id: getDeviceId(),
            }),
          });
          setToken(data.token);
          setUser(data.user);
          if (data.user.center_id) {
            setSelectedCenterFilter(data.user.center_id);
          }
          await saveOfflineCredential(nationalId, password, data.user, data.token);
          await refreshBundleFromServer(data.token);
          return;
        } catch (err) {
          const isGatewayOrNet =
            err instanceof TypeError ||
            (err instanceof ApiClientError && err.isNetworkOrGatewayError);
          if (isGatewayOrNet) {
            const offlineRes = await verifyOfflineLogin(nationalId, password);
            if (offlineRes) {
              const cached = await loadBundleFromIdb();
              if (!cached) {
                throw new Error('لم يكتمل تجهيز قاعدة البيانات المحلية للعمل دون إنترنت بعد');
              }
              setToken(offlineRes.token);
              setUser(offlineRes.user);
              if (offlineRes.user.center_id) {
                setSelectedCenterFilter(offlineRes.user.center_id);
              }
              setBundle(cached);
              notifyToast('تم تسجيل الدخول محليًا (تعذر الوصول للخادم)', 'info');
              return;
            }
          }
          throw err;
        }
      } else {
        const offlineRes = await verifyOfflineLogin(nationalId, password);
        if (!offlineRes) {
          throw new Error('لا يمكن التحقق من الحساب دون إنترنت. تأكد من تسجيل الدخول بالإنترنت مرة واحدة أولًا أو صحة كلمة المرور.');
        }
        const cached = await loadBundleFromIdb();
        if (!cached) {
          throw new Error('التطبيق غير مهيأ للعمل دون إنترنت بعد. يرجى الاتصال لإتمام التهيئة الأولى.');
        }
        setToken(offlineRes.token);
        setUser(offlineRes.user);
        if (offlineRes.user.center_id) {
          setSelectedCenterFilter(offlineRes.user.center_id);
        }
        setBundle(cached);
        notifyToast('تم الدخول بالوضع المحلي (Offline Mode)', 'info');
      }
    },
    [isOnline, refreshBundleFromServer, notifyToast]
  );

  const setupSystem = useCallback(
    async (payload: {
      national_id: string;
      full_name: string;
      password: string;
      phone?: string;
      seed_preview: boolean;
      preview_temp_password?: string;
    }) => {
      const data = await apiFetchJson<{ token: string; user: UserAccount }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setToken(data.token);
      setUser(data.user);
      await saveOfflineCredential(payload.national_id, payload.password, data.user, data.token);
      await refreshBundleFromServer(data.token);
      notifyToast('تمت تهيئة منصة إتقان وإنشاء حساب مسؤول النظام بنجاح', 'success');
    },
    [refreshBundleFromServer, notifyToast]
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!token) throw new Error('غير مسجل الدخول');
      const data = await apiFetchJson<{ ok: boolean; user: UserAccount }>('/api/auth/change-password', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setUser(data.user);
      await saveOfflineCredential(data.user.national_id, newPassword, data.user, token);
      notifyToast('تم تحديث كلمة المرور بنجاح', 'success');
    },
    [token, notifyToast]
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setBundle(null);
    setActiveSection('dashboard');
    setAppLocked(false);
  }, []);

  const hasPermission = useCallback(
    (perm: PermissionKey) => {
      if (!user) return false;
      if (user.role === 'super_admin') return true;
      return user.permissions.includes(perm);
    },
    [user]
  );

  const mutateRecord = useCallback(
    async <T extends Record<string, unknown>>(
      table: keyof SystemStateBundle | 'center_settings',
      op: 'upsert' | 'delete',
      record: T
    ) => {
      const now = new Date().toISOString();
      const recWithMeta = {
        ...record,
        created_at: (record.created_at as string) || now,
        updated_at: now,
        version: Number(record.version || 0) + 1,
        deleted: op === 'delete' ? 1 : 0,
      };

      // Optimistically update local bundle & IndexedDB
      setBundle((prev) => {
        const base = prev || EMPTY_BUNDLE;
        const bundleKey = (table === 'center_settings' ? 'settings' : table) as keyof SystemStateBundle;
        const currentArr = Array.isArray(base[bundleKey]) ? ([...(base[bundleKey] as unknown[])] as Record<string, unknown>[]) : [];
        const idField = table === 'center_settings' ? 'center_id' : 'id';
        const recKey = recWithMeta[idField];
        const idx = currentArr.findIndex((item) => item[idField] === recKey);

        if (op === 'delete') {
          if (idx >= 0) currentArr.splice(idx, 1);
        } else {
          if (idx >= 0) currentArr[idx] = { ...currentArr[idx], ...recWithMeta };
          else currentArr.unshift(recWithMeta);
        }

        const nextBundle = { ...base, [bundleKey]: currentArr };
        saveBundleToIdb(nextBundle);
        return nextBundle;
      });

      const mutationId = `mut-${crypto.randomUUID()}`;
      await enqueueOutboxMutation({
        id: mutationId,
        table,
        op,
        record: recWithMeta,
      });
      await refreshPendingState();

      if (isOnline && token) {
        try {
          const result = await apiFetchJson<{
            appliedIds: string[];
            conflicts: Array<{ mutationId: string; table: string; recordId: string; reason: string }>;
          }>('/api/sync/push', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              mutations: [{ id: mutationId, table, op, record: recWithMeta }],
              device_id: getDeviceId(),
            }),
          });
          await removeOutboxMutations(result.appliedIds || []);
          if (result.conflicts && result.conflicts.length > 0) {
            setSyncConflicts((prev) => [...prev, ...result.conflicts]);
            notifyToast(result.conflicts[0].reason, 'error');
          }
          await refreshPendingState();
        } catch {
          // Remains queued in outbox for offline sync!
        }
      }
    },
    [isOnline, token, refreshPendingState, notifyToast]
  );

  const createOrUpdateUser = useCallback(
    async (payload: Record<string, unknown>) => {
      if (!token || !isOnline) {
        throw new Error('إنشاء أو تعديل حسابات الدخول يتطلب اتصالًا بالخادم لضمان التشفير الآمن');
      }
      await apiFetchJson('/api/users', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      await refreshBundleFromServer();
    },
    [token, isOnline, refreshBundleFromServer]
  );

  const logAuditClient = useCallback(
    async (action: string, entityType: string, entityId: string, afterValue = '') => {
      if (!isOnline || !token) return;
      try {
        await apiFetchJson('/api/audit', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action,
            entity_type: entityType,
            entity_id: entityId,
            after_value: afterValue,
            device_id: getDeviceId(),
          }),
        });
      } catch {
        // non-blocking
      }
    },
    [isOnline, token]
  );

  const setAppLockPin = useCallback((pin: string | null) => {
    setAppLockPinState(pin);
    try {
      if (pin) localStorage.setItem('itqan_app_pin', pin);
      else localStorage.removeItem('itqan_app_pin');
    } catch {
      // ignore
    }
  }, []);

  const lockApp = useCallback(() => {
    if (appLockPin) setAppLocked(true);
  }, [appLockPin]);

  const unlockApp = useCallback(
    (pin: string) => {
      if (pin === appLockPin) {
        setAppLocked(false);
        return true;
      }
      return false;
    },
    [appLockPin]
  );

  return (
    <ItqanContext.Provider
      value={{
        user,
        token,
        bundle,
        isOnline,
        isSyncing,
        offlineReady,
        lastSyncAt,
        pendingMutations,
        syncConflicts,
        activeSection,
        setActiveSection,
        selectedCenterFilter,
        setSelectedCenterFilter,
        darkMode,
        toggleDarkMode: () => setDarkMode((d) => !d),
        fontSize,
        setFontSize: setFontSizeState,
        appLocked,
        lockApp,
        unlockApp,
        appLockPin,
        setAppLockPin,
        toasts,
        notifyToast,
        hasPermission,
        login,
        setupSystem,
        changePassword,
        logout,
        syncNow,
        mutateRecord,
        refreshBundleFromServer,
        createOrUpdateUser,
        logAuditClient,
        activeStudentIdForProfile,
        setActiveStudentIdForProfile,
      }}
    >
      {children}
    </ItqanContext.Provider>
  );
};

export function useItqan() {
  const ctx = useContext(ItqanContext);
  if (!ctx) throw new Error('useItqan must be used inside ItqanProvider');
  return ctx;
}
