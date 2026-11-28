import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CloudOff,
  FileSpreadsheet,
  FolderKanban,
  GraduationCap,
  HardDriveDownload,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Sun,
  Target,
  Upload,
  UserCheck,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { useItqan, type NavSectionId } from '../../context/ItqanContext.tsx';
import { arabicIncludes } from '../../utils/arabic.ts';
import { BrandMark, Modal, PWAInstallButton } from '../ui/CommonUI.tsx';

interface NavItem {
  id: NavSectionId;
  label: string;
  icon: React.ReactNode;
  visible: boolean;
}

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    bundle,
    isOnline,
    isSyncing,
    pendingMutations,
    activeSection,
    setActiveSection,
    selectedCenterFilter,
    setSelectedCenterFilter,
    darkMode,
    toggleDarkMode,
    appLocked,
    lockApp,
    unlockApp,
    appLockPin,
    syncNow,
    logout,
    mutateRecord,
    setActiveStudentIdForProfile,
    toasts,
  } = useItqan();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setMobileMoreOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const role = user?.role || 'student';
  const isSuper = role === 'super_admin';
  const isAdmin = role === 'admin';
  const isTeacher = role === 'teacher';

  const navItems: NavItem[] = useMemo(
    () => [
      { id: 'dashboard', label: 'لوحة القيادة', icon: <LayoutDashboard className="w-4 h-4" />, visible: true },
      { id: 'centers', label: 'المراكز', icon: <Building2 className="w-4 h-4" />, visible: isSuper },
      { id: 'admins', label: 'الإداريون والصلاحيات', icon: <Shield className="w-4 h-4" />, visible: isSuper },
      { id: 'students', label: 'الطلاب', icon: <Users className="w-4 h-4" />, visible: isSuper || isAdmin || isTeacher },
      { id: 'teachers', label: 'المحفظون', icon: <UserCheck className="w-4 h-4" />, visible: isSuper || isAdmin },
      { id: 'circles', label: 'الحلقات', icon: <BookOpen className="w-4 h-4" />, visible: isSuper || isAdmin || isTeacher },
      { id: 'attendance', label: 'الحضور والغياب', icon: <CheckSquare className="w-4 h-4" />, visible: isSuper || isAdmin || isTeacher },
      { id: 'recitations', label: 'التسميع اليومي', icon: <BookOpen className="w-4 h-4" />, visible: true },
      { id: 'progress', label: 'الإنجاز والخطط', icon: <Target className="w-4 h-4" />, visible: true },
      { id: 'exams', label: 'الاختبارات', icon: <ClipboardCheck className="w-4 h-4" />, visible: true },
      { id: 'certificates', label: 'استوديو الشهادات', icon: <Award className="w-4 h-4" />, visible: true },
      { id: 'admin_affairs', label: 'الشؤون الإدارية', icon: <FolderKanban className="w-4 h-4" />, visible: isSuper || isAdmin || isTeacher },
      { id: 'courses', label: 'الدورات التدريبية', icon: <GraduationCap className="w-4 h-4" />, visible: true },
      { id: 'activities', label: 'الأنشطة والفعاليات', icon: <Sparkles className="w-4 h-4" />, visible: true },
      { id: 'notifications', label: 'التعاميم والإشعارات', icon: <Bell className="w-4 h-4" />, visible: true },
      { id: 'calendar', label: 'التقويم', icon: <CalendarDays className="w-4 h-4" />, visible: true },
      { id: 'reports', label: 'التقارير والتصدير', icon: <BarChart3 className="w-4 h-4" />, visible: isSuper || isAdmin || isTeacher },
      { id: 'import', label: 'الاستيراد الجماعي', icon: <Upload className="w-4 h-4" />, visible: isSuper || isAdmin },
      { id: 'communication', label: 'التواصل والقوالب', icon: <MessageSquare className="w-4 h-4" />, visible: isSuper || isAdmin || isTeacher },
      { id: 'sync_backup', label: 'المزامنة والنسخ الاحتياطي', icon: <HardDriveDownload className="w-4 h-4" />, visible: true },
      { id: 'audit_logs', label: 'سجل العمليات', icon: <History className="w-4 h-4" />, visible: isSuper || isAdmin },
      { id: 'settings', label: 'الإعدادات', icon: <Settings className="w-4 h-4" />, visible: true },
    ],
    [isSuper, isAdmin, isTeacher]
  );

  const visibleNav = navItems.filter((n) => n.visible);

  const unreadCount = useMemo(() => {
    if (!bundle || !user) return 0;
    return bundle.notifications.filter((n) => !(n.read_by || []).includes(user.id)).length;
  }, [bundle, user]);

  // Global search results (Arabic normalized + strict RBAC filtering already enforced in bundle)
  const searchResults = useMemo(() => {
    if (!bundle || !searchQuery.trim()) return [];
    const q = searchQuery.trim();
    const results: Array<{
      id: string;
      kind: string;
      title: string;
      subtitle: string;
      section: NavSectionId;
      studentId?: string;
    }> = [];

    for (const s of bundle.students) {
      if (arabicIncludes(s.full_name, q) || arabicIncludes(s.national_id, q) || arabicIncludes(s.phone, q)) {
        results.push({
          id: s.id,
          kind: 'طالب',
          title: s.full_name,
          subtitle: `${s.status} · ${s.school_grade || 'بدون مرحلة'}`,
          section: 'students',
          studentId: s.id,
        });
      }
    }
    for (const t of bundle.teachers) {
      if (arabicIncludes(t.full_name, q) || arabicIncludes(t.national_id, q) || arabicIncludes(t.phone, q)) {
        results.push({
          id: t.id,
          kind: 'محفظ',
          title: t.full_name,
          subtitle: t.academic_qualification || t.phone,
          section: 'teachers',
        });
      }
    }
    for (const c of bundle.centers) {
      if (arabicIncludes(c.name, q) || arabicIncludes(c.code, q)) {
        results.push({
          id: c.id,
          kind: 'مركز',
          title: c.name,
          subtitle: `${c.code} · ${c.region}`,
          section: 'centers',
        });
      }
    }
    for (const cir of bundle.circles) {
      if (arabicIncludes(cir.name, q) || arabicIncludes(cir.code, q)) {
        results.push({
          id: cir.id,
          kind: 'حلقة',
          title: cir.name,
          subtitle: `${cir.code} · ${cir.quran_level}`,
          section: 'circles',
        });
      }
    }
    for (const ex of bundle.exams) {
      if (arabicIncludes(ex.name, q)) {
        results.push({
          id: ex.id,
          kind: 'اختبار',
          title: ex.name,
          subtitle: `${ex.type} · ${ex.date}`,
          section: 'exams',
        });
      }
    }
    for (const cert of bundle.certificates) {
      if (arabicIncludes(cert.recipient_name, q) || arabicIncludes(cert.serial_number, q)) {
        results.push({
          id: cert.id,
          kind: 'شهادة',
          title: `${cert.recipient_name} — ${cert.title}`,
          subtitle: cert.serial_number,
          section: 'certificates',
        });
      }
    }
    for (const tsk of bundle.tasks) {
      if (arabicIncludes(tsk.title, q)) {
        results.push({
          id: tsk.id,
          kind: 'مهمة',
          title: tsk.title,
          subtitle: `${tsk.status} · ${tsk.due_date}`,
          section: 'admin_affairs',
        });
      }
    }
    return results.slice(0, 18);
  }, [bundle, searchQuery]);

  if (appLocked && appLockPin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white p-4">
        <div className="w-full max-w-xs rounded-3xl border border-slate-800 bg-slate-900 p-6 text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[#064E3B] flex items-center justify-center mb-4">
            <Lock className="w-6 h-6 text-white" />
          </div>
          <h2 className="text-lg font-bold">التطبيق مقفل</h2>
          <p className="text-xs text-slate-400 mt-1">أدخل رمز القفل للمتابعة</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!unlockApp(pinInput)) {
                setPinError(true);
              } else {
                setPinError(false);
                setPinInput('');
              }
            }}
            className="mt-5 space-y-3"
          >
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="••••"
              className="w-full text-center tracking-widest font-mono-num rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-lg text-white"
              autoFocus
            />
            {pinError && <p className="text-xs text-rose-400">رمز القفل غير صحيح</p>}
            <button
              type="submit"
              className="w-full rounded-xl bg-[#064E3B] py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e]"
            >
              فتح القفل
            </button>
          </form>
        </div>
      </div>
    );
  }

  const roleLabel: Record<string, string> = {
    super_admin: 'مسؤول النظام العام',
    admin: 'إداري المركز',
    teacher: 'محفظ',
    student: 'طالب',
  };

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1120] text-[#0F172A] dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 no-print ${
          sidebarCollapsed ? 'w-[76px]' : 'w-[260px]'
        }`}
      >
        <div className="h-16 flex items-center justify-between px-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={34} />
            {!sidebarCollapsed && (
              <span className="text-base font-bold text-slate-900 dark:text-white whitespace-nowrap truncate">
                إتقان · ITQAN
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="طي أو توسيع القائمة"
          >
            {sidebarCollapsed ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
          {visibleNav.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveSection(item.id);
                  setActiveStudentIdForProfile(null);
                }}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#064E3B] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800">
          {!sidebarCollapsed ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user?.full_name}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{roleLabel[role]}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                title="تسجيل الخروج"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={logout}
              className="w-full flex justify-center p-2 rounded-lg text-slate-400 hover:text-rose-600"
              title="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (Desktop & Compact Mobile) */}
        <header className="sticky top-0 z-30 h-14 sm:h-16 flex items-center justify-between gap-3 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md no-print">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden flex items-center gap-2">
              <BrandMark size={30} />
              <span className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">إتقان</span>
            </div>

            {/* Global Search Trigger */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="hidden sm:flex items-center gap-2.5 w-64 md:w-80 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
            >
              <Search className="w-4 h-4 shrink-0" />
              <span className="truncate flex-1 text-right">بحث شامل بالاسم أو الهوية أو الجوال...</span>
              <kbd className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600">
                Ctrl+K
              </kbd>
            </button>

            {isSuper && bundle && bundle.centers.length > 0 && (
              <select
                value={selectedCenterFilter}
                onChange={(e) => setSelectedCenterFilter(e.target.value)}
                className="hidden md:block rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none"
                aria-label="تصفية المركز"
              >
                <option value="all">جميع المراكز ({bundle.centers.length})</option>
                {bundle.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="sm:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="بحث شامل"
            >
              <Search className="w-4 h-4" />
            </button>

            <PWAInstallButton compact />

            {/* Real Sync & Connectivity Status */}
            <button
              type="button"
              onClick={syncNow}
              disabled={!isOnline || isSyncing}
              title={
                isOnline
                  ? pendingMutations.length > 0
                    ? `مزامنة ${pendingMutations.length} تعديلات معلقة`
                    : 'متصل ومتزامن'
                  : 'وضع عدم الاتصال — يتم الحفظ محليًا'
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors min-h-[38px] ${
                isOnline
                  ? 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              {isOnline ? (
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${isSyncing ? 'animate-spin' : ''}`} />
              ) : (
                <CloudOff className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline tabular-nums">
                {!isOnline
                  ? 'دون إنترنت'
                  : pendingMutations.length > 0
                  ? `مزامنة (${pendingMutations.length})`
                  : 'متزامن'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="الإشعارات"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="تبديل الوضع الليلي والنهاري"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            {appLockPin && (
              <button
                type="button"
                onClick={lockApp}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="قفل التطبيق"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Page Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (<= 15% mobile height cap) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md grid grid-cols-5 items-center no-print">
        {[
          { id: 'dashboard' as NavSectionId, label: 'الرئيسية', icon: <LayoutDashboard className="w-5 h-5" /> },
          {
            id: (isStudentOnly(role) ? 'recitations' : 'attendance') as NavSectionId,
            label: isStudentOnly(role) ? 'التسميع' : 'الحضور',
            icon: <CheckSquare className="w-5 h-5" />,
          },
          {
            id: (isStudentOnly(role) ? 'progress' : 'recitations') as NavSectionId,
            label: isStudentOnly(role) ? 'الإنجاز' : 'التسميع',
            icon: <BookOpen className="w-5 h-5" />,
          },
          {
            id: (isStudentOnly(role) ? 'certificates' : 'students') as NavSectionId,
            label: isStudentOnly(role) ? 'الشهادات' : 'الطلاب',
            icon: isStudentOnly(role) ? <Award className="w-5 h-5" /> : <Users className="w-5 h-5" />,
          },
        ].map((tab) => {
          const active = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveSection(tab.id);
                setMobileMoreOpen(false);
              }}
              className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium ${
                active ? 'text-[#064E3B] dark:text-emerald-400 font-bold' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {tab.icon}
              <span className="mt-0.5">{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-medium ${
            mobileMoreOpen ? 'text-[#064E3B] dark:text-emerald-400 font-bold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span className="mt-0.5">الأقسام</span>
        </button>
      </nav>

      {/* Mobile "More" Bottom Sheet */}
      {mobileMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full max-h-[82vh] rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-5 overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">{user?.full_name}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{roleLabel[role]}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                <LogOut className="w-4 h-4" />
                <span>خروج</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {visibleNav.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    setMobileMoreOpen(false);
                  }}
                  className={`flex items-center gap-2.5 rounded-xl border p-3 text-xs font-medium text-right min-h-[48px] ${
                    activeSection === item.id
                      ? 'border-[#064E3B] bg-[#064E3B]/10 text-[#064E3B] dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Global Search Modal */}
      <Modal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="البحث الشامل في إتقان"
        subtitle="ابحث بالاسم الرباعي أو رقم الهوية أو الجوال أو الرقم التسلسلي (مع مراعاة الهمزات)"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="اكتب للبحث..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
            />
          </div>

          {searchQuery.trim() ? (
            searchResults.length > 0 ? (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {searchResults.map((res) => (
                  <button
                    key={`${res.kind}-${res.id}`}
                    type="button"
                    onClick={() => {
                      setActiveSection(res.section);
                      if (res.studentId) setActiveStudentIdForProfile(res.studentId);
                      setSearchOpen(false);
                    }}
                    className="w-full flex items-center justify-between gap-3 py-3 px-2 text-right hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{res.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {res.kind} · {res.subtitle}
                      </p>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-center text-slate-500 py-6">لا توجد نتائج مطابقة ضمن صلاحياتك</p>
            )
          ) : (
            <p className="text-xs text-slate-500 text-center py-4">
              يدعم البحث الطلاب، المحفظين، المراكز، الحلقات، الاختبارات، الشهادات، والمهام.
            </p>
          )}
        </div>
      </Modal>

      {/* Notifications Drawer Modal */}
      <Modal
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title="مركز الإشعارات والتعاميم"
        subtitle={isOnline ? 'متصل · تحديث فوري' : 'محلي · يعمل دون إنترنت'}
      >
        <div className="space-y-3">
          {bundle?.notifications.length ? (
            bundle.notifications.slice(0, 12).map((n) => {
              const isRead = user ? (n.read_by || []).includes(user.id) : false;
              return (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3.5 ${
                    isRead
                      ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      : 'border-[#10B981]/40 bg-emerald-50/40 dark:bg-emerald-950/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {n.category} · {n.sender_name} · {n.created_at.slice(0, 10)}
                      </p>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1">{n.title}</h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{n.message}</p>
                    </div>
                    {!isRead && user && (
                      <button
                        type="button"
                        onClick={() =>
                          mutateRecord('notifications', 'upsert', {
                            id: n.id,
                            mark_read_only: true,
                            read_by: [...(n.read_by || []), user.id],
                          })
                        }
                        className="text-xs font-medium text-[#064E3B] dark:text-emerald-400 hover:underline shrink-0"
                      >
                        تحديد كمقروء
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="text-sm text-center text-slate-500 py-8">لا توجد إشعارات حاليًا</p>
          )}
          <button
            type="button"
            onClick={() => {
              setNotifOpen(false);
              setActiveSection('notifications');
            }}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            فتح مركز التعاميم الكامل
          </button>
        </div>
      </Modal>

      {/* Toast Stack */}
      <div className="fixed top-20 left-4 z-50 space-y-2 max-w-xs w-full pointer-events-none no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg backdrop-blur-md ${
              t.type === 'error'
                ? 'bg-rose-600 text-white border-rose-700'
                : t.type === 'warning'
                ? 'bg-amber-600 text-white border-amber-700'
                : t.type === 'info'
                ? 'bg-slate-900 text-white border-slate-700'
                : 'bg-[#064E3B] text-white border-emerald-800'
            }`}
          >
            {t.title}
          </div>
        ))}
      </div>
    </div>
  );
};

function isStudentOnly(role: string) {
  return role === 'student';
}
