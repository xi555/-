import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Fingerprint,
  History,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { CenterSettings, GradingScaleItem, SystemStateBundle } from '../../types/itqan.ts';
import { arabicIncludes, formatGregorianDate, formatHijriDate } from '../../utils/arabic.ts';
import { apiFetchJson } from '../../utils/apiClient.ts';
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
    lastSyncAt,
    pendingMutations,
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
      const tablesToApply: Array<keyof SystemStateBundle> = [
        'centers',
        'teachers',
        'circles',
        'students',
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
      ];
      for (const tbl of tablesToApply) {
        const list = p[tbl];
        if (Array.isArray(list)) {
          for (const rec of list) {
            await mutateRecord(tbl, 'upsert', rec as unknown as Record<string, unknown>);
          }
        }
      }

      if (isOnline && token) {
        await apiFetchJson('/api/backup/restore', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            scope: restorePreview.scope,
            center_id: restorePreview.center_id,
            payload: restorePreview.payload,
          }),
        });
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
            <h3 className="text-base font-bold text-slate-900 dark:text-white">حالة المزامنة السحابية والمحلية</h3>
            <button
              type="button"
              onClick={syncNow}
              disabled={!isOnline || isSyncing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>مزامنة الآن</span>
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">حالة الاتصال</p>
              <p className="font-bold text-slate-900 dark:text-white mt-1">{isOnline ? 'متصل بالخادم' : 'وضع عدم الاتصال'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">تعديلات في الانتظار (Outbox)</p>
              <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-1">{pendingMutations.length}</p>
            </div>
            <div className="col-span-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <p className="text-slate-500">آخر مزامنة ناجحة</p>
              <p className="font-bold text-slate-900 dark:text-white font-mono-num mt-1">
                {lastSyncAt ? lastSyncAt.replace('T', ' ').slice(0, 19) : 'لم تتم مزامنة بعد'}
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

  const centerMap = useMemo(() => new Map((bundle?.centers || []).map((c) => [c.id, c.name])), [bundle?.centers]);

  const logs = useMemo(() => {
    if (!bundle) return [];
    return bundle.audit_logs
      .filter((l) => selectedCenterFilter === 'all' || !l.center_id || l.center_id === selectedCenterFilter)
      .filter((l) => syncFilter === 'all' || l.sync_status === syncFilter)
      .filter(
        (l) =>
          arabicIncludes(l.user_name, search) ||
          arabicIncludes(l.action, search) ||
          arabicIncludes(l.after_value, search) ||
          arabicIncludes(l.entity_type, search)
      );
  }, [bundle, selectedCenterFilter, syncFilter, search]);

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="سجل العمليات والمراجعة (Audit Log)"
        subtitle="سجل ثابت غير قابل للتعديل يوثق جميع الإضافات والتعديلات والتصدير والنسخ الاحتياطي"
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث باسم المستخدم أو العملية أو السجل..."
          className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm"
        />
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
                <th className="px-4 py-3 font-semibold">الجهاز</th>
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
    darkMode,
    toggleDarkMode,
    fontSize,
    setFontSize,
    appLockPin,
    setAppLockPin,
    changePassword,
    mutateRecord,
    setActiveSection,
    pendingMutations,
    logout,
    notifyToast,
  } = useItqan();

  const [tab, setTab] = useState<'general' | 'center' | 'data' | 'privacy'>('general');
  const [pinDraft, setPinDraft] = useState('');
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');

  const editableCenterId = user?.role === 'super_admin' ? bundle?.centers[0]?.id || 'ctr-ajami' : user?.center_id || '';
  const [selectedSettingsCenterId, setSelectedSettingsCenterId] = useState<string>(editableCenterId);

  const existingCenterSetting = useMemo(() => {
    const found = bundle?.settings.find((s) => s.center_id === selectedSettingsCenterId);
    if (found) return found;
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
    };
  }, [bundle?.settings, selectedSettingsCenterId]);

  const [csForm, setCsForm] = useState<CenterSettings>(existingCenterSetting);

  React.useEffect(() => {
    setCsForm(existingCenterSetting);
  }, [existingCenterSetting]);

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

      if (cred && token) {
        await apiFetchJson('/api/auth/webauthn/register', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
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
    await mutateRecord('center_settings', 'upsert', csForm as unknown as Record<string, unknown>);
    notifyToast('تم حفظ إعدادات المركز بنجاح');
  };

  const DAYS = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
  const canEditCenter = user?.role === 'super_admin' || user?.role === 'admin';

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader title="الإعدادات والتخصيص والخصوصية" subtitle="تخصيص المظهر والأمان وإعدادات المركز والسياسة المعتمدة لحماية بيانات الطلاب" />

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'general', label: 'الإعدادات العامة والأمان' },
          ...(canEditCenter ? [{ id: 'center', label: 'إعدادات المركز والتقويم' }] : []),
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
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Fingerprint className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
                <span>تفعيل وتسجيل الدخول بالبصمة على هذا الجهاز</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-[#064E3B] dark:text-emerald-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">تغيير كلمة المرور والحساب</h3>
            </div>
            <form onSubmit={handlePasswordUpdate} className="space-y-3">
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
        <form onSubmit={handleSaveCenterSettings} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          {user?.role === 'super_admin' && (
            <div className="max-w-xs">
              <label className="block text-xs font-semibold mb-1">اختر المركز لتعديل إعداداته</label>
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

          <button type="submit" className="rounded-xl bg-[#064E3B] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e]">
            حفظ إعدادات المركز
          </button>
        </form>
      )}

      {tab === 'data' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">التخزين المحلي والمزامنة</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">الطلاب المخزنون محليًا</p>
              <p className="text-lg font-bold tabular-nums mt-1">{bundle.students.length}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">سجلات التسميع</p>
              <p className="text-lg font-bold tabular-nums mt-1">{bundle.recitations.length}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">سجلات الحضور</p>
              <p className="text-lg font-bold tabular-nums mt-1">{bundle.attendance_records.length}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-slate-500">في انتظار المزامنة</p>
              <p className="text-lg font-bold text-amber-600 tabular-nums mt-1">{pendingMutations.length}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection('sync_backup')}
            className="rounded-xl bg-[#064E3B] px-5 py-2.5 text-sm font-semibold text-white"
          >
            فتح مركز المزامنة والنسخ الاحتياطي
          </button>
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
