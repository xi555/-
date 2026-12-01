import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Fingerprint, KeyRound, Lock, ShieldCheck, UserCheck, Wifi, WifiOff } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import { getOfflineMeta, getSavedOfflineProfiles, loadBundleFromIdb } from '../../db/offlineDb.ts';
import type { UserAccount } from '../../types/itqan.ts';
import { apiFetchJson } from '../../utils/apiClient.ts';
import { BrandMark, Modal, PWAInstallButton } from '../ui/CommonUI.tsx';

export const AuthPortal: React.FC = () => {
  const { user, isOnline, login, setupSystem, changePassword, notifyToast } = useItqan();

  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [savedProfiles, setSavedProfiles] = useState<UserAccount[]>([]);
  const [hasPreservedLocalBundle, setHasPreservedLocalBundle] = useState(false);
  const [preferExistingLogin, setPreferExistingLogin] = useState(false);
  const [localSetupMode, setLocalSetupMode] = useState(false);

  // Login fields
  const [nationalId, setNationalId] = useState<string>(() => {
    try {
      return localStorage.getItem('itqan_remembered_nid') || '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberLogin, setRememberLogin] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // First-run setup fields
  const [setupName, setSetupName] = useState('');
  const [setupNid, setSetupNid] = useState('');
  const [setupPhone, setSetupPhone] = useState('');
  const [setupPwd, setSetupPwd] = useState('');
  const [seedPreview, setSeedPreview] = useState(false);
  const [previewTempPwd, setPreviewTempPwd] = useState('');

  // Forced password change
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');

  // Account recovery modal
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [recoverNid, setRecoverNid] = useState('');
  const [recoverNote, setRecoverNote] = useState('');
  const [recoverStatus, setRecoverStatus] = useState<string | null>(null);

  // Biometric support
  const [biometricSupported, setBiometricSupported] = useState(false);

  const refreshBootstrapStatus = async () => {
    if (!isOnline) {
      setNeedsSetup(false);
      setServerUnreachable(false);
      return;
    }
    try {
      const status = await apiFetchJson<{ needsSetup: boolean }>('/api/auth/status');
      setNeedsSetup(Boolean(status.needsSetup));
      setServerUnreachable(false);
      setLocalSetupMode(false);
    } catch {
      setNeedsSetup(false);
      setServerUnreachable(true);
    }
  };

  useEffect(() => {
    getOfflineMeta().then((m) => setOfflineReady(m.offlineReady));
    getSavedOfflineProfiles()
      .then((profiles) => {
        setSavedProfiles(profiles);
        if (profiles.length === 1 && !nationalId) {
          setNationalId(profiles[0].national_id);
        }
        if (profiles.length > 0 && !setupName && !setupNid) {
          const sa = profiles.find((p) => p.role === 'super_admin') || profiles[0];
          setSetupName(sa.full_name);
          setSetupNid(sa.national_id);
          setSetupPhone(sa.phone || '');
        }
      })
      .catch(() => setSavedProfiles([]));

    loadBundleFromIdb()
      .then((cached) => {
        const hasData = Boolean(
          cached &&
            ((cached.centers?.length || 0) > 0 ||
              (cached.students?.length || 0) > 0 ||
              (cached.certificates?.length || 0) > 0)
        );
        setHasPreservedLocalBundle(hasData);
        if (hasData) {
          setSeedPreview(false);
        }
      })
      .catch(() => setHasPreservedLocalBundle(false));

    if (window.PublicKeyCredential) {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.()
        .then((avail) => setBiometricSupported(avail))
        .catch(() => setBiometricSupported(false));
    }

    void refreshBootstrapStatus();
  }, [isOnline]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await login(nationalId.trim(), password, rememberLogin);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الدخول');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!isOnline || serverUnreachable) {
      setErrorMsg('لا يُسمح بإنشاء حسابات جديدة دون اتصال بالإنترنت. يرجى الاتصال بالإنترنت لإتمام التهيئة.');
      return;
    }
    setSubmitting(true);
    try {
      await setupSystem({
        national_id: setupNid.trim(),
        full_name: setupName.trim(),
        password: setupPwd,
        phone: setupPhone.trim(),
        seed_preview: seedPreview,
        preview_temp_password: previewTempPwd.trim() || undefined,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذرت تهيئة النظام');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForcedPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (newPwd.length < 6) {
      setErrorMsg('يجب أن تكون كلمة المرور 6 أحرف على الأقل');
      return;
    }
    if (newPwd !== confirmPwd) {
      setErrorMsg('كلمتا المرور غير متطابقتين');
      return;
    }
    setSubmitting(true);
    try {
      await changePassword('', newPwd);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث كلمة المرور');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBiometricSignIn = async () => {
    setErrorMsg(null);
    try {
      const savedCred = localStorage.getItem('itqan_biometric_nid');
      if (!savedCred) {
        notifyToast('يرجى تفعيل البصمة من الإعدادات بعد تسجيل الدخول أولًا', 'info');
        return;
      }
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      await navigator.credentials.get({
        publicKey: {
          challenge,
          timeout: 60000,
          userVerification: 'required',
        },
      });
      notifyToast('تم التحقق من البصمة. أدخل كلمة المرور لفك تشفير الخزنة المحلية إن لزم.', 'info');
      setNationalId(savedCred);
    } catch {
      setErrorMsg('لم يكتمل التحقق بالبصمة على هذا الجهاز');
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || serverUnreachable) {
      setRecoverStatus('تعذر إرسال طلب استعادة الحساب أثناء عدم الاتصال بالخادم المحلي. يرجى المحاولة عند توفر الاتصال.');
      return;
    }
    const cleanNid = recoverNid.trim();
    if (!cleanNid) {
      setRecoverStatus('يرجى إدخال رقم الهوية أولًا.');
      return;
    }
    try {
      const res = await apiFetchJson<{ ok: boolean; message: string }>('/api/auth/recover', {
        method: 'POST',
        body: JSON.stringify({
          national_id: cleanNid,
          note: recoverNote.trim(),
        }),
      });
      setRecoverStatus(
        res.message ||
          `تم تسجيل طلب الاستعادة لرقم الهوية (${cleanNid}). يُرجى التواصل مع مسؤول المركز أو مسؤول النظام العام لتعيين كلمة مرور مؤقتة جديدة لك.`
      );
    } catch (err) {
      setRecoverStatus(err instanceof Error ? err.message : 'تعذر إرسال طلب الاستعادة');
    }
  };

  // Forced password change screen when logged in with temporary password
  if (user && user.must_change_password === 1) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-4">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">تعيين كلمة المرور الدائمة</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">يلزم تغيير كلمة المرور المؤقتة عند أول دخول</p>
            </div>
          </div>

          <form onSubmit={handleForcedPasswordChange} className="space-y-4">
            {errorMsg && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                {errorMsg}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                كلمة المرور الجديدة
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                placeholder="6 أحرف أو أكثر"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                تأكيد كلمة المرور
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-[#064E3B] py-3 text-sm font-semibold text-white hover:bg-[#053d2e] transition-colors disabled:opacity-50"
            >
              {submitting ? 'جاري الحفظ...' : 'حفظ ومتابعة الدخول'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F8FAFC] dark:bg-[#0B1120] p-4 sm:p-8">
      <div className="flex items-center justify-between max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
          {isOnline ? (
            <>
              <Wifi className="w-4 h-4 text-emerald-600" />
              <span>متصل بالإنترنت</span>
            </>
          ) : (
            <>
              <WifiOff className="w-4 h-4 text-amber-600" />
              <span>وضع عدم الاتصال (Offline)</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="font-mono-num">v1.0.0</span>
        </div>
        <PWAInstallButton />
      </div>

      <div className="my-auto py-8 flex items-center justify-center">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-3.5 mb-6">
            <BrandMark size={48} />
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                {needsSetup || localSetupMode ? 'التهيئة الأولى لمنصة إتقان' : 'بوابة الدخول الموحدة'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                إتقان | ITQAN — نحو جيل قرآني متميز
              </p>
            </div>
          </div>

          {(!isOnline || serverUnreachable) && !offlineReady && (
            <div className="mb-4 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              لا يُسمح بإنشاء حسابات جديدة دون اتصال بالإنترنت. يرجى الاتصال بالإنترنت لتسجيل الدخول للمرة الأولى على هذا الجهاز، وبعدها يمكنك العمل والدخول دون إنترنت في أي وقت.
            </div>
          )}

          {(!isOnline || serverUnreachable) && offlineReady && savedProfiles.length > 0 && !localSetupMode && !needsSetup && (
            <div className="mb-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <UserCheck className="w-3.5 h-3.5 text-[#064E3B] dark:text-emerald-400" />
                <span>الحسابات المحفوظة للعمل دون إنترنت:</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {savedProfiles.map((prof) => {
                  const selected = nationalId === prof.national_id;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => setNationalId(prof.national_id)}
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold border transition-colors ${
                        selected
                          ? 'border-[#064E3B] bg-[#064E3B] text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-400'
                      }`}
                    >
                      {prof.full_name} (<span className="font-mono-num">{prof.national_id}</span>)
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {(needsSetup && !preferExistingLogin) || localSetupMode ? (
            <form onSubmit={handleSetup} className="space-y-4">
              {needsSetup && (savedProfiles.length > 0 || hasPreservedLocalBundle) && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                  <p className="font-bold">تم رصد بيانات وحسابات محفوظة على هذا الجهاز من قبل التحديث</p>
                  <p className="leading-relaxed">
                    لن يتم حذف أي بيانات مضافة. يمكنك تسجيل الدخول مباشرة بحسابك السابق لاستعادة ومزامنة جميع بياناتك تلقائيًا.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPreferExistingLogin(true);
                      setLocalSetupMode(false);
                      setErrorMsg(null);
                    }}
                    className="rounded-lg bg-[#064E3B] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#053d2e]"
                  >
                    تسجيل الدخول بحسابي المحفوظ واستعادة البيانات
                  </button>
                </div>
              )}
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-3 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed flex items-start justify-between gap-2">
                <span>
                  {localSetupMode
                    ? 'أنشئ حساب مسؤول النظام المحلي لتشغيل جميع أقسام المنصة على هذا الجهاز دون إنترنت (يُحفظ في IndexedDB).'
                    : 'أنشئ حساب مسؤول النظام العام (Super Admin) لبدء تشغيل المنصة. يُحفظ الحساب بتشفير آمن دون كلمات مرور ثابتة.'}
                </span>
                {localSetupMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setLocalSetupMode(false);
                      setErrorMsg(null);
                    }}
                    className="shrink-0 text-[11px] font-semibold underline text-[#064E3B] dark:text-emerald-300"
                  >
                    رجوع
                  </button>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  الاسم رباعيًا
                </label>
                <input
                  type="text"
                  required
                  value={setupName}
                  onChange={(e) => setSetupName(e.target.value)}
                  placeholder="مثال: عبد الله محمد أحمد المنصور"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    رقم الهوية
                  </label>
                  <input
                    type="text"
                    required
                    value={setupNid}
                    onChange={(e) => setSetupNid(e.target.value)}
                    placeholder="1000000001"
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    رقم الجوال
                  </label>
                  <input
                    type="tel"
                    value={setupPhone}
                    onChange={(e) => setSetupPhone(e.target.value)}
                    placeholder="01000000000"
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  كلمة مرور مسؤول النظام (6 أحرف فأكثر)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={setupPwd}
                    onChange={(e) => setSetupPwd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 pl-10 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={seedPreview}
                  onChange={(e) => setSeedPreview(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#064E3B] focus:ring-[#064E3B]"
                />
                <span>
                  إضافة مراكز المعاينة التجريبية (مركز العجمي القديم · مركز السلام · مركز عثمان) مع بيانات الحلقات والطلاب
                </span>
              </label>

              {seedPreview && !localSetupMode && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    كلمة مرور مؤقتة لحسابات المعاينة (اختياري — تُطلب تغييرها عند الدخول)
                  </label>
                  <input
                    type="password"
                    value={previewTempPwd}
                    onChange={(e) => setPreviewTempPwd(e.target.value)}
                    placeholder="اتركه فارغًا لعدم تفعيل حسابات المعاينة"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#064E3B] py-3 text-sm font-semibold text-white hover:bg-[#053d2e] transition-colors disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'جاري التهيئة...'
                    : localSetupMode
                      ? 'بدء العمل المحلي دون إنترنت'
                      : 'تفعيل النظام والدخول'}
                </span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  رقم الهوية
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={nationalId}
                  onChange={(e) => setNationalId(e.target.value)}
                  placeholder="أدخل رقم الهوية"
                  className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  كلمة المرور
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 pl-10 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="إظهار أو إخفاء كلمة المرور"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <label className="flex items-center gap-2 text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberLogin}
                    onChange={(e) => setRememberLogin(e.target.checked)}
                    className="rounded border-slate-300 text-[#064E3B] focus:ring-[#064E3B]"
                  />
                  <span>تذكر بيانات الدخول</span>
                </label>

                <button
                  type="button"
                  onClick={() => setRecoverOpen(true)}
                  className="font-medium text-[#064E3B] dark:text-emerald-400 hover:underline"
                >
                  استعادة الوصول للحساب
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#064E3B] py-3 text-sm font-semibold text-white hover:bg-[#053d2e] transition-colors disabled:opacity-50 min-h-[44px]"
              >
                <Lock className="w-4 h-4" />
                <span>{submitting ? 'جاري التحقق...' : 'تسجيل الدخول'}</span>
              </button>

              {biometricSupported && (
                <button
                  type="button"
                  onClick={handleBiometricSignIn}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors min-h-[44px]"
                >
                  <Fingerprint className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
                  <span>تسجيل الدخول بالبصمة</span>
                </button>
              )}

              <p className="text-[11px] text-center text-slate-400 dark:text-slate-500 pt-1">
                يحدد النظام نوع الحساب والصلاحيات والمركز تلقائيًا وفق السياسة المعتمدة.
              </p>
            </form>
          )}
        </div>
      </div>

      <footer className="text-center text-xs text-slate-400 dark:text-slate-500">
        منصة إتقان لإدارة مراكز تحفيظ القرآن الكريم · العمل دون إنترنت مدعوم محليًا
      </footer>

      <Modal
        open={recoverOpen}
        onClose={() => {
          setRecoverOpen(false);
          setRecoverStatus(null);
        }}
        title="استعادة الوصول للحساب"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRecoverSubmit} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            أدخل رقم هويتك لإرسال طلب إعادة تعيين كلمة المرور المؤقتة إلى مسؤول المركز أو مسؤول النظام العام.
          </p>
          <input
            type="text"
            required
            value={recoverNid}
            onChange={(e) => setRecoverNid(e.target.value)}
            placeholder="رقم الهوية"
            className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm"
          />
          <textarea
            rows={2}
            value={recoverNote}
            onChange={(e) => setRecoverNote(e.target.value)}
            placeholder="ملاحظة اختيارية (مثال: اسم المركز أو الحلقة)"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm"
          />
          {recoverStatus && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-300">
              {recoverStatus}
            </div>
          )}
          <button
            type="submit"
            className="w-full rounded-xl bg-[#064E3B] py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e]"
          >
            إرسال طلب الاستعادة
          </button>
        </form>
      </Modal>
    </div>
  );
};
