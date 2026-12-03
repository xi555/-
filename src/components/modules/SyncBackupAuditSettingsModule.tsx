import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  CloudOff,
  Database,
  Download,
  Fingerprint,
  GitCompare,
  History,
  Image as ImageIcon,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  PenTool,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import {
  useItqan,
  type ReconciliationSummary,
} from '../../context/ItqanContext.tsx';
import { clearSyncOperationLogs } from '../../db/offlineDb.ts';
import { SYNC_TABLE_LABELS, syncManager } from '../../services/SyncManager.ts';
import { apiFetchJson } from '../../utils/apiClient.ts';
import type {
  CenterSettings,
  CertificateLogoPosition,
  GradingScaleItem,
  SystemStateBundle,
} from '../../types/itqan.ts';
import { arabicIncludes, formatGregorianDate, formatHijriDate } from '../../utils/arabic.ts';
import {
  DEFAULT_CENTER_LOGO_URL,
  DEFAULT_LOGO_SIZE_PX,
  MAX_LOGO_SIZE_PX,
  MIN_LOGO_SIZE_PX,
  clampLogoSizePx,
  processCertificateImageFile,
  resolveCenterDisplayName,
} from '../../utils/certificateAssets.ts';
import { decryptPayload, encryptPayload, type EncryptedEnvelope } from '../../utils/crypto.ts';
import { triggerBlobDownload } from '../../utils/exportTools.ts';
import { EmptyState, PageHeader } from '../ui/CommonUI.tsx';

