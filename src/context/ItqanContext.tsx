import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { buildLocalOfflineWorkspace } from '../data/offlineBootstrap.ts';
import { computeStudentQuranProgress } from '../data/quranSurahs.ts';
import {
  clearActiveSession,
  getDeviceId,
  getLastServerInstanceId,
  getOutboxMutations,
  loadBundleFromIdb,
  restoreActiveOfflineSession,
  saveActiveSession,
  saveBundleToIdb,
  saveOfflineCredential,
  saveStudentProfilesCache,
  setLastServerInstanceId,
  updateOfflineVaultUserMeta,
  verifyOfflineLogin,
  type CachedStudentProfile,
  type OutboxMutation,
  type SyncOperationLog,
} from '../db/offlineDb.ts';
import {
  mergeBundlesNonDestructive,
  syncManager,
  type SyncConflict,
  type SyncStatusSnapshot,
} from '../services/SyncManager.ts';
import type { PermissionKey, SystemStateBundle, UserAccount } from '../types/itqan.ts';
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

export type SettingsTabId = 'general' | 'center' | 'sync_status' | 'data' | 'privacy';

export interface ReconciliationConflictDetail {
  mutationId: string;
  table: string;
  recordId: string;
  op: 'upsert' | 'delete';
  reason: string;
  localVersion: number;
  remoteVersion: number | null;
  localRecord: Record<string, unknown>;
  remoteRecord: Record<string, unknown> | null;
  status: 'conflict' | 'pending_push';
}

export interface ReconciliationSummary {
  checkedAt: string;
  isOnline: boolean;
  isLocalOnly: boolean;
  pendingCount: number;
  conflictCount: number;
  inSync: boolean;
  items: ReconciliationConflictDetail[];
}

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
  isPolling: boolean;
  offlineReady: boolean;
  isRestoringSession: boolean;
  isLocalOfflineSession: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  lastSyncStatus: 'idle' | 'syncing' | 'success' | 'failed';
  pendingCount: number;
  pendingMutations: OutboxMutation[];
  syncHistory: SyncOperationLog[];
  syncConflicts: SyncConflict[];
  cachedProfilesCount: number;
  activeSection: NavSectionId;
  setActiveSection: (s: NavSectionId) => void;
  settingsTab: SettingsTabId;
  setSettingsTab: (tab: SettingsTabId) => void;
  openSettingsTab: (tab: SettingsTabId) => void;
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
  setupOfflineLocal: (payload: {
    national_id: string;
    full_name: string;
    password: string;
    phone?: string;
    seed_preview: boolean;
  }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => void;
  syncNow: () => Promise<void>;
  discardPendingMutation: (mutationId: string) => Promise<void>;
  reconcileWithServer: () => Promise<ReconciliationSummary>;
  resolveSyncConflict: (mutationId: string, resolution: 'keep_local' | 'accept_remote') => Promise<void>;
  mutateRecord: <T extends object>(
    table: keyof SystemStateBundle | 'center_settings',
    op: 'upsert' | 'delete',
    record: T
  ) => Promise<void>;
  refreshBundleFromServer: (overrideToken?: string) => Promise<void>;
  createOrUpdateUser: (payload: Record<string, unknown>) => Promise<void>;
  toggleUserStatus: (userId: string, status: 'نشط' | 'موقوف', source?: string) => Promise<void>;
  deleteUserAccount: (userId: string) => Promise<void>;
  logAuditClient: (action: string, entityType: string, entityId: string, afterValue?: string) => Promise<void>;
  activeStudentIdForProfile: string | null;
  setActiveStudentIdForProfile: (id: string | null) => void;
  pendingCertificateStudentIds: string[];
  openCertificateStudioForStudents: (studentIds: string[]) => void;
  clearPendingCertificateStudents: () => void;
  knownDocIdsRef: React.MutableRefObject<Set<string>>;
}

const ItqanContext = createContext<ItqanContextValue | null>(null);

const AUTH_TOKEN_STORAGE_KEY = 'itqan_auth_token';

function getStoredAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setStoredAuthToken(nextToken: string | null): void {
  try {
    if (nextToken) {
      localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, nextToken);
    } else {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

export function normalizeNationalId(raw: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const easternIndic = '۰۱۲۳۴۵۶۷۸۹';
  return raw
    .trim()
    .replace(/\s+/g, '')
    .replace(/[٠-٩]/g, (d) => String(arabicIndic.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(easternIndic.indexOf(d)));
}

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
  const [syncSnapshot, setSyncSnapshot] = useState<SyncStatusSnapshot>(() => syncManager.getSnapshot());
  const [user, setUser] = useState<UserAccount | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [bundle, setBundle] = useState<SystemStateBundle | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(true);
  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('general');
  const [cachedProfilesCount, setCachedProfilesCount] = useState<number>(0);
  const [selectedCenterFilter, setSelectedCenterFilter] = useState<string>('all');
  const [activeStudentIdForProfile, setActiveStudentIdForProfile] = useState<string | null>(null);
  const [pendingCertificateStudentIds, setPendingCertificateStudentIds] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const userRef = useRef<UserAccount | null>(null);
  userRef.current = user;
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;
  const bundleRef = useRef<SystemStateBundle | null>(null);
  bundleRef.current = bundle;
  const knownDocIdsRef = useRef<Set<string>>(new Set());
  const isLocalOfflineSession = token === 'local-offline-session';

  const openSettingsTab = useCallback((tab: SettingsTabId) => {
    setSettingsTab(tab);
    setActiveSection('settings');
  }, []);

  const openCertificateStudioForStudents = useCallback((studentIds: string[]) => {
    setPendingCertificateStudentIds(studentIds.filter(Boolean));
    setActiveSection('certificates');
  }, []);

  const clearPendingCertificateStudents = useCallback(() => {
    setPendingCertificateStudentIds([]);
  }, []);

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

  const refreshBundleFromServer = useCallback(async (overrideToken?: string) => {
    const activeToken = overrideToken || tokenRef.current;
    if (!activeToken || activeToken === 'local-offline-session') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const remoteBundle = await apiFetchJson<SystemStateBundle>('/api/sync/bundle', {
      headers: {
        Authorization: `Bearer ${activeToken}`,
      },
    });

    const [localBundle, pending, prevInstanceId] = await Promise.all([
      loadBundleFromIdb().catch(() => null),
      getOutboxMutations().catch(() => []),
      getLastServerInstanceId().catch(() => null),
    ]);

    const { mergedBundle, recoveryMutations } = mergeBundlesNonDestructive(
      localBundle,
      remoteBundle,
      pending,
      prevInstanceId
    );

    if (remoteBundle.db_instance_id) {
      await setLastServerInstanceId(remoteBundle.db_instance_id).catch(() => {});
    }

    bundleRef.current = mergedBundle;
    setBundle(mergedBundle);
    await saveBundleToIdb(mergedBundle).catch(() => {});

    if (remoteBundle.current_user) {
      userRef.current = remoteBundle.current_user;
      setUser(remoteBundle.current_user);
      void updateOfflineVaultUserMeta(remoteBundle.current_user).catch(() => {});
    }

    if (recoveryMutations.length > 0) {
      for (const rec of recoveryMutations) {
        await syncManager.enqueueMutation(rec.table, 'upsert', rec.record).catch(() => {});
      }
      await syncManager.selectiveSync({ suppressErrorToast: true, autoTriggered: true }).catch(() => {});
    }

    await syncManager.refreshFromStorage().catch(() => {});
  }, []);

  useEffect(() => {
    const unsubSync = syncManager.subscribe(setSyncSnapshot);
    const cleanupInit = syncManager.init();
    return () => {
      unsubSync();
      cleanupInit();
    };
  }, []);

  useEffect(() => {
    syncManager.setCallbacks({
      onAfterPush: async () => {
        await refreshBundleFromServer();
      },
      onSyncSuccess: (count) => {
        if (count > 0) {
          notifyToast(`تمت مزامنة ${count} عملية مع قاعدة البيانات المحلية بنجاح`, 'success');
        }
      },
      onSyncConflicts: (conflicts) => {
        if (conflicts.length > 0) {
          notifyToast(`تم رصد ${conflicts.length} تعارضات أثناء المزامنة`, 'warning');
        }
      },
      onSyncError: (msg) => {
        notifyToast(msg, 'warning');
      },
      onConnectivityChange: (online) => {
        if (userRef.current) {
          if (online) {
            notifyToast('عاد الاتصال — جاري المزامنة التلقائية مع قاعدة البيانات المحلية', 'info');
            void refreshBundleFromServer().catch(() => {});
          } else {
            notifyToast('انقطع الاتصال بالخادم المحلي — سيتم الحفظ في IndexedDB والمزامنة تلقائيًا', 'warning');
          }
        }
      },
    });
  }, [notifyToast, refreshBundleFromServer]);

  useEffect(() => {
    syncManager.setAuthToken(token);
  }, [token]);

  const logout = useCallback(() => {
    setStoredAuthToken(null);
    tokenRef.current = null;
    userRef.current = null;
    bundleRef.current = null;
    setToken(null);
    setUser(null);
    setBundle(null);
    setActiveSection('dashboard');
    setAppLocked(false);
    syncManager.setAuthToken(null);
    void clearActiveSession().catch(() => {});
  }, []);

  // Automatically cache enriched student profiles in IndexedDB for offline access
  useEffect(() => {
    if (!bundle || typeof indexedDB === 'undefined') return;
    if (bundle.students.length === 0) {
      setCachedProfilesCount(0);
      return;
    }

    let cancelled = false;
    const nowIso = new Date().toISOString();
    const centerMap = new Map(bundle.centers.map((c) => [c.id, c.name]));
    const circleMap = new Map(bundle.circles.map((c) => [c.id, c.name]));
    const teacherMap = new Map(bundle.teachers.map((t) => [t.id, t.full_name]));
    const examMap = new Map(bundle.exams.map((e) => [e.id, e]));

    const profiles: CachedStudentProfile[] = bundle.students.map((st) => {
      const att = bundle.attendance_records.filter((r) => r.student_id === st.id);
      const recs = bundle.recitations.filter((r) => r.student_id === st.id);
      const prog = computeStudentQuranProgress(recs);
      const results = bundle.exam_results
        .filter((er) => er.student_id === st.id)
        .map((er) => {
          const ex = examMap.get(er.exam_id);
          return { ...er, exam_name: ex?.name, exam_date: ex?.date };
        });
      const certs = bundle.certificates.filter((c) => c.student_id === st.id);
      const plans = bundle.memorization_plans.filter(
        (p) =>
          (p.target_type === 'student' && p.target_id === st.id) ||
          (p.target_type === 'circle' && p.target_id === st.circle_id)
      );

      return {
        student_id: st.id,
        student: st,
        center_name: centerMap.get(st.center_id) || '—',
        circle_name: st.circle_id ? circleMap.get(st.circle_id) || 'غير مسكن' : 'بدون حلقة',
        teacher_name: st.teacher_id ? teacherMap.get(st.teacher_id) || 'غير محدد' : 'غير محدد',
        stats: {
          unique_ayahs: prog.uniqueAyahsMemorized,
          completion_percent: prog.completionPercent,
          completed_surahs_count: prog.completedSurahs.length,
          review_level: prog.reviewLevel,
          attendance_count: att.length,
          recitation_count: recs.length,
        },
        attendance_records: att,
        recitations: recs,
        exam_results: results,
        certificates: certs,
        plans,
        cached_at: nowIso,
      };
    });

    void saveStudentProfilesCache(profiles)
      .then(() => {
        if (!cancelled) {
          setCachedProfilesCount(profiles.length);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [bundle]);

  // Restore session from local token + /api/auth/me or offline IndexedDB fallback
  useEffect(() => {
    let active = true;

    const restoreSession = async () => {
      const savedToken = getStoredAuthToken();

      if (savedToken === 'local-offline-session') {
        try {
          const restored = await restoreActiveOfflineSession();
          if (restored && active) {
            setToken('local-offline-session');
            setUser(restored.user);
            if (restored.user.center_id) setSelectedCenterFilter(restored.user.center_id);
            setBundle(restored.bundle || EMPTY_BUNDLE);
          }
        } catch {
          // ignore
        } finally {
          if (active) setIsRestoringSession(false);
        }
        return;
      }

      if (savedToken && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          const me = await apiFetchJson<{ user: UserAccount }>('/api/auth/me', {
            headers: {
              Authorization: `Bearer ${savedToken}`,
            },
          });
          if (!active) return;

          if (!me?.user || me.user.status !== 'نشط') {
            setStoredAuthToken(null);
            await clearActiveSession().catch(() => {});
            if (me?.user?.status === 'موقوف') {
              notifyToast('هذا الحساب موقوف. يرجى مراجعة الإدارة.', 'warning');
            }
            if (active) setIsRestoringSession(false);
            return;
          }

          const cachedBundle = await loadBundleFromIdb().catch(() => null);
          if (!active) return;

          tokenRef.current = savedToken;
          userRef.current = me.user;
          setToken(savedToken);
          setUser(me.user);
          if (me.user.center_id) setSelectedCenterFilter(me.user.center_id);
          if (cachedBundle && !bundleRef.current) {
            bundleRef.current = cachedBundle;
            setBundle(cachedBundle);
          } else if (!bundleRef.current) {
            bundleRef.current = EMPTY_BUNDLE;
            setBundle(EMPTY_BUNDLE);
          }

          await saveActiveSession(me.user.national_id).catch(() => {});
          await updateOfflineVaultUserMeta(me.user).catch(() => {});
          await refreshBundleFromServer(savedToken).catch(() => {});
          if (active) setIsRestoringSession(false);
          return;
        } catch (err) {
          if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
            setStoredAuthToken(null);
            await clearActiveSession().catch(() => {});
            if (active) setIsRestoringSession(false);
            return;
          }
        }
      }

      try {
        const restored = await restoreActiveOfflineSession();
        if (restored && active) {
          tokenRef.current = restored.token;
          userRef.current = restored.user;
          setToken(restored.token);
          setUser(restored.user);
          if (restored.user.center_id) setSelectedCenterFilter(restored.user.center_id);
          setBundle(restored.bundle || EMPTY_BUNDLE);
        }
      } catch {
        // ignore
      } finally {
        if (active) setIsRestoringSession(false);
      }
    };

    void restoreSession();
    return () => {
      active = false;
    };
  }, [notifyToast, refreshBundleFromServer]);

  const login = useCallback(
    async (nationalId: string, password: string, rememberId = true) => {
      const normNid = normalizeNationalId(nationalId);
      if (rememberId) {
        try {
          localStorage.setItem('itqan_remembered_nid', normNid);
        } catch {
          // ignore
        }
      }

      const tryOfflineFallback = async (reasonToast: string) => {
        const offlineRes = await verifyOfflineLogin(normNid, password);
        if (!offlineRes) {
          throw new Error(
            'لا يمكن التحقق من الحساب دون اتصال بالخادم. تأكد من تسجيل الدخول بالخادم مرة واحدة أولًا أو صحة كلمة المرور.'
          );
        }
        const cached = await loadBundleFromIdb();
        if (!cached) {
          throw new Error('التطبيق غير مهيأ للعمل دون إنترنت بعد.');
        }
        setStoredAuthToken(offlineRes.token);
        tokenRef.current = offlineRes.token;
        userRef.current = offlineRes.user;
        setToken(offlineRes.token);
        setUser(offlineRes.user);
        if (offlineRes.user.center_id) setSelectedCenterFilter(offlineRes.user.center_id);
        setBundle(cached);
        await saveActiveSession(normNid);
        notifyToast(reasonToast, 'info');
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await tryOfflineFallback('تم الدخول بالوضع المحلي (Offline Mode)');
        return;
      }

      try {
        const res = await apiFetchJson<{ token: string; user: UserAccount }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            national_id: normNid,
            password,
            device_id: getDeviceId(),
          }),
        });

        setStoredAuthToken(res.token);
        tokenRef.current = res.token;
        userRef.current = res.user;
        setToken(res.token);
        setUser(res.user);
        if (res.user.center_id) setSelectedCenterFilter(res.user.center_id);

        await saveOfflineCredential(normNid, password, res.user, res.token);
        await saveActiveSession(normNid);
        await refreshBundleFromServer(res.token);
      } catch (err) {
        if (err instanceof TypeError || (err instanceof ApiClientError && err.isNetworkOrGatewayError)) {
          await tryOfflineFallback('تم تسجيل الدخول محليًا (تعذر الوصول للخادم)');
          return;
        }
        throw err instanceof Error ? err : new Error('رقم الهوية أو كلمة المرور غير صحيحة');
      }
    },
    [notifyToast, refreshBundleFromServer]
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
      const normNid = normalizeNationalId(payload.national_id);
      const res = await apiFetchJson<{ token: string; user: UserAccount }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          national_id: normNid,
        }),
      });

      setStoredAuthToken(res.token);
      tokenRef.current = res.token;
      userRef.current = res.user;
      setToken(res.token);
      setUser(res.user);
      await saveOfflineCredential(normNid, payload.password, res.user, res.token);
      await saveActiveSession(normNid);
      await refreshBundleFromServer(res.token);
      notifyToast('تمت تهيئة منصة إتقان وحفظ البيانات في قاعدة البيانات المحلية بنجاح', 'success');
    },
    [notifyToast, refreshBundleFromServer]
  );

  const setupOfflineLocal = useCallback(
    async (payload: {
      national_id: string;
      full_name: string;
      password: string;
      phone?: string;
      seed_preview: boolean;
    }) => {
      const normNid = normalizeNationalId(payload.national_id);
      try {
        localStorage.setItem('itqan_remembered_nid', normNid);
      } catch {
        // ignore
      }
      const existingLocal = await loadBundleFromIdb();
      const existingHasData = Boolean(
        existingLocal &&
          ((existingLocal.centers?.length || 0) > 0 ||
            (existingLocal.students?.length || 0) > 0 ||
            (existingLocal.teachers?.length || 0) > 0 ||
            (existingLocal.certificates?.length || 0) > 0)
      );
      const { user: localUser, bundle: builtBundle } = buildLocalOfflineWorkspace({
        national_id: normNid,
        full_name: payload.full_name,
        phone: payload.phone,
        seed_preview: payload.seed_preview,
      });
      const finalBundle = existingHasData && existingLocal ? existingLocal : builtBundle;
      const localToken = 'local-offline-session';
      setStoredAuthToken(localToken);
      await saveOfflineCredential(normNid, payload.password, localUser, localToken);
      await saveBundleToIdb(finalBundle);
      await saveActiveSession(normNid);
      setToken(localToken);
      setUser(localUser);
      setBundle(finalBundle);
      notifyToast('تم تشغيل المنصة في الوضع المحلي دون إنترنت بنجاح', 'success');
    },
    [notifyToast]
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const currentUser = userRef.current;
      const activeToken = tokenRef.current;
      if (!currentUser || !activeToken) throw new Error('غير مسجل الدخول');

      if (activeToken === 'local-offline-session') {
        await saveOfflineCredential(currentUser.national_id, newPassword, currentUser, activeToken);
        notifyToast('تم تحديث كلمة المرور المحلية بنجاح', 'success');
        return;
      }

      const res = await apiFetchJson<{ ok: boolean; user: UserAccount }>('/api/auth/change-password', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });

      const updated = res.user || { ...currentUser, must_change_password: 0 };
      userRef.current = updated;
      setUser(updated);
      await saveOfflineCredential(updated.national_id, newPassword, updated, activeToken);
      notifyToast('تم تحديث كلمة المرور بنجاح', 'success');
    },
    [notifyToast]
  );

  const hasPermission = useCallback(
    (perm: PermissionKey) => {
      if (!user) return false;
      if (user.role === 'super_admin') return true;
      if (user.role === 'teacher' && perm === 'manage_students') return true;
      return user.permissions.includes(perm);
    },
    [user]
  );

  const mutateRecord = useCallback(
    async <T extends object>(
      table: keyof SystemStateBundle | 'center_settings',
      op: 'upsert' | 'delete',
      record: T
    ) => {
      const now = new Date().toISOString();
      const rawRecord = record as Record<string, unknown>;
      const baseVersion = Number(rawRecord.version || 0);
      const recWithMeta: Record<string, unknown> = {
        ...rawRecord,
        version: baseVersion + 1,
        updated_at: now,
        created_at: rawRecord.created_at || now,
        deleted: op === 'delete' ? 1 : 0,
      };

      const base = bundleRef.current || EMPTY_BUNDLE;
      const bundleKey = (table === 'center_settings' ? 'settings' : table) as keyof SystemStateBundle;
      const currentArr = Array.isArray(base[bundleKey])
        ? ([...(base[bundleKey] as unknown[])] as Record<string, unknown>[])
        : [];
      const idField = table === 'center_settings' ? 'center_id' : 'id';
      const recKey = recWithMeta[idField];
      const idx = currentArr.findIndex((item) => item[idField] === recKey);

      if (op === 'delete') {
        if (idx >= 0) currentArr.splice(idx, 1);
      } else {
        if (idx >= 0) currentArr[idx] = { ...currentArr[idx], ...recWithMeta };
        else currentArr.unshift(recWithMeta);
      }

      let nextBundle: SystemStateBundle = { ...base, [bundleKey]: currentArr };
      if (op === 'delete' && typeof recKey === 'string' && recKey) {
        if (table === 'centers') {
          nextBundle = {
            ...nextBundle,
            circles: (nextBundle.circles || []).filter((c) => c.center_id !== recKey),
            teachers: (nextBundle.teachers || []).filter((t) => t.center_id !== recKey),
            students: (nextBundle.students || []).filter((s) => s.center_id !== recKey),
            attendance_sessions: (nextBundle.attendance_sessions || []).filter((a) => a.center_id !== recKey),
            attendance_records: (nextBundle.attendance_records || []).filter((r) => r.center_id !== recKey),
            recitations: (nextBundle.recitations || []).filter((r) => r.center_id !== recKey),
            memorization_plans: (nextBundle.memorization_plans || []).filter((p) => p.center_id !== recKey),
            exams: (nextBundle.exams || []).filter((e) => e.center_id !== recKey),
            exam_results: (nextBundle.exam_results || []).filter((r) => r.center_id !== recKey),
            certificates: (nextBundle.certificates || []).filter((c) => c.center_id !== recKey),
            tasks: (nextBundle.tasks || []).filter((t) => t.center_id !== recKey),
            meetings: (nextBundle.meetings || []).filter((m) => m.center_id !== recKey),
            decisions: (nextBundle.decisions || []).filter((d) => d.center_id !== recKey),
            supervisory_visits: (nextBundle.supervisory_visits || []).filter((v) => v.center_id !== recKey),
            admin_plans: (nextBundle.admin_plans || []).filter((p) => p.center_id !== recKey),
            courses: (nextBundle.courses || []).filter((c) => c.center_id !== recKey),
            activities: (nextBundle.activities || []).filter((a) => a.center_id !== recKey),
            notifications: (nextBundle.notifications || []).filter((n) => n.center_id !== recKey),
            users: (nextBundle.users || []).filter((u) => u.role === 'super_admin' || u.center_id !== recKey),
            settings: (nextBundle.settings || []).filter((s) => s.center_id !== recKey),
          };
          setSelectedCenterFilter((prev) => (prev === recKey ? 'all' : prev));
        } else if (table === 'students') {
          nextBundle = {
            ...nextBundle,
            attendance_records: (nextBundle.attendance_records || []).filter((r) => r.student_id !== recKey),
            recitations: (nextBundle.recitations || []).filter((r) => r.student_id !== recKey),
            exam_results: (nextBundle.exam_results || []).filter((r) => r.student_id !== recKey),
            certificates: (nextBundle.certificates || []).filter((c) => c.student_id !== recKey),
            memorization_plans: (nextBundle.memorization_plans || []).filter(
              (p) => !(p.target_type === 'student' && p.target_id === recKey)
            ),
          };
        } else if (table === 'teachers') {
          nextBundle = {
            ...nextBundle,
            circles: (nextBundle.circles || []).map((c) => ({
              ...c,
              teacher_id: c.teacher_id === recKey ? null : c.teacher_id,
              substitute_teacher_id: c.substitute_teacher_id === recKey ? null : c.substitute_teacher_id,
            })),
            students: (nextBundle.students || []).map((s) =>
              s.teacher_id === recKey ? { ...s, teacher_id: null } : s
            ),
          };
        } else if (table === 'circles') {
          nextBundle = {
            ...nextBundle,
            students: (nextBundle.students || []).map((s) =>
              s.circle_id === recKey ? { ...s, circle_id: null } : s
            ),
            memorization_plans: (nextBundle.memorization_plans || []).filter(
              (p) => !(p.target_type === 'circle' && p.target_id === recKey)
            ),
          };
        } else if (table === 'exams') {
          nextBundle = {
            ...nextBundle,
            exam_results: (nextBundle.exam_results || []).filter((r) => r.exam_id !== recKey),
          };
        } else if (table === 'attendance_sessions') {
          nextBundle = {
            ...nextBundle,
            attendance_records: (nextBundle.attendance_records || []).filter((r) => r.session_id !== recKey),
          };
        }
      }

      bundleRef.current = nextBundle;
      setBundle(nextBundle);
      await saveBundleToIdb(nextBundle).catch(() => {});

      const actor = userRef.current;
      const activeToken = tokenRef.current;
      if (!actor || !activeToken || activeToken === 'local-offline-session') return;

      await syncManager.enqueueAndSync(String(table), op, recWithMeta, baseVersion);
    },
    []
  );

  const syncNow = useCallback(async () => {
    const activeToken = tokenRef.current;
    if (!activeToken || syncSnapshot.isSyncing) return;
    if (activeToken === 'local-offline-session') {
      notifyToast('أنت تعمل بمساحة محلية مستقلة — يمكنك تصدير نسخة احتياطية مشفرة', 'info');
      return;
    }
    if (!syncSnapshot.isOnline) {
      notifyToast('لا يوجد اتصال بالخادم المحلي حاليًا — ستتم المزامنة تلقائيًا فور عودة الاتصال', 'warning');
      return;
    }
    const result = await syncManager.flush({
      forceBundleRefresh: true,
      retryConflicted: true,
    });
    if (result.conflicts.length === 0) {
      notifyToast('تمت المزامنة والتحقق من جميع السجلات مع قاعدة البيانات المحلية', 'success');
    }
  }, [syncSnapshot.isSyncing, syncSnapshot.isOnline, notifyToast]);

  const discardPendingMutation = useCallback(
    async (mutationId: string) => {
      await syncManager.discardMutation(mutationId);
      notifyToast('تم تجاهل التعديل المحلي المعلق', 'info');
    },
    [notifyToast]
  );

  const reconcileWithServer = useCallback(async (): Promise<ReconciliationSummary> => {
    const checkedAt = new Date().toISOString();
    const pending = await getOutboxMutations().catch(() => []);
    const activeToken = tokenRef.current;
    if (activeToken === 'local-offline-session') {
      return {
        checkedAt,
        isOnline: false,
        isLocalOnly: true,
        pendingCount: 0,
        conflictCount: 0,
        inSync: true,
        items: [],
      };
    }
    if (!syncSnapshot.isOnline) {
      return {
        checkedAt,
        isOnline: false,
        isLocalOnly: false,
        pendingCount: pending.length,
        conflictCount: syncSnapshot.conflicts.length,
        inSync: pending.length === 0 && syncSnapshot.conflicts.length === 0,
        items: pending.map((m) => ({
          mutationId: m.id,
          table: m.table,
          recordId: String(m.record.id || m.record.center_id || ''),
          op: m.op,
          reason: m.last_error || 'في انتظار الاتصال بالخادم المحلي',
          localVersion: Number(m.record.version || 1),
          remoteVersion: null,
          localRecord: m.record,
          remoteRecord: null,
          status: m.last_error ? 'conflict' : 'pending_push',
        })),
      };
    }

    await syncManager.flush({ forceBundleRefresh: true, retryConflicted: true, suppressErrorToast: true });
    const afterPending = await getOutboxMutations().catch(() => []);
    const afterConflicts = syncManager.getSnapshot().conflicts;
    const conflictMap = new Map(afterConflicts.map((c) => [c.mutationId, c]));

    return {
      checkedAt,
      isOnline: true,
      isLocalOnly: false,
      pendingCount: afterPending.length,
      conflictCount: afterConflicts.length,
      inSync: afterPending.length === 0 && afterConflicts.length === 0,
      items: afterPending.map((m) => {
        const conflict = conflictMap.get(m.id);
        return {
          mutationId: m.id,
          table: m.table,
          recordId: String(m.record.id || m.record.center_id || ''),
          op: m.op,
          reason: conflict?.reason || m.last_error || 'قيد المزامنة',
          localVersion: Number(m.record.version || 1),
          remoteVersion: null,
          localRecord: m.record,
          remoteRecord: null,
          status: conflict ? 'conflict' : 'pending_push',
        };
      }),
    };
  }, [syncSnapshot.isOnline, syncSnapshot.conflicts]);

  const resolveSyncConflict = useCallback(
    async (mutationId: string, resolution: 'keep_local' | 'accept_remote') => {
      if (resolution === 'accept_remote') {
        await syncManager.discardMutation(mutationId);
        await refreshBundleFromServer();
        notifyToast('تم اعتماد نسخة قاعدة البيانات المحلية وتجاهل التعديل المعلق', 'info');
        return;
      }

      const pending = await getOutboxMutations().catch(() => []);
      const target = pending.find((m) => m.id === mutationId);
      if (target) {
        await syncManager.discardMutation(mutationId);
        const latestRec = { ...target.record, version: Number(target.record.version || 1) + 1 };
        await syncManager.enqueueMutation(target.table, target.op, latestRec, 0);
      }
      await syncNow();
    },
    [notifyToast, refreshBundleFromServer, syncNow]
  );

  const createOrUpdateUser = useCallback(
    async (payload: Record<string, unknown>) => {
      const actor = userRef.current;
      const activeToken = tokenRef.current;
      if (!actor || !activeToken || !syncSnapshot.isOnline || activeToken === 'local-offline-session') {
        throw new Error('إنشاء أو تعديل حسابات الدخول يتطلب الاتصال بالخادم المحلي لضمان التشفير الآمن');
      }
      await apiFetchJson<{ ok: boolean; id: string }>('/api/users', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({
          ...payload,
          device_id: getDeviceId(),
        }),
      });
      await refreshBundleFromServer();
    },
    [syncSnapshot.isOnline, refreshBundleFromServer]
  );

  const toggleUserStatus = useCallback(
    async (userId: string, status: 'نشط' | 'موقوف', source?: string) => {
      const actor = userRef.current;
      const activeToken = tokenRef.current;
      if (!actor || !activeToken || !syncSnapshot.isOnline || activeToken === 'local-offline-session') {
        throw new Error('تغيير حالة تفعيل الحساب يتطلب الاتصال بالخادم المحلي');
      }
      await apiFetchJson<{ ok: boolean; id: string; status: string }>(
        `/api/users/${encodeURIComponent(userId)}/status`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({
            status,
            source,
            device_id: getDeviceId(),
          }),
        }
      );
      await refreshBundleFromServer();
    },
    [syncSnapshot.isOnline, refreshBundleFromServer]
  );

  const deleteUserAccount = useCallback(
    async (userId: string) => {
      const actor = userRef.current;
      const activeToken = tokenRef.current;
      if (!actor || !activeToken || !syncSnapshot.isOnline || activeToken === 'local-offline-session') {
        throw new Error('حذف حساب الدخول يتطلب الاتصال بالخادم المحلي');
      }
      await apiFetchJson<{ ok: boolean; id: string }>(
        `/api/users/${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${activeToken}`,
            'x-itqan-device': getDeviceId(),
          },
        }
      );
      await refreshBundleFromServer();
    },
    [syncSnapshot.isOnline, refreshBundleFromServer]
  );

  const logAuditClient = useCallback(
    async (action: string, entityType: string, entityId: string, afterValue = '') => {
      const actor = userRef.current;
      const activeToken = tokenRef.current;
      if (!actor) return;

      const now = new Date().toISOString();
      const localEntry = {
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        user_id: actor.id,
        user_name: actor.full_name,
        center_id: actor.center_id || null,
        action,
        entity_type: entityType,
        entity_id: entityId,
        after_value: afterValue,
        device_id: getDeviceId(),
        sync_status: (activeToken && activeToken !== 'local-offline-session' && navigator.onLine
          ? 'متزامن'
          : 'محلي') as 'متزامن' | 'محلي',
        version: 1,
        created_at: now,
        updated_at: now,
      };

      setBundle((prev) => {
        const base = prev || EMPTY_BUNDLE;
        const nextBundle = {
          ...base,
          audit_logs: [localEntry, ...(base.audit_logs || [])],
        };
        void saveBundleToIdb(nextBundle).catch(() => {});
        return nextBundle;
      });

      if (!activeToken || activeToken === 'local-offline-session' || !navigator.onLine) {
        return;
      }

      await apiFetchJson('/api/audit', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({
          action,
          entity_type: entityType,
          entity_id: entityId,
          after_value: afterValue,
          device_id: getDeviceId(),
        }),
      }).catch(() => {});
    },
    []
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
        isOnline: syncSnapshot.isOnline,
        isSyncing: syncSnapshot.isSyncing,
        isPolling: syncSnapshot.isPolling,
        offlineReady: syncSnapshot.offlineReady,
        isRestoringSession,
        isLocalOfflineSession,
        lastSyncAt: syncSnapshot.lastSyncAt,
        lastSyncError: syncSnapshot.lastError,
        lastSyncStatus: syncSnapshot.lastSyncStatus,
        pendingCount: syncSnapshot.pendingCount,
        pendingMutations: syncSnapshot.pendingMutations,
        syncHistory: syncSnapshot.syncHistory,
        syncConflicts: syncSnapshot.conflicts,
        cachedProfilesCount,
        activeSection,
        setActiveSection,
        settingsTab,
        setSettingsTab,
        openSettingsTab,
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
        setupOfflineLocal,
        changePassword,
        logout,
        syncNow,
        discardPendingMutation,
        reconcileWithServer,
        resolveSyncConflict,
        mutateRecord,
        refreshBundleFromServer,
        createOrUpdateUser,
        toggleUserStatus,
        deleteUserAccount,
        logAuditClient,
        activeStudentIdForProfile,
        setActiveStudentIdForProfile,
        pendingCertificateStudentIds,
        openCertificateStudioForStudents,
        clearPendingCertificateStudents,
        knownDocIdsRef,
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
