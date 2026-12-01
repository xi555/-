import React, { useMemo } from 'react';
import {
  Award,
  Bell,
  BookOpen,
  Building2,
  CheckSquare,
  ClipboardCheck,
  FolderKanban,
  GraduationCap,
  Plus,
  Shield,
  TrendingUp,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useItqan } from '../../context/ItqanContext.tsx';
import {
  aggregateMemorizedPages,
  computeStudentQuranProgress,
  formatPagesCount,
} from '../../data/quranSurahs.ts';
import { formatGregorianDate, formatHijriDate } from '../../utils/arabic.ts';
import { PageHeader, SkeletonRows, StatCard } from '../ui/CommonUI.tsx';

const CHART_COLORS = ['#064E3B', '#10B981', '#C5A059', '#0F172A', '#64748B'];

export const DashboardModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, setActiveSection, hasPermission } = useItqan();

  const stats = useMemo(() => {
    if (!bundle) return null;
    const filterCenter = (cid?: string | null) =>
      selectedCenterFilter === 'all' || !cid || cid === selectedCenterFilter;

    const centers = bundle.centers.filter((c) => selectedCenterFilter === 'all' || c.id === selectedCenterFilter);
    const students = bundle.students.filter((s) => filterCenter(s.center_id));
    const teachers = bundle.teachers.filter((t) => filterCenter(t.center_id));
    const admins = bundle.users.filter((u) => u.role === 'admin' && filterCenter(u.center_id));
    const circles = bundle.circles.filter((c) => filterCenter(c.center_id));

    const regularStudents = students.filter((s) => s.status === 'منتظم' || s.status === 'جديد').length;
    const droppedStudents = students.filter((s) => s.status === 'منقطع').length;

    const today = new Date().toISOString().slice(0, 10);
    const attToday = bundle.attendance_records.filter((r) => r.date === today && filterCenter(r.center_id));
    const presentToday = attToday.filter((r) => r.status === 'حاضر' || r.status === 'متأخر').length;
    const absentToday = attToday.filter((r) => r.status === 'غائب' || r.status === 'غائب بعذر').length;

    const allAtt = bundle.attendance_records.filter((r) => filterCenter(r.center_id));
    const allPresent = allAtt.filter((r) => r.status === 'حاضر' || r.status === 'متأخر').length;
    const attendanceRate = allAtt.length > 0 ? Math.round((allPresent / allAtt.length) * 100) : 0;

    // Average Quran Progress & Memorized Pages across filtered students/recitations
    let progressSum = 0;
    const studentProgressList = students.map((st) => {
      const stRecs = bundle.recitations.filter((r) => r.student_id === st.id);
      const prog = computeStudentQuranProgress(stRecs);
      progressSum += prog.completionPercent;
      return { student: st, prog };
    });
    const avgQuranProgress = students.length > 0 ? Number((progressSum / students.length).toFixed(1)) : 0;
    const filteredRecs = bundle.recitations.filter((r) => filterCenter(r.center_id));
    const filteredPages = aggregateMemorizedPages(filteredRecs);

    const upcomingExams = bundle.exams.filter((e) => filterCenter(e.center_id) && e.date >= today).length;
    const certificatesCount = bundle.certificates.filter((c) => filterCenter(c.center_id)).length;
    const activeCourses = bundle.courses.filter((c) => filterCenter(c.center_id) && c.status === 'جارية').length;
    const activeTasks = bundle.tasks.filter((t) => filterCenter(t.center_id) && t.status !== 'مكتملة').length;

    // Weekly attendance series (last 7 days)
    const weeklyAttendance: Array<{ day: string; حاضر: number; غائب: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      const dayRecs = allAtt.filter((r) => r.date === iso);
      weeklyAttendance.push({
        day: iso.slice(5),
        حاضر: dayRecs.filter((r) => r.status === 'حاضر' || r.status === 'متأخر').length,
        غائب: dayRecs.filter((r) => r.status === 'غائب' || r.status === 'غائب بعذر').length,
      });
    }

    // Center distribution
    const centerDistribution = bundle.centers.map((c) => {
      const centerPages = aggregateMemorizedPages(bundle.recitations.filter((r) => r.center_id === c.id));
      return {
        name: c.name.replace('مركز ', ''),
        الطلاب: bundle.students.filter((s) => s.center_id === c.id).length,
        الحلقات: bundle.circles.filter((cir) => cir.center_id === c.id).length,
        صفحات_اليوم: centerPages.todayPages,
        إجمالي_الصفحات: centerPages.totalPages,
      };
    });

    // Memorization levels pie
    const memLevelsMap = new Map<string, number>();
    for (const s of students) {
      const key = s.tajweed_level || 'غير محدد';
      memLevelsMap.set(key, (memLevelsMap.get(key) || 0) + 1);
    }
    const memLevelsData = Array.from(memLevelsMap.entries()).map(([name, value]) => ({ name, value }));

    // Circle comparison
    const circlePerf = circles.slice(0, 6).map((c) => {
      const recs = bundle.recitations.filter((r) => r.circle_id === c.id);
      const avgScore =
        recs.length > 0 ? Math.round(recs.reduce((acc, r) => acc + r.mem_score, 0) / recs.length) : 0;
      const circlePages = aggregateMemorizedPages(recs);
      return {
        name: c.name.replace('حلقة ', ''),
        متوسط_الدرجة: avgScore,
        الطلاب: students.filter((s) => s.circle_id === c.id).length,
        صفحات_اليوم: circlePages.todayPages,
        إجمالي_الصفحات: circlePages.totalPages,
      };
    });

    // Student enrollment growth by month
    const growthMap = new Map<string, number>();
    for (const s of students) {
      const month = (s.enrolled_at || s.created_at).slice(0, 7);
      growthMap.set(month, (growthMap.get(month) || 0) + 1);
    }
    let runningTotal = 0;
    const studentGrowth = Array.from(growthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, cnt]) => {
        runningTotal += cnt;
        return { شهر: month, الإجمالي: runningTotal };
      });

    // Exam results distribution
    const examResults = bundle.exam_results.filter((er) => filterCenter(er.center_id));
    const examGradesMap = new Map<string, number>();
    for (const er of examResults) {
      examGradesMap.set(er.grade || 'أخرى', (examGradesMap.get(er.grade || 'أخرى') || 0) + 1);
    }
    const examResultsData = Array.from(examGradesMap.entries()).map(([name, عدد]) => ({ name, عدد }));

    return {
      centersCount: centers.length,
      studentsCount: students.length,
      teachersCount: teachers.length,
      adminsCount: admins.length,
      circlesCount: circles.length,
      regularStudents,
      droppedStudents,
      presentToday,
      absentToday,
      attendanceRate,
      avgQuranProgress,
      todayPages: filteredPages.todayPages,
      weekPages: filteredPages.weekPages,
      totalPages: filteredPages.totalPages,
      upcomingExams,
      certificatesCount,
      activeCourses,
      activeTasks,
      weeklyAttendance,
      centerDistribution,
      memLevelsData,
      circlePerf,
      studentGrowth,
      examResultsData,
      recentAudit: bundle.audit_logs.slice(0, 6),
      recentNotifications: bundle.notifications.slice(0, 5),
      studentProgressList,
    };
  }, [bundle, selectedCenterFilter]);

  if (!bundle || !stats) {
    return <SkeletonRows rows={6} />;
  }

  const role = user?.role || 'student';
  const todayIso = new Date().toISOString().slice(0, 10);
  const hijriOffset = bundle.settings[0]?.hijri_offset ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`مرحبًا، ${user?.full_name?.split(' ')[0] || 'بك'}`}
        subtitle={`${formatHijriDate(todayIso, hijriOffset)} · ${formatGregorianDate(todayIso)}`}
        actions={
          role !== 'student' && (
            <div className="flex flex-wrap items-center gap-2">
              {hasPermission('manage_students') && (
                <button
                  type="button"
                  onClick={() => setActiveSection('students')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e] transition-colors min-h-[40px]"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة طالب</span>
                </button>
              )}
              {hasPermission('manage_attendance') && (
                <button
                  type="button"
                  onClick={() => setActiveSection('attendance')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors min-h-[40px]"
                >
                  <CheckSquare className="w-4 h-4 text-emerald-600" />
                  <span>تسجيل حضور</span>
                </button>
              )}
              {hasPermission('manage_recitations') && (
                <button
                  type="button"
                  onClick={() => setActiveSection('recitations')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors min-h-[40px]"
                >
                  <BookOpen className="w-4 h-4 text-[#C5A059]" />
                  <span>تسجيل تسميع</span>
                </button>
              )}
              {hasPermission('manage_exams') && (
                <button
                  type="button"
                  onClick={() => setActiveSection('exams')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors min-h-[40px]"
                >
                  <ClipboardCheck className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                  <span>إنشاء اختبار</span>
                </button>
              )}
            </div>
          )
        }
      />

      {/* Primary KPI Bento Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3.5">
        {role === 'super_admin' && (
          <StatCard
            label="المراكز"
            value={stats.centersCount}
            subtext="مراكز نشطة"
            icon={<Building2 className="w-5 h-5" />}
            accent="emerald"
            onClick={() => setActiveSection('centers')}
          />
        )}
        {role !== 'student' && (
          <StatCard
            label="الطلاب"
            value={stats.studentsCount}
            subtext={`${stats.regularStudents} منتظم · ${stats.droppedStudents} منقطع`}
            icon={<Users className="w-5 h-5" />}
            accent="emerald"
            onClick={() => setActiveSection('students')}
          />
        )}
        {(role === 'super_admin' || role === 'admin') && (
          <StatCard
            label="المحفظون"
            value={stats.teachersCount}
            subtext={`${stats.circlesCount} حلقة قرآنية`}
            icon={<UserCheck className="w-5 h-5" />}
            accent="gold"
            onClick={() => setActiveSection('teachers')}
          />
        )}
        {role === 'super_admin' && (
          <StatCard
            label="الإداريون"
            value={stats.adminsCount}
            subtext="صلاحيات مخصصة"
            icon={<Shield className="w-5 h-5" />}
            accent="slate"
            onClick={() => setActiveSection('admins')}
          />
        )}
        <StatCard
          label="نسبة الحضور"
          value={`${stats.attendanceRate}%`}
          subtext={`اليوم: ${stats.presentToday} حاضر · ${stats.absentToday} غائب`}
          icon={<CheckSquare className="w-5 h-5" />}
          accent="emerald"
          onClick={() => setActiveSection(role === 'student' ? 'progress' : 'attendance')}
        />
        <StatCard
          label="صفحات الحفظ اليوم"
          value={`${formatPagesCount(stats.todayPages)} ص`}
          subtext={`الإجمالي: ${formatPagesCount(stats.totalPages)} صفحة`}
          icon={<BookOpen className="w-5 h-5" />}
          accent="emerald"
          onClick={() => setActiveSection('recitations')}
        />
        <StatCard
          label="متوسط الإنجاز القرآني"
          value={`${stats.avgQuranProgress}%`}
          subtext="احتساب فريد دون تكرار"
          icon={<TrendingUp className="w-5 h-5" />}
          accent="gold"
          onClick={() => setActiveSection('progress')}
        />
        <StatCard
          label="الاختبارات القادمة"
          value={stats.upcomingExams}
          subtext={`${stats.certificatesCount} شهادة صادرة`}
          icon={<Award className="w-5 h-5" />}
          accent="slate"
          onClick={() => setActiveSection('exams')}
        />
        {role !== 'student' && (
          <StatCard
            label="الدورات والمهام"
            value={stats.activeCourses + stats.activeTasks}
            subtext={`${stats.activeCourses} دورة · ${stats.activeTasks} مهمة`}
            icon={<FolderKanban className="w-5 h-5" />}
            accent="amber"
            onClick={() => setActiveSection('admin_affairs')}
          />
        )}
      </div>

      {/* Secondary Quick Metrics Row for Operational Clarity */}
      {role !== 'student' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-center justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">الطلاب المنقطعون</span>
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              <UserMinus className="w-4 h-4" />
              {stats.droppedStudents}
            </span>
          </div>
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-center justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">صفحات الأسبوع</span>
            <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {formatPagesCount(stats.weekPages)} ص
            </span>
          </div>
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-center justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">الشهادات والدورات</span>
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#064E3B] dark:text-emerald-400 tabular-nums">
              <GraduationCap className="w-4 h-4" />
              {stats.certificatesCount} / {stats.activeCourses}
            </span>
          </div>
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-center justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">سجلات التسميع</span>
            <span className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">{bundle.recitations.length}</span>
          </div>
        </div>
      )}

      {/* Interactive Analytics Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Weekly Attendance Trend */}
        <div className="lg:col-span-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">الحضور والغياب خلال الأسبوع</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">إحصائية حقيقية من سجلات الجلسات اليومية</p>
            </div>
          </div>
          <div className="h-64 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.weeklyAttendance}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="حاضر" fill="#064E3B" radius={[6, 6, 0, 0]} />
                <Bar dataKey="غائب" fill="#C5A059" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Tajweed / Memorization Levels */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">مستويات التجويد والحفظ</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">توزيع الطلاب حسب المستوى</p>
          <div className="h-52 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={stats.memLevelsData.length ? stats.memLevelsData : [{ name: 'لا توجد بيانات', value: 1 }]}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={76}
                  paddingAngle={3}
                >
                  {stats.memLevelsData.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 justify-center text-xs text-slate-600 dark:text-slate-300">
            {stats.memLevelsData.map((item, idx) => (
              <span key={item.name} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                />
                <span>{item.name}</span>
                <span className="font-mono-num font-semibold">({item.value})</span>
              </span>
            ))}
          </div>
        </div>

        {/* Center Comparison or Student Growth */}
        {role === 'super_admin' ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">مقارنة المراكز وتوزيع الطلاب</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">عدد الطلاب والحلقات لكل مركز</p>
            <div className="h-56 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.centerDistribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="الطلاب" fill="#10B981" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="الحلقات" fill="#064E3B" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">تطور أعداد الطلاب</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">النمو التراكمي للتسجيل</p>
            <div className="h-56 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.studentGrowth}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="شهر" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="الإجمالي" stroke="#064E3B" fill="#10B981" fillOpacity={0.2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Circle Performance Comparison */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">مقارنة أداء الحلقات</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">متوسط درجات التسميع لكل حلقة</p>
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.circlePerf}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="متوسط_الدرجة" fill="#C5A059" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Exam Results Distribution */}
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">نتائج الاختبارات</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">توزيع التقديرات المعتمدة</p>
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.examResultsData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="عدد" fill="#064E3B" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recent Operations & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">أحدث التنبيهات والتعاميم</h3>
            <button
              type="button"
              onClick={() => setActiveSection('notifications')}
              className="text-xs font-medium text-[#064E3B] dark:text-emerald-400 hover:underline"
            >
              عرض الكل
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {stats.recentNotifications.map((n) => (
              <div key={n.id} className="py-3 first:pt-0 last:pb-0 flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-[#064E3B] dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {n.category} · {n.created_at.slice(0, 10)}
                  </p>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{n.title}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 mt-0.5">{n.message}</p>
                </div>
              </div>
            ))}
            {stats.recentNotifications.length === 0 && (
              <p className="text-xs text-slate-500 py-6 text-center">لا توجد تنبيهات مسجلة</p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">آخر العمليات المسجلة</h3>
            {(role === 'super_admin' || role === 'admin') && (
              <button
                type="button"
                onClick={() => setActiveSection('audit_logs')}
                className="text-xs font-medium text-[#064E3B] dark:text-emerald-400 hover:underline"
              >
                سجل العمليات
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {stats.recentAudit.map((log) => (
              <div key={log.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{log.action}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {log.user_name} · {log.after_value || log.entity_type}
                  </p>
                </div>
                <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                  {log.created_at.slice(11, 16)}
                </span>
              </div>
            ))}
            {stats.recentAudit.length === 0 && (
              <p className="text-xs text-slate-500 py-6 text-center">لا توجد عمليات حديثة</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