// ==========================================
// 1. Sync & Encrypted Backup Center
// ==========================================
export const SyncAndBackupModule: React.FC = () => {
  const {
    user,
    token,
    bundle,
    isOnline,
    isSyncing,
    offlineReady,
    isLocalOfflineSession,
    lastSyncAt,
    lastSyncStatus,
    lastSyncError,
    pendingMutations,
    syncHistory,
    syncConflicts,
    syncNow,
    mutateRecord,
    refreshBundleFromServer,
    logAuditClient,
    notifyToast,
  } = useItqan();

  const [backupScope, setBackupScope] = useState<'full' | 'center'>(user?.role === 'super_admin' ? 'full' : 'center');
  const [backupCenterId, setBackupCenterId] = useState<string>(user?.center_id || bundle?.centers[0]?.id || 'ctr-ajami');
  const [exportPassword, setExportPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreFileData, setRestoreFileData] = useState<EncryptedEnvelope | null>(null);
  const [restorePreview, setRestorePreview] = useState<{
    scope: 'full' | 'center';
    center_id?: string | null;
    payload: Partial<SystemStateBundle>;
    counts: Record<string, number>;
  } | null>(null);
  const [syncExportPwd, setSyncExportPwd] = useState('');
  const [syncImportPwd, setSyncImportPwd] = useState('');
  const [busy, setBusy] = useState(false);

  if (!bundle) return null;

  const filterScopeData = (scope: 'full' | 'center', cid: string) => {
    if (scope === 'full') return bundle;
    const byC = <T extends { center_id?: string | null }>(arr: T[]) => arr.filter((x) => x.center_id === cid);
    return {
      ...bundle,
      centers: bundle.centers.filter((c) => c.id === cid),
      students: byC(bundle.students),
      teachers: byC(bundle.teachers),
      circles: byC(bundle.circles),
      attendance_sessions: byC(bundle.attendance_sessions),
      attendance_records: byC(bundle.attendance_records),
      recitations: byC(bundle.recitations),
      memorization_plans: byC(bundle.memorization_plans),
      exams: byC(bundle.exams),
      exam_results: byC(bundle.exam_results),
      certificates: byC(bundle.certificates),
      tasks: byC(bundle.tasks),
      meetings: byC(bundle.meetings),
      decisions: bundle.decisions.filter((d) => d.center_id === cid),
      supervisory_visits: byC(bundle.supervisory_visits),
      admin_plans: byC(bundle.admin_plans),
      courses: byC(bundle.courses),
      activities: byC(bundle.activities),
      settings: bundle.settings.filter((s) => s.center_id === cid),
    };
  };

  const handleDownloadBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (exportPassword.length < 6) {
      notifyToast('يجب إدخال كلمة مرور لا تقل عن 6 أحرف لتشفير النسخة', 'warning');
      return;
    }
    setBusy(true);
    try {
      const payload = filterScopeData(backupScope, backupCenterId);
      const envelope = await encryptPayload(
        {
          scope: backupScope,
          center_id: backupScope === 'center' ? backupCenterId : null,
          exported_by: user?.full_name,
          payload,
        },
        exportPassword,
        'backup'
      );
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(blob, `itqan-${backupScope}-${dateStr}.itqan-backup`);
      await logAuditClient('إنشاء نسخة احتياطية مشفرة', 'backup', backupScope, `نطاق: ${backupScope}`);
      notifyToast('تم تنزيل النسخة الاحتياطية المشفرة بنجاح');
      setExportPassword('');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as EncryptedEnvelope;
      if (parsed.format !== 'ITQAN_ENC_V1' || parsed.kind !== 'backup') {
        throw new Error('ملف النسخة الاحتياطية غير صالح');
      }
      setRestoreFileData(parsed);
      setRestorePreview(null);
      notifyToast('تم قراءة الملف المشفر. أدخل كلمة المرور لفك التشفير والمعاينة.', 'info');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر قراءة الملف', 'error');
    }
  };

  const handleDecryptRestorePreview = async () => {
    if (!restoreFileData || !restorePassword) return;
    try {
      const decrypted = await decryptPayload<{
        scope: 'full' | 'center';
        center_id?: string | null;
        payload: Partial<SystemStateBundle>;
      }>(restoreFileData, restorePassword);
      const counts: Record<string, number> = {
        'المراكز': decrypted.payload.centers?.length || 0,
        'الطلاب': decrypted.payload.students?.length || 0,
        'المحفظون': decrypted.payload.teachers?.length || 0,
        'الحلقات': decrypted.payload.circles?.length || 0,
        'التسميع': decrypted.payload.recitations?.length || 0,
        'الاختبارات': decrypted.payload.exams?.length || 0,
        'الشهادات': decrypted.payload.certificates?.length || 0,
      };
      setRestorePreview({ ...decrypted, counts });
      notifyToast('تم التحقق من كلمة المرور وسلامة الملف بنجاح');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'فشل فك التشفير', 'error');
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;
    setBusy(true);
    try {
      // Automatic Pre-Restore Safety Snapshot
      const snapshotEnvelope = await encryptPayload(
        { scope: 'full', center_id: null, payload: bundle, reason: 'pre_restore_snapshot' },
        restorePassword,
        'backup'
      );
      triggerBlobDownload(
        new Blob([JSON.stringify(snapshotEnvelope)], { type: 'application/json' }),
        `itqan-pre-restore-snapshot-${new Date().toISOString().slice(0, 10)}.itqan-backup`
      );

      // Apply records through mutateRecord so both local IndexedDB and server stay synchronized
      const p = restorePreview.payload;
      const tablesToApply: Array<keyof SystemStateBundle | 'center_settings'> = [
        'centers',
        'teachers',
        'circles',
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
      for (const tbl of tablesToApply) {
        const list = p[tbl as keyof SystemStateBundle];
        if (Array.isArray(list)) {
          for (const rec of list) {
            await mutateRecord(tbl, 'upsert', rec as unknown as Record<string, unknown>);
          }
        }
      }
      if (Array.isArray(p.settings)) {
        for (const settingRec of p.settings) {
          await mutateRecord('center_settings', 'upsert', settingRec as unknown as Record<string, unknown>);
        }
      }

      await logAuditClient(
        'استعادة نسخة احتياطية مشفرة',
        'backup',
        restorePreview.scope,
        `تمت الاستعادة في قاعدة البيانات المحلية (${restorePreview.scope})`
      );
      if (isOnline && token && token !== 'local-offline-session') {
        await refreshBundleFromServer();
      }

      notifyToast('تم حفظ نسخة أمان تلقائية واستعادة البيانات بنجاح');
      setRestoreFileData(null);
      setRestorePreview(null);
      setRestorePassword('');
    } finally {
      setBusy(false);
    }
  };

  // Device-to-Device Encrypted Sync File (.itqan-sync)
  const handleExportSyncFile = async () => {
    if (syncExportPwd.length < 6) {
      notifyToast('أدخل كلمة مرور من 6 أحرف فأكثر لملف المزامنة', 'warning');
      return;
    }
    const envelope = await encryptPayload(
      {
        mutations: pendingMutations,
        recent_students: bundle.students.slice(0, 100),
        recent_recitations: bundle.recitations.slice(0, 200),
        recent_attendance: bundle.attendance_records.slice(0, 200),
      },
      syncExportPwd,
      'sync'
    );
    triggerBlobDownload(
      new Blob([JSON.stringify(envelope)], { type: 'application/json' }),
      `itqan-sync-${new Date().toISOString().slice(0, 10)}.itqan-sync`
    );
    notifyToast('تم تصدير ملف المزامنة المشفر (.itqan-sync)');
    setSyncExportPwd('');
  };

  const handleImportSyncFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || syncImportPwd.length < 6) {
      notifyToast('أدخل كلمة مرور فك التشفير قبل اختيار ملف المزامنة', 'warning');
      return;
    }
    try {
      const parsed = JSON.parse(await file.text()) as EncryptedEnvelope;
      if (parsed.kind !== 'sync') throw new Error('هذا الملف ليس ملف مزامنة (.itqan-sync)');
      const data = await decryptPayload<{
        mutations?: Array<{ table: keyof SystemStateBundle; op: 'upsert' | 'delete'; record: Record<string, unknown> }>;
      }>(parsed, syncImportPwd);
      let applied = 0;
      for (const m of data.mutations || []) {
        await mutateRecord(m.table, m.op, m.record);
        applied++;
      }
      notifyToast(`تم دمج ${applied} عملية من الجهاز الآخر بنجاح`);
      setSyncImportPwd('');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'فشل استيراد ملف المزامنة', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="مركز المزامنة والنسخ الاحتياطي المشفر"
        subtitle="إدارة العمل دون إنترنت، تبادل ملفات المزامنة بين الأجهزة، والنسخ الاحتياطي المشفر بـ AES-GCM"
      />

      {pendingMutations.length > 0 && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
          <p className="leading-relaxed">
            تنبيه هام: لديك <strong>{pendingMutations.length} تعديلات محلية</strong> لم تتم مزامنتها مع الخادم بعد. لا تقم بمسح بيانات المتصفح قبل إتمام المزامنة أو تصدير نسخة احتياطية مشفرة.
          </p>
        </div>
      )}

      {/* Sync Status Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">حالة المزامنة والقاعدة المحلية</h3>
            <button
              type="button"
              onClick={syncNow}
              disabled={!isOnline || isLocalOfflineSession || isSyncing}
              title={!isOnline || isLocalOfflineSession ? 'يتطلب اتصالًا بالخادم' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-45 ${
                !isOnline || isLocalOfflineSession ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>مزامنة الآن</span>
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">حالة الاتصال والمزامنة</p>
              <p className="font-bold text-slate-900 dark:text-white mt-1">
                {!isOnline
                  ? 'غير متصل بالإنترنت'
                  : lastSyncStatus === 'failed' || syncConflicts.length > 0 || Boolean(lastSyncError)
                    ? 'فشلت المزامنة'
                    : pendingMutations.length > 0
                      ? 'توجد بيانات بانتظار المزامنة'
                      : lastSyncStatus === 'success'
                        ? 'تمت المزامنة بنجاح'
                        : 'متصل بالإنترنت'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">العمليات المعلقة (Sync Queue)</p>
              <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-1">{pendingMutations.length}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">جاهزية العمل دون إنترنت</p>
              <p className="font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                {offlineReady ? 'جاهز محليًا (IndexedDB + SW)' : 'جاري التجهيز'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">آخر وقت مزامنة</p>
              <p className="font-bold text-slate-900 dark:text-white font-mono-num mt-1">
                {lastSyncAt ? lastSyncAt.replace('T', ' ').slice(0, 19) : 'لم تتم بعد'}
              </p>
            </div>
          </div>

          {syncConflicts.length > 0 && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs space-y-1">
              <p className="font-bold text-rose-800 dark:text-rose-300">تعارضات المزامنة ({syncConflicts.length}):</p>
              {syncConflicts.map((c) => (
                <p key={c.mutationId} className="text-rose-700 dark:text-rose-400">
                  {c.table} ({c.recordId}): {c.reason}
                </p>
              ))}
            </div>
          )}

          <div data-testid="sync-history-log" className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                سجل حالة عمليات المزامنة ({syncHistory.length})
              </p>
              {syncHistory.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await clearSyncOperationLogs();
                    await syncManager.refreshFromStorage();
                    notifyToast('تم مسح سجل المزامنة', 'info');
                  }}
                  className="text-[11px] font-semibold text-slate-500 hover:text-rose-600"
                >
                  مسح السجل
                </button>
              )}
            </div>
            {syncHistory.length === 0 ? (
              <p className="text-[11px] text-slate-400 py-2">لا توجد عمليات مزامنة مسجلة حتى الآن.</p>
            ) : (
              <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                {syncHistory.slice(0, 20).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">
                        {SYNC_TABLE_LABELS[entry.table] || entry.table} — {entry.label}
                      </p>
                      <p className="text-[10px] text-slate-500 font-mono-num">
                        {entry.op === 'delete' ? 'حذف' : 'حفظ'} · {entry.updated_at.replace('T', ' ').slice(0, 19)}
                        {entry.error ? ` · ${entry.error}` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                        entry.status === 'تمت المزامنة'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : entry.status === 'فشلت'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Device-to-Device Encrypted Sync File */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">المزامنة عبر ملف بين الأجهزة (.itqan-sync)</h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            عند انقطاع الإنترنت بالكامل، يمكنك تصدير التعديلات المحلية في ملف مشفر ونقلها إلى جهاز آخر.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <label className="block text-xs font-semibold">تصدير ملف مزامنة</label>
              <input
                type="password"
                value={syncExportPwd}
                onChange={(e) => setSyncExportPwd(e.target.value)}
                placeholder="كلمة مرور التشفير"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleExportSyncFile}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#064E3B] py-2 text-xs font-semibold text-white"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير .itqan-sync</span>
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <label className="block text-xs font-semibold">استيراد ملف مزامنة</label>
              <input
                type="password"
                value={syncImportPwd}
                onChange={(e) => setSyncImportPwd(e.target.value)}
                placeholder="كلمة مرور الملف"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              />
              <label className="cursor-pointer w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#064E3B] py-2 text-xs font-semibold text-[#064E3B] dark:text-emerald-400">
                <Upload className="w-3.5 h-3.5" />
                <span>اختيار .itqan-sync</span>
                <input type="file" accept=".itqan-sync,.json" onChange={handleImportSyncFile} className="hidden" />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Encrypted Backup & Restore */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleDownloadBackup} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#064E3B] dark:text-emerald-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">إنشاء نسخة احتياطية مشفرة</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">نطاق النسخة</label>
              <select
                value={backupScope}
                onChange={(e) => setBackupScope(e.target.value as 'full' | 'center')}
                disabled={user?.role !== 'super_admin'}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
              >
                {user?.role === 'super_admin' && <option value="full">نسخة شاملة لجميع المراكز</option>}
                <option value="center">نسخة مركز واحد</option>
              </select>
            </div>
            {backupScope === 'center' && (
              <div>
                <label className="block text-xs font-semibold mb-1">المركز</label>
                <select
                  value={backupCenterId}
                  onChange={(e) => setBackupCenterId(e.target.value)}
                  disabled={user?.role !== 'super_admin'}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  {bundle.centers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">كلمة مرور التشفير (PBKDF2 + AES-GCM)</label>
            <input
              type="password"
              required
              minLength={6}
              value={exportPassword}
              onChange={(e) => setExportPassword(e.target.value)}
              placeholder="6 أحرف فأكثر — احفظها جيدًا"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#064E3B] py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>تنزيل نسخة احتياطية (.itqan-backup)</span>
          </button>
        </form>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-[#C5A059]" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">استعادة نسخة احتياطية</h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            يتحقق النظام من سلامة الملف (SHA-256) وإصدار قاعدة البيانات، ثم يحفظ نسخة أمان تلقائية قبل الاستعادة.
          </p>

          <label className="cursor-pointer w-full inline-flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 py-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
            <Upload className="w-4 h-4" />
            <span>{restoreFileData ? 'تم اختيار ملف — اختر ملفًا آخر' : 'اختيار ملف (.itqan-backup)'}</span>
            <input type="file" accept=".itqan-backup,.json" onChange={handleSelectRestoreFile} className="hidden" />
          </label>

          {restoreFileData && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="password"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder="أدخل كلمة مرور فك التشفير"
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={handleDecryptRestorePreview}
                  className="rounded-xl bg-slate-900 dark:bg-slate-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  تحقق ومعاينة
                </button>
              </div>

              {restorePreview && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>الملف سليم ومتحقق منه ({restorePreview.scope === 'full' ? 'نسخة شاملة' : 'نسخة مركز'})</span>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-700 dark:text-slate-300">
                    {Object.entries(restorePreview.counts).map(([k, v]) => (
                      <span key={k}>
                        {k}: <strong>{v}</strong>
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmRestore}
                    disabled={busy}
                    className="w-full rounded-xl bg-[#064E3B] py-2 text-xs font-semibold text-white"
                  >
                    {busy ? 'جاري الاستعادة...' : 'حفظ نسخة أمان ثم استعادة البيانات'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ==========================================
// 2. Immutable Audit Logs Viewer
// ==========================================
export const AuditLogsModule: React.FC = () => {
  const { bundle, selectedCenterFilter } = useItqan();
  const [search, setSearch] = useState('');
  const [syncFilter, setSyncFilter] = useState<'all' | 'متزامن' | 'محلي'>('all');
  const [entityFilter, setEntityFilter] = useState<'all' | 'user'>('all');

  const centerMap = useMemo(() => new Map((bundle?.centers || []).map((c) => [c.id, c.name])), [bundle?.centers]);

  const logs = useMemo(() => {
    if (!bundle) return [];
    return bundle.audit_logs
      .filter((l) => selectedCenterFilter === 'all' || !l.center_id || l.center_id === selectedCenterFilter)
      .filter((l) => syncFilter === 'all' || l.sync_status === syncFilter)
      .filter((l) => entityFilter === 'all' || l.entity_type === entityFilter)
      .filter(
        (l) =>
          arabicIncludes(l.user_name, search) ||
          arabicIncludes(l.action, search) ||
          arabicIncludes(l.after_value, search) ||
          arabicIncludes(l.entity_type, search) ||
          arabicIncludes(l.device_id, search)
      );
  }, [bundle, selectedCenterFilter, syncFilter, entityFilter, search]);

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="سجل العمليات والمراجعة (Audit Log)"
        subtitle="سجل ثابت غير قابل للتعديل يوثق جميع الإضافات والتعديلات وإدارة الحسابات والتفعيل والتصدير"
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث باسم المستخدم أو العملية أو المصدر أو السجل..."
          className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm"
        />
        <select
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value as 'all' | 'user')}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm"
        >
          <option value="all">كل أنواع السجلات</option>
          <option value="user">سجل الحسابات والتفعيل فقط</option>
        </select>
        <select
          value={syncFilter}
          onChange={(e) => setSyncFilter(e.target.value as 'all' | 'متزامن' | 'محلي')}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm"
        >
          <option value="all">جميع الحالات</option>
          <option value="متزامن">متزامن</option>
          <option value="محلي">محلي</option>
        </select>
      </div>

      {logs.length === 0 ? (
        <EmptyState icon={<History className="w-6 h-6" />} title="لا توجد سجلات مطابقة" description="ستظهر العمليات المسجلة هنا تلقائيًا." />
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-right text-xs sm:text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 text-xs">
              <tr>
                <th className="px-4 py-3 font-semibold">التاريخ والوقت</th>
                <th className="px-4 py-3 font-semibold">المستخدم</th>
                <th className="px-4 py-3 font-semibold">العملية</th>
                <th className="px-4 py-3 font-semibold">التفاصيل</th>
                <th className="px-4 py-3 font-semibold">المركز</th>
                <th className="px-4 py-3 font-semibold">المصدر / الجهاز</th>
                <th className="px-4 py-3 font-semibold">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 font-mono-num text-xs text-slate-500 whitespace-nowrap">
                    {l.created_at.replace('T', ' ').slice(0, 19)}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">{l.user_name}</td>
                  <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">{l.action}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500 max-w-xs truncate">{l.after_value || l.entity_id}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {l.center_id ? centerMap.get(l.center_id) || l.center_id : 'عام'}
                  </td>
                  <td className="px-4 py-2.5 font-mono-num text-xs text-slate-400">{l.device_id}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">{l.sync_status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ==========================================
// 3. Settings & Privacy Policy Module
// ==========================================
export const SettingsModule: React.FC = () => {
  const {
    user,
    token,
    bundle,
    isOnline,
    isSyncing,
    isPolling,
    offlineReady,
    isLocalOfflineSession,
    lastSyncAt,
    lastSyncStatus,
    lastSyncError,
    darkMode,
    toggleDarkMode,
    fontSize,
    setFontSize,
    appLockPin,
    setAppLockPin,
    changePassword,
    mutateRecord,
    setActiveSection,
    settingsTab,
    setSettingsTab,
    pendingMutations,
    syncHistory,
    syncConflicts,
    cachedProfilesCount,
    syncNow,
    reconcileWithServer,
    resolveSyncConflict,
    logout,
    notifyToast,
    cloudAuthUser,
    cloudSyncBusy,
    connectFirebaseCloud,
    disconnectFirebaseCloud,
  } = useItqan();

  const tab = settingsTab;
  const setTab = setSettingsTab;
  const [swReady, setSwReady] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.__itqanSwOfflineReady || navigator.serviceWorker?.controller);
  });
  const [pinDraft, setPinDraft] = useState('');
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [reconciliation, setReconciliation] = useState<ReconciliationSummary | null>(null);

  React.useEffect(() => {
    const onSwReady = () => setSwReady(true);
    window.addEventListener('itqan-sw-offline-ready', onSwReady);
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
      navigator.serviceWorker.ready.then(() => setSwReady(true)).catch(() => {});
    }
    return () => window.removeEventListener('itqan-sw-offline-ready', onSwReady);
  }, []);

  const editableCenterId = user?.role === 'super_admin' ? bundle?.centers[0]?.id || 'ctr-ajami' : user?.center_id || '';
  const [selectedSettingsCenterId, setSelectedSettingsCenterId] = useState<string>(editableCenterId);

  const existingCenterSetting = useMemo<CenterSettings>(() => {
    const centerObj = bundle?.centers.find((c) => c.id === selectedSettingsCenterId);
    const found = bundle?.settings.find((s) => s.center_id === selectedSettingsCenterId);
    const fallbackName = resolveCenterDisplayName(centerObj);
    if (found) {
      return {
        ...found,
        center_display_name: found.center_display_name || fallbackName,
        director_name: found.director_name || centerObj?.director_name || '',
        logo_data_url: found.logo_data_url || '',
        logo_deleted: found.logo_deleted || 0,
        logo_position: found.logo_position || 'top-center',
        logo_size: clampLogoSizePx(found.logo_size),
        stamp_label: found.stamp_label || `ختم ${centerObj?.name || 'المركز'}`,
        signature_data_url: found.signature_data_url || '',
        certificate_templates: found.certificate_templates || [],
      };
    }
    return {
      center_id: selectedSettingsCenterId,
      work_days: ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'],
      default_start_time: '16:00',
      default_end_time: '18:00',
      absence_alert_threshold: 3,
      passing_score: 60,
      grading_scale: [
        { min: 90, max: 100, label: 'ممتاز' },
        { min: 80, max: 89.99, label: 'جيد جدًا' },
        { min: 70, max: 79.99, label: 'جيد' },
        { min: 60, max: 69.99, label: 'مقبول' },
        { min: 0, max: 59.99, label: 'راسب' },
      ] as GradingScaleItem[],
      default_certificate_template: 'emerald_royal' as CenterSettings['default_certificate_template'],
      report_header: 'إتقان | ITQAN — مركز تحفيظ القرآن الكريم',
      hijri_offset: 0,
      center_display_name: fallbackName,
      director_name: centerObj?.director_name || '',
      logo_data_url: '',
      logo_deleted: 0,
      logo_position: 'top-center',
      logo_size: DEFAULT_LOGO_SIZE_PX,
      stamp_label: `ختم ${centerObj?.name || 'المركز'}`,
      signature_data_url: '',
      certificate_templates: [],
    };
  }, [bundle?.settings, bundle?.centers, selectedSettingsCenterId]);

  const [csForm, setCsForm] = useState<CenterSettings>(existingCenterSetting);
  const [stagedLogoUrl, setStagedLogoUrl] = useState<string | null>(null);
  const [logoSizeInput, setLogoSizeInput] = useState<string>(() =>
    String(clampLogoSizePx(existingCenterSetting.logo_size))
  );

  React.useEffect(() => {
    setCsForm(existingCenterSetting);
    setStagedLogoUrl(null);
    setLogoSizeInput(String(clampLogoSizePx(existingCenterSetting.logo_size)));
  }, [existingCenterSetting]);

  React.useEffect(() => {
    setLogoSizeInput(String(clampLogoSizePx(csForm.logo_size)));
  }, [csForm.logo_size]);

  const handleSelectLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const processed = await processCertificateImageFile(file, { maxDim: 640 });
      setStagedLogoUrl(processed);
      notifyToast('تم تحميل الشعار للمعاينة — اضغط «اعتماد وحفظ الشعار» لتفعيله في الشهادات', 'info');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر معالجة صورة الشعار', 'error');
    }
  };

  const handleApproveStagedLogo = async () => {
    if (!stagedLogoUrl) return;
    const nextSettings: CenterSettings = {
      ...csForm,
      logo_size: clampLogoSizePx(csForm.logo_size),
      logo_data_url: stagedLogoUrl,
      logo_deleted: 0,
    };
    setCsForm(nextSettings);
    setStagedLogoUrl(null);
    await mutateRecord('center_settings', 'upsert', nextSettings as unknown as Record<string, unknown>);
    notifyToast('تم اعتماد وحفظ شعار المركز ليظهر تلقائيًا في جميع الشهادات الجديدة');
  };

  const handleDeleteLogo = async () => {
    const nextSettings: CenterSettings = {
      ...csForm,
      logo_data_url: '',
      logo_deleted: 1,
    };
    setCsForm(nextSettings);
    setStagedLogoUrl(null);
    await mutateRecord('center_settings', 'upsert', nextSettings as unknown as Record<string, unknown>);
    notifyToast('تم حذف شعار المركز من الشهادات', 'info');
  };

  const handleRestoreDefaultLogo = async () => {
    const nextSettings: CenterSettings = {
      ...csForm,
      logo_data_url: '',
      logo_deleted: 0,
    };
    setCsForm(nextSettings);
    setStagedLogoUrl(null);
    await mutateRecord('center_settings', 'upsert', nextSettings as unknown as Record<string, unknown>);
    notifyToast('تمت استعادة الشعار الرسمي الافتراضي');
  };

  const handleSelectSignatureFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const processed = await processCertificateImageFile(file, { maxDim: 360 });
      setCsForm((prev) => ({ ...prev, signature_data_url: processed }));
      notifyToast('تم تحميل صورة التوقيع — احفظ إعدادات المركز لاعتمادها', 'info');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر معالجة صورة التوقيع', 'error');
    }
  };

  const handleSavePin = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinDraft.length < 4) {
      notifyToast('رمز القفل يجب أن يكون 4 أرقام على الأقل', 'warning');
      return;
    }
    setAppLockPin(pinDraft);
    setPinDraft('');
    notifyToast('تم تفعيل قفل التطبيق السريع');
  };

  const handleEnableBiometric = async () => {
    if (!window.PublicKeyCredential || !user) {
      notifyToast('المتصفح أو الجهاز لا يدعم المصادقة الحيوية WebAuthn', 'warning');
      return;
    }
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userIdBytes = new TextEncoder().encode(user.id);
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'إتقان | ITQAN' },
          user: {
            id: userIdBytes,
            name: user.national_id,
            displayName: user.full_name,
          },
          pubKeyCredParams: [{ alg: -7, type: 'public-key' }, { alg: -257, type: 'public-key' }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (cred && token && token !== 'local-offline-session') {
        await apiFetchJson('/api/auth/webauthn/register', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ credential_id: cred.id }),
        });
        localStorage.setItem('itqan_biometric_nid', user.national_id);
        notifyToast('تم ربط البصمة بحسابك على هذا الجهاز بنجاح');
      }
    } catch {
      notifyToast('لم يكتمل تسجيل البصمة على هذا الجهاز', 'warning');
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await changePassword(currPwd, newPwd);
      setCurrPwd('');
      setNewPwd('');
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور', 'error');
    }
  };

  const handleSaveCenterSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: CenterSettings = {
      ...csForm,
      logo_size: clampLogoSizePx(csForm.logo_size),
    };
    setCsForm(payload);
    await mutateRecord('center_settings', 'upsert', payload as unknown as Record<string, unknown>);
    notifyToast('تم حفظ إعدادات المركز بنجاح');
  };

  const DAYS = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
  const canEditCenter = user?.role === 'super_admin' || user?.role === 'admin';
  const serverUnavailable = !isOnline || isLocalOfflineSession;

  const handleRunReconciliation = async () => {
    setReconciling(true);
    try {
      const result = await reconcileWithServer();
      setReconciliation(result);
      if (result.isLocalOnly) {
        notifyToast('أنت تعمل بمساحة محلية مستقلة — لا يوجد خادم بعيد للمقارنة معه', 'info');
      } else if (!result.isOnline) {
        notifyToast('تعذر الاتصال بالخادم — تم عرض حالة الطابور المحلي فقط', 'warning');
      } else if (result.conflictCount > 0) {
        notifyToast(`تم رصد ${result.conflictCount} تعارضات بين القاعدة المحلية والخادم`, 'warning');
      } else if (result.pendingCount > 0) {
        notifyToast(`تم الفحص: ${result.pendingCount} تعديلات معلقة جاهزة للمزامنة دون تعارض`, 'info');
      } else {
        notifyToast('تمت التسوية بنجاح — القاعدة المحلية متطابقة تمامًا مع الخادم', 'success');
      }
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر فحص حالة المزامنة حاليًا', 'error');
    } finally {
      setReconciling(false);
    }
  };

  const handleResolveItem = async (mutationId: string, resolution: 'keep_local' | 'accept_remote') => {
    setResolvingId(mutationId);
    try {
      await resolveSyncConflict(mutationId, resolution);
      const updated = await reconcileWithServer();
      setReconciliation(updated);
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر تنفيذ تسوية التعارض', 'error');
    } finally {
      setResolvingId(null);
    }
  };

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader title="الإعدادات والتخصيص والخصوصية" subtitle="تخصيص المظهر والأمان وحالة المزامنة وتسوية التعارضات وإعدادات المركز" />

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'general', label: 'الإعدادات العامة والأمان' },
          ...(canEditCenter ? [{ id: 'center', label: 'إعدادات المركز والشعار والشهادات' }] : []),
          {
            id: 'sync_status',
            label:
              syncConflicts.length > 0
                ? `حالة المزامنة (${syncConflicts.length} تعارض)`
                : pendingMutations.length > 0
                ? `حالة المزامنة (${pendingMutations.length})`
                : 'حالة المزامنة (Sync Status)',
          },
          { id: 'data', label: 'البيانات والتخزين' },
          { id: 'privacy', label: 'سياسة الخصوصية وحماية القُصّر' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              tab === t.id ? 'bg-[#064E3B] text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'general' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">المظهر وحجم الخط</h3>
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-700 dark:text-slate-300">الوضع الليلي / النهاري</span>
              <button
                type="button"
                onClick={toggleDarkMode}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
              >
                {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                <span>{darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">حجم الخط في المنصة</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'sm', label: 'صغير' },
                  { id: 'md', label: 'متوسط' },
                  { id: 'lg', label: 'كبير' },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setFontSize(s.id as 'sm' | 'md' | 'lg')}
                    className={`rounded-xl py-2 text-xs font-semibold border ${
                      fontSize === s.id
                        ? 'border-[#064E3B] bg-[#064E3B] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">قفل التطبيق السريع (PIN) والبصمة</h4>
              <form onSubmit={handleSavePin} className="flex gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  placeholder="أدخل رمز PIN من 4 أرقام فأكثر"
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
                <button type="submit" className="rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white">
                  <Lock className="w-4 h-4 inline ml-1" />
                  تفعيل
                </button>
                {appLockPin && (
                  <button
                    type="button"
                    onClick={() => {
                      setAppLockPin(null);
                      notifyToast('تم إلغاء قفل PIN');
                    }}
                    className="rounded-xl border border-rose-200 text-rose-600 px-3 py-2 text-xs font-semibold"
                  >
                    إلغاء
                  </button>
                )}
              </form>

              <button
                type="button"
                onClick={handleEnableBiometric}
                disabled={serverUnavailable}
                title={serverUnavailable ? 'ربط البصمة بالخادم يتطلب اتصالًا بالإنترنت' : undefined}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 ${
                  serverUnavailable ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                <Fingerprint className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
                <span>
                  تفعيل وتسجيل الدخول بالبصمة على هذا الجهاز
                  {serverUnavailable ? ' (يتطلب اتصالًا بالخادم)' : ''}
                </span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#064E3B] dark:text-emerald-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">تغيير كلمة المرور والحساب</h3>
              </div>
              {!isOnline && !isLocalOfflineSession && (
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">يتطلب اتصالًا بالخادم</span>
              )}
            </div>
            <form
              onSubmit={handlePasswordUpdate}
              className={`space-y-3 ${!isOnline && !isLocalOfflineSession ? 'opacity-50 pointer-events-none' : ''}`}
            >
              <input
                type="password"
                required
                value={currPwd}
                onChange={(e) => setCurrPwd(e.target.value)}
                placeholder="كلمة المرور الحالية"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="كلمة المرور الجديدة (6 أحرف فأكثر)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm"
              />
              <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-sm font-semibold text-white">
                تحديث كلمة المرور
              </button>
            </form>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-xs text-slate-500">
                المستخدم الحالي: <strong className="text-slate-900 dark:text-white">{user?.full_name}</strong>
              </div>
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'center' && canEditCenter && (
        <div className="space-y-6">
          {/* Center Logo & Certificate Identity Management */}
          <div
            data-testid="center-logo-management-card"
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ImageIcon className="w-5 h-5 text-[#064E3B] dark:text-emerald-400" />
                  <span>إدارة شعار المركز وهوية الشهادات</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  يُحفظ الشعار بشكل دائم في قاعدة البيانات ليظهر تلقائيًا كجزء أساسي في جميع الشهادات الصادرة.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSection('certificates')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5A059] bg-[#C5A059]/10 px-3.5 py-2 text-xs font-bold text-[#7C5A1E] dark:text-[#E5C785] hover:bg-[#C5A059]/20"
              >
                <Award className="w-4 h-4 text-[#C5A059]" />
                <span>فتح استوديو الشهادات</span>
              </button>
            </div>

            {user?.role === 'super_admin' && (
              <div className="max-w-xs">
                <label className="block text-xs font-semibold mb-1">اختر المركز لإدارة شعاره وإعداداته</label>
                <select
                  value={selectedSettingsCenterId}
                  onChange={(e) => setSelectedSettingsCenterId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                >
                  {bundle.centers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Upload / Preview / Replace / Delete */}
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#FAF8F2] dark:bg-slate-800/60 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {stagedLogoUrl ? 'معاينة الشعار الجديد قبل الاعتماد' : 'الشعار المعتمد حاليًا للشهادات'}
                    </span>
                    <span className="text-[11px] font-semibold text-[#064E3B] dark:text-emerald-400">
                      {stagedLogoUrl
                        ? 'بانتظار الاعتماد'
                        : csForm.logo_deleted === 1
                        ? 'محذوف (بدون شعار)'
                        : csForm.logo_data_url
                        ? 'شعار مخصص محفوظ'
                        : 'الشعار الرسمي الافتراضي'}
                    </span>
                  </div>

                  {/* Mini A4 Landscape header preview */}
                  <div
                    className="rounded-xl border-2 border-[#064E3B]/30 bg-[#FAF8F2] p-4 min-h-[164px] flex items-center"
                    style={{
                      justifyContent:
                        csForm.logo_position === 'top-right'
                          ? 'flex-start'
                          : csForm.logo_position === 'top-left'
                          ? 'flex-end'
                          : 'center',
                    }}
                  >
                    {stagedLogoUrl || (csForm.logo_deleted !== 1 && (csForm.logo_data_url || DEFAULT_CENTER_LOGO_URL)) ? (
                      <img
                        src={stagedLogoUrl || csForm.logo_data_url || DEFAULT_CENTER_LOGO_URL}
                        alt="معاينة شعار المركز"
                        style={{
                          height: `${Math.round(
                            38 +
                              ((clampLogoSizePx(csForm.logo_size) - MIN_LOGO_SIZE_PX) /
                                (MAX_LOGO_SIZE_PX - MIN_LOGO_SIZE_PX)) *
                                102
                          )}px`,
                          width: 'auto',
                        }}
                        className="object-contain rounded-lg transition-all duration-150"
                      />
                    ) : (
                      <p className="text-xs text-slate-400 mx-auto">لا يوجد شعار معروض حاليًا</p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{csForm.logo_data_url ? 'استبدال الشعار' : 'رفع شعار من الجهاز'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleSelectLogoFile}
                        className="hidden"
                        data-testid="center-logo-file-input"
                      />
                    </label>

                    {stagedLogoUrl && (
                      <>
                        <button
                          type="button"
                          onClick={handleApproveStagedLogo}
                          data-testid="approve-center-logo-btn"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#C5A059] px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#b89149]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>اعتماد وحفظ الشعار</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setStagedLogoUrl(null)}
                          className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold"
                        >
                          إلغاء المعاينة
                        </button>
                      </>
                    )}

                    {csForm.logo_deleted !== 1 && (
                      <button
                        type="button"
                        onClick={handleDeleteLogo}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف الشعار</span>
                      </button>
                    )}

                    {(csForm.logo_deleted === 1 || csForm.logo_data_url) && (
                      <button
                        type="button"
                        onClick={handleRestoreDefaultLogo}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>استعادة الشعار الافتراضي</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Position & Size */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">موضع الشعار داخل الشهادة</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'top-right', label: 'أعلى اليمين' },
                          { id: 'top-center', label: 'أعلى المنتصف' },
                          { id: 'top-left', label: 'أعلى اليسار' },
                        ] as Array<{ id: CertificateLogoPosition; label: string }>
                      ).map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() => setCsForm((prev) => ({ ...prev, logo_position: pos.id }))}
                          className={`rounded-xl py-2 text-xs font-semibold border transition-colors ${
                            (csForm.logo_position || 'top-center') === pos.id
                              ? 'border-[#064E3B] bg-[#064E3B] text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <label className="font-semibold">
                        حجم الشعار في الشهادة ({MIN_LOGO_SIZE_PX} - {MAX_LOGO_SIZE_PX} بكسل)
                      </label>
                      <span className="font-mono-num font-bold text-[#064E3B] dark:text-emerald-400">
                        {clampLogoSizePx(csForm.logo_size)} px
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        { label: 'صغير (100)', value: 100 },
                        { label: 'متوسط (200)', value: 200 },
                        { label: 'كبير (350)', value: 350 },
                        { label: 'أقصى (500)', value: 500 },
                      ].map((sz) => (
                        <button
                          key={sz.value}
                          type="button"
                          onClick={() => setCsForm((prev) => ({ ...prev, logo_size: sz.value }))}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold border ${
                            clampLogoSizePx(csForm.logo_size) === sz.value
                              ? 'border-[#C5A059] bg-[#C5A059]/20 text-slate-900 dark:text-white'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <input
                        type="range"
                        min={MIN_LOGO_SIZE_PX}
                        max={MAX_LOGO_SIZE_PX}
                        step={5}
                        data-testid="settings-logo-size-slider"
                        value={clampLogoSizePx(csForm.logo_size)}
                        onChange={(e) =>
                          setCsForm((prev) => ({ ...prev, logo_size: clampLogoSizePx(Number(e.target.value)) }))
                        }
                        className="flex-1 accent-[#064E3B]"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="number"
                          min={MIN_LOGO_SIZE_PX}
                          max={MAX_LOGO_SIZE_PX}
                          step={5}
                          data-testid="settings-logo-size-input"
                          value={logoSizeInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLogoSizeInput(val);
                            const raw = Number(val);
                            if (val !== '' && Number.isFinite(raw) && raw >= MIN_LOGO_SIZE_PX && raw <= MAX_LOGO_SIZE_PX) {
                              setCsForm((prev) => ({
                                ...prev,
                                logo_size: Math.round(raw),
                              }));
                            }
                          }}
                          onBlur={() => {
                            const clamped = clampLogoSizePx(Number(logoSizeInput));
                            setLogoSizeInput(String(clamped));
                            setCsForm((prev) => ({ ...prev, logo_size: clamped }));
                          }}
                          className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-center font-mono-num text-xs font-bold"
                        />
                        <span className="text-[11px] text-slate-500">px</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Center Name, Director, Stamp, Signature & Saved Templates */}
              <div className="lg:col-span-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold mb-1">اسم المركز الرسمي المعتمد في الشهادات</label>
                  <input
                    type="text"
                    value={csForm.center_display_name || ''}
                    onChange={(e) => setCsForm((prev) => ({ ...prev, center_display_name: e.target.value }))}
                    placeholder="مركز العجمي القديم لتعليم وتحفيظ القرآن الكريم والسنة النبوية"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">اسم المدير أو المسؤول الافتراضي</label>
                    <input
                      type="text"
                      value={csForm.director_name || ''}
                      onChange={(e) => setCsForm((prev) => ({ ...prev, director_name: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">نص ختم المركز</label>
                    <input
                      type="text"
                      value={csForm.stamp_label || ''}
                      onChange={(e) => setCsForm((prev) => ({ ...prev, stamp_label: e.target.value }))}
                      placeholder="ختم مركز العجمي القديم"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                {/* Director Signature Upload */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold flex items-center gap-1.5">
                      <PenTool className="w-3.5 h-3.5 text-[#C5A059]" />
                      <span>صورة التوقيع الإلكتروني للمدير (اختياري)</span>
                    </span>
                    {csForm.signature_data_url && (
                      <button
                        type="button"
                        onClick={() => setCsForm((prev) => ({ ...prev, signature_data_url: '' }))}
                        className="text-[11px] font-semibold text-rose-600 hover:underline"
                      >
                        مسح التوقيع
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">
                      <Upload className="w-3.5 h-3.5" />
                      <span>رفع صورة التوقيع</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleSelectSignatureFile}
                        className="hidden"
                      />
                    </label>
                    {csForm.signature_data_url && (
                      <img
                        src={csForm.signature_data_url}
                        alt="توقيع المدير"
                        className="h-10 object-contain rounded bg-white px-2 border border-slate-200"
                      />
                    )}
                  </div>
                </div>

                {/* Saved Templates List */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      القوالب المحفوظة للمركز ({(csForm.certificate_templates || []).length})
                    </span>
                    <span className="text-[11px] text-slate-500">يتم إنشاؤها وتعديلها من استوديو الشهادات</span>
                  </div>
                  {(csForm.certificate_templates || []).length === 0 ? (
                    <p className="text-xs text-slate-500">
                      لم تُحفظ قوالب مخصصة بعد. يمكنك تصميم وحفظ أي قالب من استوديو الشهادات ليظهر هنا دائمًا.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto">
                      {(csForm.certificate_templates || []).map((tpl) => (
                        <div key={tpl.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-white truncate">{tpl.name}</p>
                            <p className="text-[11px] text-slate-500 truncate">{tpl.type} · {tpl.title}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setCsForm((prev) => ({
                                ...prev,
                                certificate_templates: (prev.certificate_templates || []).filter((x) => x.id !== tpl.id),
                              }))
                            }
                            className="text-rose-600 hover:underline shrink-0 font-semibold"
                          >
                            حذف
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <form onSubmit={handleSaveCenterSettings} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">الدوام والتقويم ومعايير الدرجات</h3>
            <div>
              <label className="block text-xs font-semibold mb-2">أيام العمل الرسمية للمركز</label>
              <div className="flex flex-wrap gap-2">
                {DAYS.map((day) => {
                  const active = csForm.work_days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() =>
                        setCsForm({
                          ...csForm,
                          work_days: active ? csForm.work_days.filter((d) => d !== day) : [...csForm.work_days, day],
                        })
                      }
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold border ${
                        active ? 'border-[#064E3B] bg-[#064E3B] text-white' : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1">بداية الدوام الافتراضية</label>
                <input
                  type="time"
                  value={csForm.default_start_time}
                  onChange={(e) => setCsForm({ ...csForm, default_start_time: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">نهاية الدوام الافتراضية</label>
                <input
                  type="time"
                  value={csForm.default_end_time}
                  onChange={(e) => setCsForm({ ...csForm, default_end_time: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">حد تنبيه الغياب (أيام)</label>
                <input
                  type="number"
                  min={1}
                  value={csForm.absence_alert_threshold}
                  onChange={(e) => setCsForm({ ...csForm, absence_alert_threshold: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">درجة النجاح المعتمدة (%)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={csForm.passing_score}
                  onChange={(e) => setCsForm({ ...csForm, passing_score: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">ترويسة التقارير الرسمية</label>
                <input
                  type="text"
                  value={csForm.report_header}
                  onChange={(e) => setCsForm({ ...csForm, report_header: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">تعديل التقويم الهجري (أيام)</label>
                <input
                  type="number"
                  min={-3}
                  max={3}
                  value={csForm.hijri_offset}
                  onChange={(e) => setCsForm({ ...csForm, hijri_offset: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-mono-num"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  معاينة اليوم: {formatHijriDate(new Date(), csForm.hijri_offset)} · {formatGregorianDate(new Date())}
                </p>
              </div>
            </div>

            <button
              type="submit"
              data-testid="save-center-settings-btn"
              className="rounded-xl bg-[#064E3B] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e]"
            >
              حفظ إعدادات المركز والشعار والهوية
            </button>
          </form>
        </div>
      )}

      {tab === 'sync_status' && (
        <div data-testid="sync-status-panel" className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <GitCompare className="w-5 h-5 text-[#064E3B] dark:text-emerald-400" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    لوحة حالة المزامنة وتسوية التعارضات (Sync Status & Reconciliation)
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  مقارنة حالة قاعدة البيانات المحلية في IndexedDB مع قاعدة الخادم البعيدة ومعالجة أي تعارض في الإصدارات.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRunReconciliation}
                  disabled={reconciling || isSyncing}
                  data-testid="trigger-reconcile-btn"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
                >
                  <GitCompare className={`w-4 h-4 ${reconciling ? 'animate-pulse' : ''}`} />
                  <span>{reconciling ? 'جاري الفحص والمطابقة...' : 'فحص وتسوية الحالة الآن'}</span>
                </button>
                <button
                  type="button"
                  onClick={syncNow}
                  disabled={serverUnavailable || isSyncing}
                  title={serverUnavailable ? 'يتطلب اتصالًا بالخادم' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 ${
                    serverUnavailable ? 'cursor-not-allowed' : ''
                  }`}
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>دفع المعلق الآن</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3.5">
                <p className="text-slate-500 dark:text-slate-400">حالة الاتصال والمزامنة</p>
                <p className="mt-1 font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                  {!isOnline ? (
                    <>
                      <CloudOff className="w-4 h-4 text-amber-600" />
                      <span>{isPolling ? 'غير متصل بالإنترنت (فحص تلقائي)' : 'غير متصل بالإنترنت'}</span>
                    </>
                  ) : lastSyncStatus === 'failed' || syncConflicts.length > 0 || Boolean(lastSyncError) ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                      <span>فشلت المزامنة</span>
                    </>
                  ) : pendingMutations.length > 0 ? (
                    <>
                      <RefreshCw className="w-4 h-4 text-amber-600" />
                      <span>توجد بيانات بانتظار المزامنة</span>
                    </>
                  ) : lastSyncStatus === 'success' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>تمت المزامنة بنجاح</span>
                    </>
                  ) : (
                    <>
                      <Wifi className="w-4 h-4 text-emerald-600" />
                      <span>متصل بالإنترنت</span>
                    </>
                  )}
                </p>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3.5">
                <p className="text-slate-500 dark:text-slate-400">طابور IndexedDB المعلق</p>
                <p className="mt-1 text-lg font-bold font-mono-num tabular-nums text-slate-900 dark:text-white">
                  {pendingMutations.length}
                </p>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3.5">
                <p className="text-slate-500 dark:text-slate-400">تعارضات مكتشفة</p>
                <p
                  className={`mt-1 text-lg font-bold font-mono-num tabular-nums ${
                    syncConflicts.length > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {syncConflicts.length}
                </p>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3.5">
                <p className="text-slate-500 dark:text-slate-400">ملفات الطلاب المخبأة</p>
                <p className="mt-1 text-lg font-bold font-mono-num tabular-nums text-slate-900 dark:text-white">
                  {cachedProfilesCount}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
              <span>
                جاهزية الكاش والعمل دون إنترنت:{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {swReady && offlineReady ? 'نشط (Service Worker + IndexedDB v3)' : offlineReady ? 'IndexedDB جاهز' : 'قيد التهيئة'}
                </strong>
              </span>
              <span className="font-mono-num">
                آخر مزامنة: {lastSyncAt ? lastSyncAt.replace('T', ' ').slice(0, 19) : 'محلي بالكامل'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <p className="font-bold text-slate-900 dark:text-white">
                  الربط الاحتياطي مع سحابة Firebase Firestore
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {cloudAuthUser
                    ? `متصل بالحساب السحابي: ${cloudAuthUser.email || cloudAuthUser.uid}`
                    : 'اربط حساب Google لتفعيل النسخ السحابي المباشر على Firestore إلى جانب الخادم المركزي.'}
                </p>
              </div>
              {cloudAuthUser ? (
                <button
                  type="button"
                  disabled={cloudSyncBusy}
                  onClick={() => void disconnectFirebaseCloud()}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  فصل الربط السحابي
                </button>
              ) : (
                <button
                  type="button"
                  disabled={cloudSyncBusy || !isOnline}
                  onClick={() => void connectFirebaseCloud()}
                  className="rounded-xl bg-[#064E3B] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
                >
                  {cloudSyncBusy ? 'جاري الربط...' : 'ربط حساب Google (Firebase)'}
                </button>
              )}
            </div>

            {lastSyncError && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>فشلت المزامنة: {lastSyncError}</span>
              </div>
            )}

            <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  سجل حالة كل عملية ({syncHistory.length})
                </p>
                {syncHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await clearSyncOperationLogs();
                      await syncManager.refreshFromStorage();
                      notifyToast('تم مسح سجل عمليات المزامنة', 'info');
                    }}
                    className="text-[11px] font-semibold text-slate-500 hover:text-rose-600"
                  >
                    مسح السجل
                  </button>
                )}
              </div>
              {syncHistory.length === 0 ? (
                <p className="text-[11px] text-slate-400">لا توجد عمليات مسجلة بعد.</p>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {syncHistory.slice(0, 20).map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {SYNC_TABLE_LABELS[entry.table] || entry.table} — {entry.label}
                        </p>
                        <p className="text-[10px] text-slate-500 font-mono-num">
                          {entry.op === 'delete' ? 'حذف' : 'حفظ'} · {entry.updated_at.replace('T', ' ').slice(0, 19)}
                          {entry.error ? ` · ${entry.error}` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                          entry.status === 'تمت المزامنة'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : entry.status === 'فشلت'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                        }`}
                      >
                        {entry.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {reconciliation && (
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-900 dark:text-white">
                    نتيجة الفحص والمطابقة ({reconciliation.checkedAt.replace('T', ' ').slice(11, 19)}):
                  </span>
                  {reconciliation.inSync ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>الحالة المحلية والخادم متطابقتان تمامًا</span>
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-300 font-semibold">
                      {reconciliation.pendingCount} معلق · {reconciliation.conflictCount} تعارض
                    </span>
                  )}
                </div>

                {reconciliation.items.length > 0 && (
                  <div className="space-y-2.5">
                    {reconciliation.items.map((item) => {
                      const tableName = SYNC_TABLE_LABELS[item.table] || item.table;
                      const label = String(
                        item.localRecord.full_name ||
                          item.localRecord.name ||
                          item.localRecord.title ||
                          item.localRecord.date ||
                          item.recordId
                      );
                      const isBusy = resolvingId === item.mutationId;
                      return (
                        <div
                          key={item.mutationId}
                          className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                            item.status === 'conflict'
                              ? 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/20'
                              : 'border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-bold text-slate-900 dark:text-white">
                                {tableName} · {label}
                              </span>
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{item.reason}</p>
                            </div>
                            <span className="font-mono-num text-[11px] text-slate-500">
                              محلي v{item.localVersion} {item.remoteVersion !== null ? `↔ خادم v${item.remoteVersion}` : '↔ غير موجود على الخادم'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isBusy || serverUnavailable}
                              onClick={() => handleResolveItem(item.mutationId, 'keep_local')}
                              className="rounded-lg bg-[#064E3B] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
                            >
                              {isBusy ? 'جاري التنفيذ...' : 'اعتماد النسخة المحلية ودفعها للخادم'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleResolveItem(item.mutationId, 'accept_remote')}
                              className="rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                            >
                              اعتماد نسخة الخادم (تجاهل المحلي)
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {!reconciliation && (syncConflicts.length > 0 || pendingMutations.length > 0) && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <p className="font-bold text-slate-800 dark:text-slate-200">
                  التعديلات المحلية والتعارضات الحالية ({pendingMutations.length}):
                </p>
                {pendingMutations.slice(0, 8).map((m) => {
                  const conflict = syncConflicts.find((c) => c.mutationId === m.id);
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {SYNC_TABLE_LABELS[m.table] || m.table} —{' '}
                          {String(m.record.full_name || m.record.name || m.record.title || m.record.id || '')}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {conflict ? `تعارض: ${conflict.reason}` : `عملية: ${m.op === 'delete' ? 'حذف' : 'حفظ'} · v${Number(m.record.version || 1)}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={resolvingId === m.id || serverUnavailable}
                          onClick={() => handleResolveItem(m.id, 'keep_local')}
                          className="rounded-lg bg-[#064E3B] px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
                        >
                          دفع المحلي
                        </button>
                        <button
                          type="button"
                          disabled={resolvingId === m.id}
                          onClick={() => handleResolveItem(m.id, 'accept_remote')}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
                        >
                          تجاهل
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'data' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">التخزين المحلي والمزامنة</h3>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {swReady && offlineReady
                  ? 'جاهز كاملًا للعمل دون إنترنت (SW + IndexedDB)'
                  : offlineReady
                    ? 'قاعدة البيانات المحلية جاهزة (IndexedDB)'
                    : 'جاري تهيئة التخزين المحلي'}
                {isLocalOfflineSession ? ' · مساحة محلية مستقلة' : ''}
              </span>
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">الطلاب المخزنون محليًا</p>
              <p className="text-lg font-bold tabular-nums mt-1">{bundle.students.length}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">ملفات الطلاب المخبأة</p>
              <p className="text-lg font-bold tabular-nums mt-1">{cachedProfilesCount}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">سجلات التسميع</p>
              <p className="text-lg font-bold tabular-nums mt-1">{bundle.recitations.length}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">في انتظار المزامنة</p>
              <p className="text-lg font-bold text-amber-600 tabular-nums mt-1">{pendingMutations.length}</p>
            </div>
          </div>

          {user?.role === 'super_admin' && bundle.system_diagnostics && (
            <div
              data-testid="server-persistence-diagnostics"
              className={`rounded-2xl border p-4 text-xs space-y-2 ${
                bundle.system_diagnostics.is_custom_data_dir
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/25'
                  : 'border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/25'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
                  <span>حالة استمرارية قاعدة البيانات المركزية وجلسات الدخول على الخادم</span>
                </span>
                <span className="font-mono-num text-[11px] text-slate-600 dark:text-slate-300">
                  الحجم: {Math.max(1, Math.round(bundle.system_diagnostics.db_size_bytes / 1024))} KB
                  {bundle.system_diagnostics.last_saved_at
                    ? ` · آخر حفظ على القرص: ${bundle.system_diagnostics.last_saved_at.replace('T', ' ').slice(0, 19)}`
                    : ''}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/70 dark:border-slate-800">
                  <span className="text-slate-500 block">نوع قاعدة البيانات:</span>
                  <strong className="text-slate-900 dark:text-white">
                    {bundle.system_diagnostics.storage_mode === 'external_postgres'
                      ? 'قاعدة بيانات خارجية دائمة (PostgreSQL)'
                      : bundle.system_diagnostics.is_custom_data_dir
                      ? 'مسار دائم مخصص (ITQAN_DATA_DIR)'
                      : 'قاعدة البيانات المحلية (SQLite)'}
                  </strong>
                </div>
                <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/70 dark:border-slate-800">
                  <span className="text-slate-500 block">مفتاح توقيع الجلسات (SESSION_SECRET):</span>
                  <strong className="text-slate-900 dark:text-white">
                    {bundle.system_diagnostics.session_secret_source === 'env'
                      ? 'مثبت عبر متغير البيئة SESSION_SECRET'
                      : 'محفوظ تلقائيًا داخل قاعدة البيانات (يُفضّل تثبيت SESSION_SECRET في البيئة)'}
                  </strong>
                </div>
              </div>
              {!bundle.system_diagnostics.is_custom_data_dir && (
                <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  تنبيه الاستضافة السحابية: إذا كان الخادم يعمل على حاوية ذات قرص مؤقت (مثل Cloud Run دون قرص موصول)، فيلزم ربط مجلد دائم عبر متغير <span className="font-mono-num">ITQAN_DATA_DIR</span> وتثبيت <span className="font-mono-num">SESSION_SECRET</span>، أو الترقية إلى قاعدة بيانات دائمة مُدارة مثل Cloud SQL (PostgreSQL) لضمان عدم تأثر الحسابات عند إعادة بناء الحاوية.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveSection('sync_backup')}
              className="rounded-xl bg-[#064E3B] px-5 py-2.5 text-sm font-semibold text-white"
            >
              فتح مركز المزامنة والنسخ الاحتياطي
            </button>
            <button
              type="button"
              onClick={() => setTab('sync_status')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200"
            >
              فحص حالة المزامنة والتعارضات
            </button>
          </div>
        </div>
      )}

      {tab === 'privacy' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">سياسة الخصوصية وحماية بيانات الطلاب القُصّر</h3>
          <ul className="list-disc list-inside space-y-2 text-xs sm:text-sm">
            <li>تُحفظ بيانات الطلاب وأولياء الأمور في قاعدة بيانات معزولة لكل مركز، ولا يطّلع المحفظ أو الطالب إلا على نطاقه المصرح به فقط.</li>
            <li>يخفي النظام أرقام الهويات الوطنية وأرقام الجوال جزئيًا بشكل افتراضي في التقارير المصدرة، ولا يُدرج رقم الهوية نهائيًا داخل رموز التحقق QR في الشهادات.</li>
            <li>تُشفّر بيانات الدخول المحلية والنسخ الاحتياطية وملفات المزامنة بخوارزمية AES-GCM-256 عبر Web Crypto قبل مغادرتها الجهاز.</li>
            <li>جميع عمليات التعديل والتصدير والاستعادة تُوثّق في سجل عمليات ثابت غير قابل للتعديل لضمان الشفافية والحوكمة.</li>
          </ul>
        </div>
      )}
    </div>
  );
};
