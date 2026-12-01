import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  Award,
  Database,
  Edit3,
  Eye,
  MessageCircle,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import {
  aggregateMemorizedPages,
  computeStudentQuranProgress,
  formatPagesCount,
  getRecitationMemorizedPages,
  getSurahByNumber,
} from '../../data/quranSurahs.ts';
import {
  getCachedStudentProfile,
  saveStudentProfilesCache,
  type CachedStudentProfile,
} from '../../db/offlineDb.ts';
import type { Student, StudentStatus } from '../../types/itqan.ts';
import { arabicIncludes } from '../../utils/arabic.ts';
import { exportArabicTableToPdf, exportToExcel } from '../../utils/exportTools.ts';
import { EmptyState, Modal, PageHeader } from '../ui/CommonUI.tsx';

const STUDENT_STATUSES: StudentStatus[] = ['جديد', 'منتظم', 'منقطع', 'موقوف', 'منقول', 'متخرج', 'مؤرشف'];

const PROFILE_TABS = [
  'البيانات الشخصية',
  'الحضور والغياب',
  'التسميع اليومي',
  'الحفظ والمراجعة',
  'الاختبارات',
  'النتائج',
  'الشهادات',
  'الخطط القرآنية',
  'الملاحظات',
  'سجل النقل',
  'التقارير',
] as const;

export const StudentsModule: React.FC = () => {
  const {
    user,
    bundle,
    isOnline,
    isLocalOfflineSession,
    cachedProfilesCount,
    selectedCenterFilter,
    mutateRecord,
    createOrUpdateUser,
    hasPermission,
    notifyToast,
    activeStudentIdForProfile,
    setActiveStudentIdForProfile,
    openCertificateStudioForStudents,
  } = useItqan();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [circleFilter, setCircleFilter] = useState<string>('all');
  const [teacherFilter, setTeacherFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [cachedProfileEntry, setCachedProfileEntry] = useState<CachedStudentProfile | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [transferStudent, setTransferStudent] = useState<Student | null>(null);
  const [transferTarget, setTransferTarget] = useState({ center_id: '', circle_id: '', teacher_id: '', reason: '' });
  const [deleteTargets, setDeleteTargets] = useState<Student[]>([]);
  const [deletingStudents, setDeletingStudents] = useState(false);
  const [activeTab, setActiveTab] = useState<(typeof PROFILE_TABS)[number]>('البيانات الشخصية');

  const [form, setForm] = useState({
    center_id: '',
    full_name: '',
    national_id: '',
    birth_date: '',
    phone: '',
    teacher_id: '',
    circle_id: '',
    guardian_name: '',
    guardian_phone: '',
    address: '',
    school_grade: '',
    enrolled_at: new Date().toISOString().slice(0, 10),
    previous_memorization: '',
    tajweed_level: 'متوسط',
    status: 'منتظم' as StudentStatus,
    notes: '',
    temp_password: '',
  });

  const canEdit = hasPermission('manage_students');
  const canIssueCert = hasPermission('issue_certificates');

  const filteredStudents = useMemo(() => {
    if (!bundle) return [];
    return bundle.students.filter((s) => {
      if (selectedCenterFilter !== 'all' && s.center_id !== selectedCenterFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (circleFilter !== 'all' && s.circle_id !== circleFilter) return false;
      if (teacherFilter !== 'all' && s.teacher_id !== teacherFilter) return false;
      if (query.trim()) {
        const hit =
          arabicIncludes(s.full_name, query) ||
          arabicIncludes(s.national_id, query) ||
          arabicIncludes(s.phone, query) ||
          arabicIncludes(s.guardian_phone, query);
        if (!hit) return false;
      }
      return true;
    });
  }, [bundle, selectedCenterFilter, statusFilter, circleFilter, teacherFilter, query]);

  useEffect(() => {
    if (!activeStudentIdForProfile) {
      setCachedProfileEntry(null);
      return;
    }
    let cancelled = false;
    void getCachedStudentProfile(activeStudentIdForProfile)
      .then((entry) => {
        if (!cancelled) setCachedProfileEntry(entry);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeStudentIdForProfile, bundle]);

  if (!bundle) return null;

  const liveProfileStudent = activeStudentIdForProfile
    ? bundle.students.find((s) => s.id === activeStudentIdForProfile) || null
    : null;
  const profileStudent = liveProfileStudent || cachedProfileEntry?.student || null;

  const isTeacherRole = user?.role === 'teacher';
  const ownTeacherEntityId = isTeacherRole
    ? user?.linked_entity_id || bundle.teachers.find((t) => t.national_id === user?.national_id)?.id || ''
    : '';

  const availableTeachers = bundle.teachers.filter((t) => {
    if (isTeacherRole && ownTeacherEntityId) return t.id === ownTeacherEntityId;
    return !form.center_id || t.center_id === form.center_id;
  });
  // Dynamic circle list filtered automatically when selecting a teacher!
  const availableCircles = bundle.circles.filter((c) => {
    if (form.center_id && c.center_id !== form.center_id) return false;
    if (form.teacher_id) {
      return c.teacher_id === form.teacher_id || c.substitute_teacher_id === form.teacher_id;
    }
    return true;
  });

  const openCreate = () => {
    const defaultCenter =
      user?.center_id ||
      (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || '');
    const defaultTeacherId = isTeacherRole
      ? ownTeacherEntityId
      : bundle.teachers.find((t) => t.center_id === defaultCenter)?.id || '';
    const firstCircle = bundle.circles.find(
      (c) =>
        (!defaultCenter || c.center_id === defaultCenter) &&
        (c.teacher_id === defaultTeacherId || c.substitute_teacher_id === defaultTeacherId)
    );
    setEditing(null);
    setForm({
      center_id: defaultCenter,
      full_name: '',
      national_id: '',
      birth_date: '',
      phone: '',
      teacher_id: defaultTeacherId,
      circle_id: firstCircle?.id || '',
      guardian_name: '',
      guardian_phone: '',
      address: '',
      school_grade: '',
      enrolled_at: new Date().toISOString().slice(0, 10),
      previous_memorization: '',
      tajweed_level: 'متوسط',
      status: 'جديد',
      notes: '',
      temp_password: '',
    });
    setFormOpen(true);
  };

  const openEdit = (s: Student) => {
    setEditing(s);
    setForm({
      center_id: s.center_id,
      full_name: s.full_name,
      national_id: s.national_id,
      birth_date: s.birth_date,
      phone: s.phone,
      teacher_id: s.teacher_id || '',
      circle_id: s.circle_id || '',
      guardian_name: s.guardian_name,
      guardian_phone: s.guardian_phone,
      address: s.address,
      school_grade: s.school_grade,
      enrolled_at: s.enrolled_at,
      previous_memorization: s.previous_memorization,
      tajweed_level: s.tajweed_level,
      status: s.status,
      notes: s.notes,
      temp_password: '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const nid = form.national_id.trim();
    const dup = bundle.students.find((s) => s.national_id === nid && s.id !== editing?.id);
    if (dup) {
      notifyToast('رقم الهوية مسجل لطالب آخر مسبقًا', 'error');
      return;
    }

    const resolvedCenterId = (isTeacherRole && user?.center_id) || form.center_id;
    const resolvedTeacherId = (isTeacherRole && ownTeacherEntityId) || form.teacher_id || null;
    const id = editing?.id || `std-${crypto.randomUUID().slice(0, 8)}`;
    await mutateRecord('students', 'upsert', {
      id,
      center_id: resolvedCenterId,
      full_name: form.full_name.trim(),
      national_id: nid,
      birth_date: form.birth_date,
      phone: form.phone.trim(),
      teacher_id: resolvedTeacherId,
      circle_id: form.circle_id || null,
      guardian_name: form.guardian_name.trim(),
      guardian_phone: form.guardian_phone.trim(),
      address: form.address.trim(),
      school_grade: form.school_grade.trim(),
      enrolled_at: form.enrolled_at,
      previous_memorization: form.previous_memorization.trim(),
      tajweed_level: form.tajweed_level,
      status: form.status,
      notes: form.notes.trim(),
      transfer_history: editing?.transfer_history || [],
      version: editing?.version || 0,
      created_at: editing?.created_at || new Date().toISOString(),
    });

    if (isOnline && !isLocalOfflineSession && form.temp_password.trim().length >= 6) {
      try {
        await createOrUpdateUser({
          national_id: nid,
          full_name: form.full_name.trim(),
          role: 'student',
          center_id: resolvedCenterId,
          phone: form.phone.trim(),
          birth_date: form.birth_date,
          job_title: 'طالب',
          temp_password: form.temp_password.trim(),
          linked_entity_id: id,
          source: 'إدارة الطلاب',
        });
      } catch (err) {
        notifyToast(err instanceof Error ? err.message : 'تم حفظ الطالب دون إنشاء حساب الدخول', 'warning');
      }
    }

    notifyToast(editing ? 'تم تحديث ملف الطالب بنجاح' : 'تم تسجيل الطالب بنجاح');
    setFormOpen(false);
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferStudent) return;
    const history = [
      ...(transferStudent.transfer_history || []),
      {
        date: new Date().toISOString().slice(0, 10),
        from_center_id: transferStudent.center_id,
        to_center_id: transferTarget.center_id || transferStudent.center_id,
        from_circle_id: transferStudent.circle_id,
        to_circle_id: transferTarget.circle_id || null,
        reason: transferTarget.reason || 'نقل إداري',
      },
    ];
    await mutateRecord('students', 'upsert', {
      ...transferStudent,
      center_id: transferTarget.center_id || transferStudent.center_id,
      circle_id: transferTarget.circle_id || null,
      teacher_id: transferTarget.teacher_id || null,
      status: transferTarget.center_id !== transferStudent.center_id ? 'منقول' : transferStudent.status,
      transfer_history: history,
    });
    notifyToast('تم تنفيذ نقل الطالب وتسجيله في سجل النقل');
    setTransferStudent(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkArchive = async () => {
    for (const id of selectedIds) {
      const s = bundle.students.find((x) => x.id === id);
      if (s) {
        await mutateRecord('students', 'upsert', { ...s, status: 'مؤرشف' });
      }
    }
    notifyToast(`تمت أرشفة ${selectedIds.length} طلاب`);
    setSelectedIds([]);
  };

  const handleConfirmDeleteStudents = async () => {
    if (deleteTargets.length === 0 || deletingStudents) return;
    setDeletingStudents(true);
    try {
      const deletedSet = new Set<string>();
      for (const st of deleteTargets) {
        await mutateRecord('students', 'delete', { ...st });
        deletedSet.add(st.id);
      }
      setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      if (activeStudentIdForProfile && deletedSet.has(activeStudentIdForProfile)) {
        setActiveStudentIdForProfile(null);
      }
      notifyToast(
        deleteTargets.length === 1
          ? `تم حذف الطالب ${deleteTargets[0].full_name} بنجاح`
          : `تم حذف ${deleteTargets.length} طلاب بنجاح`,
        'info'
      );
      setDeleteTargets([]);
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر حذف الطالب حاليًا', 'error');
    } finally {
      setDeletingStudents(false);
    }
  };

  const handleExportSelectedExcel = () => {
    const list =
      selectedIds.length > 0 ? filteredStudents.filter((s) => selectedIds.includes(s.id)) : filteredStudents;
    exportToExcel(
      list.map((s) => ({
        'الاسم رباعيًا': s.full_name,
        'رقم الهوية': s.national_id,
        'المركز': bundle.centers.find((c) => c.id === s.center_id)?.name || '',
        'الحلقة': bundle.circles.find((c) => c.id === s.circle_id)?.name || '',
        'المحفظ': bundle.teachers.find((t) => t.id === s.teacher_id)?.full_name || '',
        'الحالة': s.status,
        'جوال ولي الأمر': s.guardian_phone,
      })),
      'الطلاب',
      'كشف_الطلاب_إتقان'
    );
  };

  const openWhatsAppGuardian = (s: Student) => {
    const cleanPhone = (s.guardian_phone || s.phone).replace(/[^0-9]/g, '');
    if (!cleanPhone) {
      notifyToast('لا يوجد رقم جوال مسجل لولي الأمر', 'warning');
      return;
    }
    const intl = cleanPhone.startsWith('0') ? `2${cleanPhone}` : cleanPhone;
    const msg = encodeURIComponent(
      `السلام عليكم ورحمة الله وبركاته، ولي أمر الطالب الكريم ${s.full_name}، تحية طيبة من إدارة ${
        bundle.centers.find((c) => c.id === s.center_id)?.name || 'مركز التحفيظ'
      }.`
    );
    const link = document.createElement('a');
    link.href = `https://wa.me/${intl}?text=${msg}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  const deleteConfirmModal = (
    <Modal
      open={deleteTargets.length > 0}
      onClose={() => !deletingStudents && setDeleteTargets([])}
      title={deleteTargets.length === 1 ? 'تأكيد حذف الطالب' : `تأكيد حذف ${deleteTargets.length} طلاب`}
      maxWidth="max-w-md"
    >
      {deleteTargets.length > 0 && (
        <div className="space-y-4 text-xs sm:text-sm">
          {deleteTargets.length === 1 ? (
            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
              هل تريد حذف الطالب <strong>{deleteTargets[0].full_name}</strong> ({deleteTargets[0].national_id}) نهائيًا
              من القوائم النشطة؟ سيؤدي ذلك إلى إزالة سجلات التسميع والحضور والنتائج المرتبطة به وإيقاف حساب دخوله إن وجد.
              إذا كنت ترغب في الاحتفاظ بسجله، يمكنك اختيار <strong>أرشفة</strong> بدلًا من الحذف.
            </p>
          ) : (
            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
              هل تريد حذف <strong>{deleteTargets.length} طلاب</strong> نهائيًا من القوائم النشطة؟ سيؤدي ذلك إلى إزالة
              سجلات التسميع والحضور والنتائج المرتبطة بهم وإيقاف حسابات دخولهم إن وجدت.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={deletingStudents}
              onClick={() => setDeleteTargets([])}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
            >
              تراجع
            </button>
            <button
              type="button"
              data-testid="confirm-delete-student-btn"
              disabled={deletingStudents}
              onClick={handleConfirmDeleteStudents}
              className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {deletingStudents ? 'جاري الحذف...' : 'تأكيد الحذف'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );

  // Student Profile View
  if (profileStudent) {
    const center = bundle.centers.find((c) => c.id === profileStudent.center_id);
    const circle = bundle.circles.find((c) => c.id === profileStudent.circle_id);
    const teacher = bundle.teachers.find((t) => t.id === profileStudent.teacher_id);
    const stAttendance = liveProfileStudent
      ? bundle.attendance_records.filter((r) => r.student_id === profileStudent.id)
      : cachedProfileEntry?.attendance_records || [];
    const stRecitations = liveProfileStudent
      ? bundle.recitations.filter((r) => r.student_id === profileStudent.id)
      : cachedProfileEntry?.recitations || [];
    const stProgress = computeStudentQuranProgress(stRecitations);
    const stResults = liveProfileStudent
      ? bundle.exam_results.filter((er) => er.student_id === profileStudent.id)
      : cachedProfileEntry?.exam_results || [];
    const stCerts = liveProfileStudent
      ? bundle.certificates.filter((c) => c.student_id === profileStudent.id)
      : cachedProfileEntry?.certificates || [];
    const stPlans = liveProfileStudent
      ? bundle.memorization_plans.filter(
          (p) =>
            (p.target_type === 'student' && p.target_id === profileStudent.id) ||
            (p.target_type === 'circle' && p.target_id === profileStudent.circle_id)
        )
      : cachedProfileEntry?.plans || [];

    const centerDisplayName = center?.name || cachedProfileEntry?.center_name || '—';
    const circleDisplayName = circle?.name || cachedProfileEntry?.circle_name || 'بدون حلقة';
    const teacherDisplayName = teacher?.full_name || cachedProfileEntry?.teacher_name || 'غير محدد';

    const handleCacheSingleProfile = async () => {
      const entry: CachedStudentProfile = {
        student_id: profileStudent.id,
        student: profileStudent,
        center_name: centerDisplayName,
        circle_name: circleDisplayName,
        teacher_name: teacherDisplayName,
        stats: {
          unique_ayahs: stProgress.uniqueAyahsMemorized,
          completion_percent: stProgress.completionPercent,
          completed_surahs_count: stProgress.completedSurahs.length,
          review_level: stProgress.reviewLevel,
          attendance_count: stAttendance.length,
          recitation_count: stRecitations.length,
        },
        attendance_records: stAttendance,
        recitations: stRecitations,
        exam_results: stResults.map((er) => {
          const ex = bundle.exams.find((e) => e.id === er.exam_id);
          return { ...er, exam_name: ex?.name, exam_date: ex?.date };
        }),
        certificates: stCerts,
        plans: stPlans,
        cached_at: new Date().toISOString(),
      };
      await saveStudentProfilesCache([entry]);
      setCachedProfileEntry(entry);
      notifyToast('تم حفظ وتحديث ملف الطالب محليًا للعرض دون إنترنت', 'success');
    };

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => setActiveStudentIdForProfile(null)}
              className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline mb-1"
            >
              ← العودة إلى قائمة الطلاب
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">{profileStudent.full_name}</h1>
              {cachedProfileEntry && (
                <span
                  data-testid="student-profile-cached-badge"
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  <Database className="w-3 h-3" />
                  <span>محفوظ للعرض دون إنترنت</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {centerDisplayName} · {circleDisplayName} · المحفظ: {teacherDisplayName} · {profileStudent.status}
              {cachedProfileEntry ? ` · آخر تحديث محلي: ${cachedProfileEntry.cached_at.replace('T', ' ').slice(11, 16)}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleCacheSingleProfile}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Database className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
              <span>تحديث التخزين المحلي للملف</span>
            </button>
            <button
              type="button"
              onClick={() => openWhatsAppGuardian(profileStudent)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <MessageCircle className="w-4 h-4 text-emerald-600" />
              <span>مراسلة ولي الأمر</span>
            </button>
            {canIssueCert && (
              <button
                type="button"
                data-testid="student-profile-issue-certificate-btn"
                onClick={() => openCertificateStudioForStudents([profileStudent.id])}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5A059] bg-[#C5A059]/12 px-3.5 py-2 text-xs font-bold text-[#7C5A1E] dark:text-[#E5C785] hover:bg-[#C5A059]/20"
              >
                <Award className="w-4 h-4 text-[#C5A059]" />
                <span>إصدار شهادة للطالب</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                exportArabicTableToPdf({
                  title: `ملف الطالب: ${profileStudent.full_name}`,
                  subtitle: `${center?.name || ''} · ${circle?.name || ''} · الإنجاز القرآني: ${stProgress.completionPercent}%`,
                  columns: ['التاريخ', 'السورة', 'الآيات', 'النوع', 'التقييم'],
                  rows: stRecitations.map((r) => [
                    r.date,
                    getSurahByNumber(r.surah_number)?.nameAr || r.surah_number,
                    `${r.from_ayah} - ${r.to_ayah}`,
                    r.type,
                    r.rating,
                  ]),
                  fileName: `ملف_${profileStudent.full_name}`,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
            >
              <Printer className="w-4 h-4" />
              <span>تصدير PDF / طباعة</span>
            </button>
            {canEdit && liveProfileStudent && (
              <button
                type="button"
                data-testid="student-profile-delete-btn"
                onClick={() => setDeleteTargets([liveProfileStudent])}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60"
              >
                <Trash2 className="w-4 h-4" />
                <span>حذف الطالب</span>
              </button>
            )}
          </div>
        </div>

        {/* 11-Tab Navigation */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800 no-print">
          {PROFILE_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`px-3 py-2 rounded-t-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                activeTab === tab
                  ? 'bg-[#064E3B] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          {activeTab === 'البيانات الشخصية' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {[
                ['الاسم رباعيًا', profileStudent.full_name],
                ['رقم الهوية', profileStudent.national_id],
                ['تاريخ الميلاد', profileStudent.birth_date || '—'],
                ['جوال الطالب', profileStudent.phone || '—'],
                ['اسم ولي الأمر', profileStudent.guardian_name || '—'],
                ['جوال ولي الأمر', profileStudent.guardian_phone || '—'],
                ['العنوان', profileStudent.address || '—'],
                ['المرحلة الدراسية', profileStudent.school_grade || '—'],
                ['تاريخ التسجيل', profileStudent.enrolled_at || '—'],
                ['الحفظ السابق', profileStudent.previous_memorization || '—'],
                ['مستوى التجويد', profileStudent.tajweed_level || '—'],
                ['الحالة', profileStudent.status],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <p className="text-slate-500 dark:text-slate-400">{k}</p>
                  <p className="font-bold text-slate-900 dark:text-white mt-1">{v}</p>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'الحضور والغياب' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">إجمالي الجلسات المسجلة: {stAttendance.length}</p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {stAttendance.map((a) => (
                  <div key={a.id} className="py-2.5 flex items-center justify-between text-xs">
                    <span className="font-mono-num">{a.date}</span>
                    <span className="font-semibold">{a.status}</span>
                    <span className="text-slate-500">{a.reason || '—'}</span>
                  </div>
                ))}
                {stAttendance.length === 0 && <p className="text-xs text-slate-500 py-4">لا توجد سجلات حضور</p>}
              </div>
            </div>
          )}

          {(activeTab === 'التسميع اليومي' || activeTab === 'الحفظ والمراجعة') && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 p-3">
                  <p className="text-slate-500">صفحات الحفظ اليوم</p>
                  <p className="text-lg font-bold mt-1 text-[#064E3B] dark:text-emerald-400 tabular-nums">
                    {formatPagesCount(stProgress.todayPagesMemorized)} ص
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 p-3">
                  <p className="text-slate-500">إجمالي الصفحات المحفوظة</p>
                  <p className="text-lg font-bold mt-1 tabular-nums">
                    {formatPagesCount(stProgress.totalPagesMemorized)} ص
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                  <p className="text-slate-500">الآيات المحفوظة (دون تكرار)</p>
                  <p className="text-lg font-bold mt-1 tabular-nums">{stProgress.uniqueAyahsMemorized}</p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                  <p className="text-slate-500">نسبة الإنجاز</p>
                  <p className="text-lg font-bold mt-1 tabular-nums">{stProgress.completionPercent}%</p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                  <p className="text-slate-500">السور المكتملة</p>
                  <p className="text-lg font-bold mt-1 tabular-nums">{stProgress.completedSurahs.length}</p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                  <p className="text-slate-500">مستوى المراجعة</p>
                  <p className="text-sm font-bold mt-1">{stProgress.reviewLevel}</p>
                </div>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {stRecitations.map((r) => {
                  const pCount = getRecitationMemorizedPages(r);
                  return (
                  <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono-num text-slate-500">{r.date}</span>
                    <span className="font-bold">
                      {getSurahByNumber(r.surah_number)?.nameAr} ({r.from_ayah} - {r.to_ayah})
                    </span>
                    <span>{r.type}{pCount > 0 ? ` · ${formatPagesCount(pCount)} صفحة` : ''}</span>
                    <span className="font-semibold text-[#064E3B] dark:text-emerald-400">{r.rating}</span>
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          {(activeTab === 'الاختبارات' || activeTab === 'النتائج') && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {stResults.map((er) => {
                const ex = bundle.exams.find((e) => e.id === er.exam_id);
                return (
                  <div key={er.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">{ex?.name || 'اختبار'}</p>
                      <p className="text-slate-500">{ex?.date} · {er.status}</p>
                    </div>
                    <div className="font-mono-num font-bold">
                      {er.percentage}% · {er.grade} ({er.passed ? 'ناجح' : 'راسب'})
                    </div>
                  </div>
                );
              })}
              {stResults.length === 0 && <p className="text-slate-500 py-4">لا توجد اختبارات مرصودة</p>}
            </div>
          )}

          {activeTab === 'الشهادات' && (
            <div className="space-y-3 text-xs">
              {canIssueCert && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => openCertificateStudioForStudents([profileStudent.id])}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
                  >
                    <Award className="w-4 h-4 text-[#C5A059]" />
                    <span>إصدار شهادة جديدة لهذا الطالب</span>
                  </button>
                </div>
              )}
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {stCerts.map((c) => (
                  <div key={c.id} className="py-3 flex items-center justify-between">
                    <div>
                      <p className="font-bold">{c.title}</p>
                      <p className="text-slate-500 font-mono-num">{c.serial_number} · {c.issue_date}</p>
                    </div>
                    <span className="font-semibold">{c.grade || c.type}</span>
                  </div>
                ))}
                {stCerts.length === 0 && <p className="text-slate-500 py-4">لا توجد شهادات صادرة بعد</p>}
              </div>
            </div>
          )}

          {activeTab === 'الخطط القرآنية' && (
            <div className="space-y-3 text-xs">
              {stPlans.map((p) => (
                <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <div className="flex justify-between font-bold">
                    <span>{p.name}</span>
                    <span>{p.progress_percent}%</span>
                  </div>
                  <p className="text-slate-500 mt-1">الحفظ اليومي: {p.daily_mem} · المراجعة: {p.daily_review}</p>
                </div>
              ))}
              {stPlans.length === 0 && <p className="text-slate-500 py-4">لا توجد خطط مخصصة حاليًا</p>}
            </div>
          )}

          {activeTab === 'الملاحظات' && (
            <div className="space-y-2 text-xs">
              <p className="font-semibold">الملاحظات العامة:</p>
              <p className="text-slate-600 dark:text-slate-300">{profileStudent.notes || 'لا توجد ملاحظات'}</p>
              <p className="font-semibold pt-3">ملاحظات المحفظ في التسميع:</p>
              {stRecitations
                .filter((r) => r.notes)
                .map((r) => (
                  <p key={r.id} className="text-slate-600 dark:text-slate-300">
                    {r.date}: {r.notes}
                  </p>
                ))}
            </div>
          )}

          {activeTab === 'سجل النقل' && (
            <div className="space-y-2 text-xs">
              {(profileStudent.transfer_history || []).map((t, i) => (
                <div key={i} className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3 flex justify-between">
                  <span>
                    من {bundle.centers.find((c) => c.id === t.from_center_id)?.name || t.from_center_id} إلى{' '}
                    {bundle.centers.find((c) => c.id === t.to_center_id)?.name || t.to_center_id}
                  </span>
                  <span className="text-slate-500 font-mono-num">{t.date} · {t.reason}</span>
                </div>
              ))}
              {(!profileStudent.transfer_history || profileStudent.transfer_history.length === 0) && (
                <p className="text-slate-500 py-4">لا توجد حركات نقل مسجلة</p>
              )}
            </div>
          )}

          {activeTab === 'التقارير' && (
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة الملف</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportToExcel(
                    stRecitations.map((r) => ({
                      التاريخ: r.date,
                      السورة: getSurahByNumber(r.surah_number)?.nameAr || '',
                      من: r.from_ayah,
                      إلى: r.to_ayah,
                      النوع: r.type,
                      التقييم: r.rating,
                    })),
                    'تسميع الطالب',
                    `سجل_${profileStudent.full_name}`
                  )
                }
                className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white"
              >
                <span>تصدير Excel</span>
              </button>
            </div>
          )}
        </div>
        {deleteConfirmModal}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="إدارة الطلاب"
        subtitle={`إجمالي الطلاب المطابقين: ${filteredStudents.length} · مخبأ للعرض دون إنترنت: ${cachedProfilesCount} ملف`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportSelectedExcel}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              تصدير Excel
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة طالب</span>
              </button>
            )}
          </div>
        }
      />

      {/* Filters Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="بحث بالاسم أو الهوية أو الجوال..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-9 pl-3 py-2.5 text-xs"
          />
        </div>
        <select
          value={circleFilter}
          onChange={(e) => setCircleFilter(e.target.value)}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs"
        >
          <option value="all">جميع الحلقات</option>
          {bundle.circles.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={teacherFilter}
          onChange={(e) => setTeacherFilter(e.target.value)}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs"
        >
          <option value="all">جميع المحفظين</option>
          {bundle.teachers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs"
        >
          <option value="all">جميع الحالات</option>
          {STUDENT_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {selectedIds.length > 0 && (canEdit || canIssueCert) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#064E3B]/30 bg-emerald-50/60 dark:bg-emerald-950/30 px-4 py-2.5 text-xs">
          <span className="font-semibold">تم تحديد {selectedIds.length} طلاب</span>
          <div className="flex flex-wrap gap-2">
            {canIssueCert && (
              <button
                type="button"
                onClick={() => openCertificateStudioForStudents(selectedIds)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#064E3B] text-white px-3 py-1.5 font-semibold"
              >
                <Award className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>إصدار شهادات للمحددين ({selectedIds.length})</span>
              </button>
            )}
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={handleBulkArchive}
                  className="rounded-lg bg-slate-800 text-white px-3 py-1.5 font-semibold"
                >
                  أرشفة المحددين
                </button>
                <button
                  type="button"
                  data-testid="bulk-delete-students-btn"
                  onClick={() =>
                    setDeleteTargets(bundle.students.filter((st) => selectedIds.includes(st.id)))
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600 text-white px-3 py-1.5 font-semibold hover:bg-rose-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف المحددين</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            >
              إلغاء التحديد
            </button>
          </div>
        </div>
      )}

      {filteredStudents.length === 0 ? (
        <EmptyState
          icon={<Users className="w-6 h-6" />}
          title="لا يوجد طلاب مطابقون"
          description="أضف طالبًا جديدًا أو عدّل معايير البحث والتصفية."
          actionLabel={canEdit ? 'إضافة طالب' : undefined}
          onAction={canEdit ? openCreate : undefined}
        />
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-3 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === filteredStudents.length && filteredStudents.length > 0}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? filteredStudents.map((s) => s.id) : [])
                      }
                    />
                  </th>
                  <th className="py-3 px-3 font-semibold">الطالب</th>
                  <th className="py-3 px-3 font-semibold">رقم الهوية</th>
                  <th className="py-3 px-3 font-semibold">الحلقة والمحفظ</th>
                  <th className="py-3 px-3 font-semibold">صفحات الحفظ</th>
                  <th className="py-3 px-3 font-semibold">ولي الأمر</th>
                  <th className="py-3 px-3 font-semibold">الحالة</th>
                  <th className="py-3 px-3 font-semibold">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredStudents.map((s) => {
                  const cir = bundle.circles.find((c) => c.id === s.circle_id);
                  const tch = bundle.teachers.find((t) => t.id === s.teacher_id);
                  const ctr = bundle.centers.find((c) => c.id === s.center_id);
                  const stPages = aggregateMemorizedPages(bundle.recitations.filter((r) => r.student_id === s.id));
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(s.id)}
                          onChange={() => toggleSelect(s.id)}
                        />
                      </td>
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => setActiveStudentIdForProfile(s.id)}
                          className="font-bold text-slate-900 dark:text-white hover:text-[#064E3B] dark:hover:text-emerald-400 text-right"
                        >
                          {s.full_name}
                        </button>
                        <p className="text-[11px] text-slate-500">{ctr?.name} · {s.school_grade || '—'}</p>
                      </td>
                      <td className="py-3 px-3 font-mono-num text-xs text-slate-600 dark:text-slate-300">
                        {s.national_id}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">{cir?.name || 'غير مسكن'}</p>
                        <p className="text-slate-500">{tch?.full_name || '—'}</p>
                      </td>
                      <td className="py-3 px-3 font-mono-num text-xs">
                        <p className="font-bold text-[#064E3B] dark:text-emerald-400">
                          اليوم {formatPagesCount(stPages.todayPages)} ص
                        </p>
                        <p className="text-slate-500">
                          الإجمالي {formatPagesCount(stPages.totalPages)} ص
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs">
                        <p>{s.guardian_name || '—'}</p>
                        <p className="font-mono-num text-slate-500">{s.guardian_phone || s.phone}</p>
                      </td>
                      <td className="py-3 px-3 text-xs font-semibold">
                        <span
                          className={
                            s.status === 'منقطع' || s.status === 'موقوف'
                              ? 'text-rose-600 dark:text-rose-400'
                              : s.status === 'مؤرشف'
                              ? 'text-slate-400'
                              : 'text-[#064E3B] dark:text-emerald-400'
                          }
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setActiveStudentIdForProfile(s.id)}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="ملف الطالب"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(s)}
                                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="تعديل"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setTransferStudent(s);
                                  setTransferTarget({
                                    center_id: s.center_id,
                                    circle_id: s.circle_id || '',
                                    teacher_id: s.teacher_id || '',
                                    reason: '',
                                  });
                                }}
                                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="نقل طالب"
                              >
                                <ArrowRightLeft className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  mutateRecord('students', 'upsert', {
                                    ...s,
                                    status: s.status === 'مؤرشف' || s.status === 'منقطع' ? 'منتظم' : 'مؤرشف',
                                  })
                                }
                                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title={s.status === 'مؤرشف' || s.status === 'منقطع' ? 'إعادة تفعيل' : 'أرشفة'}
                              >
                                {s.status === 'مؤرشف' || s.status === 'منقطع' ? (
                                  <RefreshCw className="w-4 h-4 text-emerald-600" />
                                ) : (
                                  <Archive className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                data-testid={`delete-student-${s.id}`}
                                onClick={() => setDeleteTargets([s])}
                                className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                title="حذف الطالب"
                                aria-label="حذف الطالب"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => openWhatsAppGuardian(s)}
                            className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                            title="WhatsApp ولي الأمر"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </button>
                          {s.guardian_phone && (
                            <a
                              href={`tel:${s.guardian_phone}`}
                              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="اتصال"
                            >
                              <Phone className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Student Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `تعديل بيانات: ${editing.full_name}` : 'تسجيل طالب جديد'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">اسم الطالب رباعيًا *</label>
              <input
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">رقم الهوية *</label>
              <input
                required
                value={form.national_id}
                onChange={(e) => setForm({ ...form, national_id: e.target.value })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المركز *</label>
              <select
                required
                disabled={isTeacherRole && Boolean(user?.center_id)}
                value={form.center_id}
                onChange={(e) => setForm({ ...form, center_id: e.target.value, teacher_id: '', circle_id: '' })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm disabled:opacity-75"
              >
                {bundle.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المحفظ (تصفية تلقائية للحلقات)</label>
              <select
                disabled={isTeacherRole && Boolean(ownTeacherEntityId)}
                value={form.teacher_id}
                onChange={(e) => {
                  const tchId = e.target.value;
                  const firstMatch = bundle.circles.find(
                    (c) => (!form.center_id || c.center_id === form.center_id) && c.teacher_id === tchId
                  );
                  setForm({ ...form, teacher_id: tchId, circle_id: firstMatch?.id || '' });
                }}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm disabled:opacity-75"
              >
                {!isTeacherRole && <option value="">اختر المحفظ</option>}
                {availableTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الحلقة</label>
              <select
                value={form.circle_id}
                onChange={(e) => setForm({ ...form, circle_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="">اختر الحلقة</option>
                {availableCircles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تاريخ الميلاد</label>
              <input
                type="date"
                value={form.birth_date}
                onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">جوال الطالب</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حالة الطالب</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as StudentStatus })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                {STUDENT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">اسم ولي الأمر</label>
              <input
                value={form.guardian_name}
                onChange={(e) => setForm({ ...form, guardian_name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">جوال ولي الأمر</label>
              <input
                value={form.guardian_phone}
                onChange={(e) => setForm({ ...form, guardian_phone: e.target.value })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المرحلة الدراسية</label>
              <input
                value={form.school_grade}
                onChange={(e) => setForm({ ...form, school_grade: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">مقدار الحفظ السابق</label>
              <input
                value={form.previous_memorization}
                onChange={(e) => setForm({ ...form, previous_memorization: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">مستوى التجويد</label>
              <select
                value={form.tajweed_level}
                onChange={(e) => setForm({ ...form, tajweed_level: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="مبتدئ">مبتدئ</option>
                <option value="متوسط">متوسط</option>
                <option value="جيد">جيد</option>
                <option value="جيد جدًا">جيد جدًا</option>
                <option value="متقدم">متقدم</option>
                <option value="متقن">متقن</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تاريخ التسجيل</label>
              <input
                type="date"
                value={form.enrolled_at}
                onChange={(e) => setForm({ ...form, enrolled_at: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">العنوان</label>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div className={!isOnline || isLocalOfflineSession ? 'opacity-50' : ''}>
              <label className="block text-xs font-semibold mb-1">
                كلمة مرور مؤقتة لحساب الطالب (اختياري)
                {(!isOnline || isLocalOfflineSession) && ' — يتطلب اتصالًا بالخادم'}
              </label>
              <input
                type="password"
                disabled={!isOnline || isLocalOfflineSession}
                value={form.temp_password}
                onChange={(e) => setForm({ ...form, temp_password: e.target.value })}
                placeholder={!isOnline || isLocalOfflineSession ? 'متاح عند الاتصال بالخادم فقط' : '6 أحرف+ لتفعيل الدخول'}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm disabled:cursor-not-allowed"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">ملاحظات</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#064E3B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
            >
              حفظ الطالب
            </button>
          </div>
        </form>
      </Modal>

      {/* Transfer Student Modal */}
      <Modal
        open={!!transferStudent}
        onClose={() => setTransferStudent(null)}
        title={transferStudent ? `نقل الطالب: ${transferStudent.full_name}` : ''}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleTransfer} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">المركز المستهدف</label>
            <select
              value={transferTarget.center_id}
              onChange={(e) =>
                setTransferTarget({ ...transferTarget, center_id: e.target.value, circle_id: '', teacher_id: '' })
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            >
              {bundle.centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">الحلقة الجديدة</label>
            <select
              value={transferTarget.circle_id}
              onChange={(e) => {
                const c = bundle.circles.find((x) => x.id === e.target.value);
                setTransferTarget({
                  ...transferTarget,
                  circle_id: e.target.value,
                  teacher_id: c?.teacher_id || '',
                });
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            >
              <option value="">بدون حلقة</option>
              {bundle.circles
                .filter((c) => c.center_id === transferTarget.center_id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">سبب النقل</label>
            <input
              required
              value={transferTarget.reason}
              onChange={(e) => setTransferTarget({ ...transferTarget, reason: e.target.value })}
              placeholder="مثال: انتقال السكن / ترقية مستوى"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e]"
          >
            تأكيد النقل
          </button>
        </form>
      </Modal>

      {deleteConfirmModal}
    </div>
  );
};
