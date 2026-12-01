import React, { useMemo, useState } from 'react';
import { BookOpen, Edit3, Eye, Plus, Power, ShieldAlert, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import { aggregateMemorizedPages, formatPagesCount } from '../../data/quranSurahs.ts';
import type { Circle, Teacher, UserAccount } from '../../types/itqan.ts';
import { ConfirmDeleteModal, EmptyState, Modal, PageHeader } from '../ui/CommonUI.tsx';

const WEEK_DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

export const TeachersModule: React.FC = () => {
  const {
    user,
    bundle,
    isOnline,
    isLocalOfflineSession,
    selectedCenterFilter,
    mutateRecord,
    createOrUpdateUser,
    toggleUserStatus,
    hasPermission,
    notifyToast,
  } = useItqan();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [viewingTeacher, setViewingTeacher] = useState<Teacher | null>(null);
  const [busyTeacherUserId, setBusyTeacherUserId] = useState<string | null>(null);
  const [confirmDeleteTeacher, setConfirmDeleteTeacher] = useState<Teacher | null>(null);
  const [deletingTeacher, setDeletingTeacher] = useState(false);

  const [form, setForm] = useState({
    center_id: '',
    full_name: '',
    national_id: '',
    birth_date: '',
    phone: '',
    qiraat_courses: '',
    academic_qualification: '',
    ijazat: '',
    memorization_amount: 'القرآن الكريم كاملًا',
    experience_years: 3,
    start_date: new Date().toISOString().slice(0, 10),
    training_courses: '',
    employment_status: 'نشط' as Teacher['employment_status'],
    account_status: 'نشط' as 'نشط' | 'موقوف',
    notes: '',
    temp_password: '',
  });

  const canEdit = hasPermission('manage_teachers');

  const filteredTeachers = useMemo(() => {
    if (!bundle) return [];
    return bundle.teachers.filter((t) => selectedCenterFilter === 'all' || t.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);

  if (!bundle) return null;

  const findLinkedUser = (t: Teacher): UserAccount | undefined =>
    bundle.users.find(
      (u) => u.linked_entity_id === t.id || (u.role === 'teacher' && u.national_id === t.national_id)
    );

  const openCreate = () => {
    const defaultCenter = user?.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || '');
    setEditing(null);
    setForm({
      center_id: defaultCenter,
      full_name: '',
      national_id: '',
      birth_date: '',
      phone: '',
      qiraat_courses: '',
      academic_qualification: '',
      ijazat: '',
      memorization_amount: 'القرآن الكريم كاملًا',
      experience_years: 3,
      start_date: new Date().toISOString().slice(0, 10),
      training_courses: '',
      employment_status: 'نشط',
      account_status: 'نشط',
      notes: '',
      temp_password: '',
    });
    setFormOpen(true);
  };

  const openEdit = (t: Teacher) => {
    const linked = findLinkedUser(t);
    setEditing(t);
    setForm({
      center_id: t.center_id,
      full_name: t.full_name,
      national_id: t.national_id,
      birth_date: t.birth_date,
      phone: t.phone,
      qiraat_courses: t.qiraat_courses,
      academic_qualification: t.academic_qualification,
      ijazat: t.ijazat,
      memorization_amount: t.memorization_amount,
      experience_years: t.experience_years,
      start_date: t.start_date,
      training_courses: t.training_courses,
      employment_status: t.employment_status,
      account_status: linked?.status || 'نشط',
      notes: t.notes,
      temp_password: '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = editing?.id || `tch-${crypto.randomUUID().slice(0, 8)}`;
    const nid = form.national_id.trim();
    await mutateRecord('teachers', 'upsert', {
      id,
      center_id: form.center_id,
      full_name: form.full_name.trim(),
      national_id: nid,
      birth_date: form.birth_date,
      phone: form.phone.trim(),
      qiraat_courses: form.qiraat_courses.trim(),
      academic_qualification: form.academic_qualification.trim(),
      ijazat: form.ijazat.trim(),
      memorization_amount: form.memorization_amount.trim(),
      experience_years: Number(form.experience_years),
      start_date: form.start_date,
      training_courses: form.training_courses.trim(),
      employment_status: form.employment_status,
      notes: form.notes.trim(),
      version: editing?.version || 0,
      created_at: editing?.created_at || new Date().toISOString(),
    });
    const linkedUser = editing
      ? findLinkedUser(editing)
      : bundle.users.find((u) => u.linked_entity_id === id || (u.role === 'teacher' && u.national_id === nid));

    if (isOnline && !isLocalOfflineSession && (linkedUser || form.temp_password.trim().length >= 6)) {
      try {
        await createOrUpdateUser({
          id: linkedUser?.id,
          national_id: nid,
          full_name: form.full_name.trim(),
          role: 'teacher',
          center_id: form.center_id,
          phone: form.phone.trim(),
          birth_date: form.birth_date,
          job_title: 'محفظ',
          status: linkedUser ? form.account_status : 'نشط',
          ...(form.temp_password.trim().length >= 6 ? { temp_password: form.temp_password.trim() } : {}),
          linked_entity_id: id,
          source: 'إدارة المحفظين',
        });
      } catch (err) {
        notifyToast(err instanceof Error ? err.message : 'تم حفظ المحفظ دون تحديث حساب الدخول', 'warning');
      }
    }
    notifyToast(editing ? 'تم تحديث بيانات المحفظ' : 'تمت إضافة المحفظ بنجاح');
    setFormOpen(false);
  };

  const handleToggleTeacherLogin = async (t: Teacher, linked: UserAccount) => {
    if (!isOnline || isLocalOfflineSession) {
      notifyToast('تغيير حالة تفعيل حساب المحفظ يتطلب اتصالًا بالخادم', 'warning');
      return;
    }
    const nextStatus: 'نشط' | 'موقوف' = linked.status === 'نشط' ? 'موقوف' : 'نشط';
    setBusyTeacherUserId(linked.id);
    try {
      await toggleUserStatus(linked.id, nextStatus, 'إدارة المحفظين');
      notifyToast(
        nextStatus === 'نشط'
          ? `تم تفعيل حساب الدخول للمحفظ ${t.full_name} بشكل دائم`
          : `تم إيقاف حساب الدخول للمحفظ ${t.full_name}`
      );
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر تعديل حالة التفعيل', 'error');
    } finally {
      setBusyTeacherUserId(null);
    }
  };

  const handleDeleteTeacher = async () => {
    if (!confirmDeleteTeacher) return;
    setDeletingTeacher(true);
    try {
      await mutateRecord('teachers', 'delete', confirmDeleteTeacher);
      if (viewingTeacher?.id === confirmDeleteTeacher.id) setViewingTeacher(null);
      notifyToast(`تم حذف المحفظ «${confirmDeleteTeacher.full_name}» وإزالة ربطه بالحلقات والطلاب`, 'info');
      setConfirmDeleteTeacher(null);
    } finally {
      setDeletingTeacher(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة المحفظين"
        subtitle={`إجمالي المحفظين: ${filteredTeachers.length} · إمكانية إسناد عدة حلقات لكل محفظ`}
        actions={
          canEdit && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة محفظ</span>
            </button>
          )
        }
      />

      {filteredTeachers.length === 0 ? (
        <EmptyState
          icon={<UserCheck className="w-6 h-6" />}
          title="لا يوجد محفظون مسجلون"
          description="أضف محفظًا جديدًا لإسناد الحلقات والطلاب إليه."
          actionLabel={canEdit ? 'إضافة محفظ' : undefined}
          onAction={canEdit ? openCreate : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredTeachers.map((t) => {
            const circles = bundle.circles.filter(
              (c) => c.teacher_id === t.id || c.substitute_teacher_id === t.id
            );
            const students = bundle.students.filter((s) => s.teacher_id === t.id);
            const center = bundle.centers.find((c) => c.id === t.center_id);
            const linkedUser = findLinkedUser(t);
            return (
              <div
                key={t.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-slate-500">{center?.name} · {t.employment_status}</p>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">{t.full_name}</h3>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(t)}
                          className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white"
                          title="تعديل بيانات المحفظ"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          data-testid={`delete-teacher-${t.id}`}
                          onClick={() => setConfirmDeleteTeacher(t)}
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          title="حذف المحفظ"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 line-clamp-1">
                    {t.ijazat || t.academic_qualification || 'محفظ قرآن كريم'}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {linkedUser ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold ${
                          linkedUser.status === 'نشط'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                            : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                        }`}
                      >
                        {linkedUser.status === 'نشط' ? (
                          <ShieldCheck className="w-3 h-3" />
                        ) : (
                          <ShieldAlert className="w-3 h-3" />
                        )}
                        <span>{linkedUser.status === 'نشط' ? 'حساب دخول مفعل' : 'حساب دخول موقوف'}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-medium bg-slate-100 dark:bg-slate-800 text-slate-500">
                        بدون حساب دخول
                      </span>
                    )}
                    {canEdit && linkedUser && (
                      <button
                        type="button"
                        disabled={!isOnline || isLocalOfflineSession || busyTeacherUserId === linkedUser.id}
                        onClick={() => handleToggleTeacherLogin(t, linkedUser)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-0.5 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                      >
                        <Power className="w-3 h-3" />
                        <span>{linkedUser.status === 'نشط' ? 'إلغاء التفعيل' : 'تفعيل الدخول'}</span>
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5 text-xs">
                    <div>
                      <p className="text-[11px] text-slate-500">الحلقات</p>
                      <p className="font-bold tabular-nums">{circles.length}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">الطلاب</p>
                      <p className="font-bold tabular-nums">{students.length}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">الخبرة</p>
                      <p className="font-bold tabular-nums">{t.experience_years} سنة</p>
                    </div>
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setViewingTeacher(t)}
                    className="inline-flex items-center gap-1.5 font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>ملف المحفظ</span>
                  </button>
                  <span className="font-mono-num text-slate-500">{t.phone}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Teacher Form Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `تعديل بيانات: ${editing.full_name}` : 'إضافة محفظ جديد'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">الاسم رباعيًا *</label>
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
                value={form.center_id}
                onChange={(e) => setForm({ ...form, center_id: e.target.value })}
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
              <label className="block text-xs font-semibold mb-1">رقم الجوال</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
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
              <label className="block text-xs font-semibold mb-1">المؤهل العلمي</label>
              <input
                value={form.academic_qualification}
                onChange={(e) => setForm({ ...form, academic_qualification: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">دورات القراءات</label>
              <input
                value={form.qiraat_courses}
                onChange={(e) => setForm({ ...form, qiraat_courses: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الإجازات القرآنية</label>
              <input
                value={form.ijazat}
                onChange={(e) => setForm({ ...form, ijazat: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">مقدار الحفظ</label>
              <input
                value={form.memorization_amount}
                onChange={(e) => setForm({ ...form, memorization_amount: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">سنوات الخبرة</label>
              <input
                type="number"
                min={0}
                value={form.experience_years}
                onChange={(e) => setForm({ ...form, experience_years: Number(e.target.value) })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الحالة الوظيفية</label>
              <select
                value={form.employment_status}
                onChange={(e) => setForm({ ...form, employment_status: e.target.value as Teacher['employment_status'] })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="نشط">نشط</option>
                <option value="إجازة">إجازة</option>
                <option value="موقوف">موقوف</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">الدورات التدريبية</label>
              <input
                value={form.training_courses}
                onChange={(e) => setForm({ ...form, training_courses: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div className={!isOnline || isLocalOfflineSession ? 'opacity-55' : ''}>
              <label className="block text-xs font-semibold mb-1">
                حالة حساب تسجيل الدخول
              </label>
              <select
                disabled={!isOnline || isLocalOfflineSession}
                value={form.account_status}
                onChange={(e) => setForm({ ...form, account_status: e.target.value as 'نشط' | 'موقوف' })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm disabled:cursor-not-allowed"
              >
                <option value="نشط">نشط (مفعل دائمًا)</option>
                <option value="موقوف">موقوف (إلغاء التفعيل)</option>
              </select>
            </div>
            <div className={!isOnline || isLocalOfflineSession ? 'opacity-55 sm:col-span-2' : 'sm:col-span-2'}>
              <label className="block text-xs font-semibold mb-1">
                {editing && findLinkedUser(editing)
                  ? 'إعادة تعيين كلمة مرور الحساب (اختياري — اتركها فارغة للإبقاء على الحالية)'
                  : 'كلمة مرور مؤقتة لحساب الدخول (اختياري)'}
                {(!isOnline || isLocalOfflineSession) && ' — يتطلب اتصالًا بالإنترنت'}
              </label>
              <input
                type="password"
                disabled={!isOnline || isLocalOfflineSession}
                value={form.temp_password}
                onChange={(e) => setForm({ ...form, temp_password: e.target.value })}
                placeholder={!isOnline || isLocalOfflineSession ? 'متاح عند الاتصال بالإنترنت فقط' : '6 أحرف+ لتفعيل الدخول'}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm disabled:cursor-not-allowed"
              />
            </div>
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
              className="rounded-xl bg-[#064E3B] px-5 py-2 text-xs font-semibold text-white"
            >
              حفظ المحفظ
            </button>
          </div>
        </form>
      </Modal>

      {/* Teacher Profile Modal */}
      <Modal
        open={!!viewingTeacher}
        onClose={() => setViewingTeacher(null)}
        title={viewingTeacher ? viewingTeacher.full_name : ''}
        subtitle={viewingTeacher?.academic_qualification}
        maxWidth="max-w-3xl"
      >
        {viewingTeacher && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">الإجازات القرآنية</p>
                <p className="font-bold mt-1">{viewingTeacher.ijazat || '—'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">القراءات</p>
                <p className="font-bold mt-1">{viewingTeacher.qiraat_courses || '—'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">تاريخ بدء العمل</p>
                <p className="font-mono-num font-bold mt-1">{viewingTeacher.start_date || '—'}</p>
              </div>
            </div>

            <div>
              <h4 className="font-bold text-slate-500 mb-2">الحلقات المسندة</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {bundle.circles
                  .filter((c) => c.teacher_id === viewingTeacher.id || c.substitute_teacher_id === viewingTeacher.id)
                  .map((c) => (
                    <div key={c.id} className="p-3 flex justify-between">
                      <span className="font-bold">{c.name}</span>
                      <span className="text-slate-500">
                        {c.work_days.join('، ')} · {c.start_time} - {c.end_time}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            <div>
              <h4 className="font-bold text-slate-500 mb-2">مستوى أداء الطلاب</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {bundle.students
                  .filter((s) => s.teacher_id === viewingTeacher.id)
                  .map((s) => {
                    const recs = bundle.recitations.filter((r) => r.student_id === s.id);
                    const avg =
                      recs.length > 0 ? Math.round(recs.reduce((a, b) => a + b.mem_score, 0) / recs.length) : 0;
                    return (
                      <div key={s.id} className="p-3 flex justify-between">
                        <span className="font-semibold">{s.full_name}</span>
                        <span className="font-mono-num">
                          {recs.length} تسميعات · متوسط الدرجة {avg}%
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
            {canEdit && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteTeacher(viewingTeacher)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف المحفظ</span>
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteTeacher}
        onClose={() => setConfirmDeleteTeacher(null)}
        onConfirm={handleDeleteTeacher}
        title="تأكيد حذف المحفظ"
        itemName={confirmDeleteTeacher?.full_name}
        description="سيتم حذف سجل المحفظ وإيقاف حساب دخوله وفك ارتباطه بالحلقات والطلاب مع بقاء الطلاب وسجلات التسميع محفوظة."
        busy={deletingTeacher}
        confirmTestId="confirm-delete-teacher-btn"
      />
    </div>
  );
};

export const CirclesModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Circle | null>(null);
  const [viewingCircle, setViewingCircle] = useState<Circle | null>(null);
  const [confirmDeleteCircle, setConfirmDeleteCircle] = useState<Circle | null>(null);
  const [deletingCircle, setDeletingCircle] = useState(false);

  const [form, setForm] = useState({
    name: '',
    code: '',
    center_id: '',
    teacher_id: '',
    substitute_teacher_id: '',
    age_group: '10 - 15 سنة',
    quran_level: 'المستوى المتوسط',
    work_days: ['السبت', 'الاثنين', 'الأربعاء'],
    start_time: '16:00',
    end_time: '18:00',
    location: '',
    max_capacity: 20,
    status: 'نشطة' as Circle['status'],
    plan_summary: '',
  });

  const canEdit = hasPermission('manage_circles');

  const filteredCircles = useMemo(() => {
    if (!bundle) return [];
    return bundle.circles.filter((c) => selectedCenterFilter === 'all' || c.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);

  if (!bundle) return null;

  const openCreate = () => {
    const defaultCenter = user?.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || '');
    setEditing(null);
    setForm({
      name: '',
      code: `C-${101 + bundle.circles.length}`,
      center_id: defaultCenter,
      teacher_id: bundle.teachers.find((t) => t.center_id === defaultCenter)?.id || '',
      substitute_teacher_id: '',
      age_group: '10 - 15 سنة',
      quran_level: 'المستوى المتوسط',
      work_days: ['السبت', 'الاثنين', 'الأربعاء'],
      start_time: '16:00',
      end_time: '18:00',
      location: '',
      max_capacity: 20,
      status: 'نشطة',
      plan_summary: '',
    });
    setFormOpen(true);
  };

  const openEdit = (c: Circle) => {
    setEditing(c);
    setForm({
      name: c.name,
      code: c.code,
      center_id: c.center_id,
      teacher_id: c.teacher_id || '',
      substitute_teacher_id: c.substitute_teacher_id || '',
      age_group: c.age_group,
      quran_level: c.quran_level,
      work_days: c.work_days || [],
      start_time: c.start_time,
      end_time: c.end_time,
      location: c.location,
      max_capacity: c.max_capacity,
      status: c.status,
      plan_summary: c.plan_summary,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = editing?.id || `cir-${crypto.randomUUID().slice(0, 8)}`;
    await mutateRecord('circles', 'upsert', {
      id,
      ...form,
      teacher_id: form.teacher_id || null,
      substitute_teacher_id: form.substitute_teacher_id || null,
      version: editing?.version || 0,
      created_at: editing?.created_at || new Date().toISOString(),
    });
    notifyToast(editing ? 'تم تحديث بيانات الحلقة' : 'تم إنشاء الحلقة القرآنية بنجاح');
    setFormOpen(false);
  };

  const toggleDay = (day: string) => {
    setForm((prev) => ({
      ...prev,
      work_days: prev.work_days.includes(day)
        ? prev.work_days.filter((d) => d !== day)
        : [...prev.work_days, day],
    }));
  };

  const handleDeleteCircle = async () => {
    if (!confirmDeleteCircle) return;
    setDeletingCircle(true);
    try {
      await mutateRecord('circles', 'delete', confirmDeleteCircle);
      if (viewingCircle?.id === confirmDeleteCircle.id) setViewingCircle(null);
      notifyToast(`تم حذف الحلقة «${confirmDeleteCircle.name}» بنجاح`, 'info');
      setConfirmDeleteCircle(null);
    } finally {
      setDeletingCircle(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة الحلقات القرآنية"
        subtitle={`عدد الحلقات: ${filteredCircles.length}`}
        actions={
          canEdit && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء حلقة</span>
            </button>
          )
        }
      />

      {filteredCircles.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="w-6 h-6" />}
          title="لا توجد حلقات مسجلة"
          description="أنشئ حلقة جديدة وحدد المحفظ المسؤول والأيام والأوقات."
          actionLabel={canEdit ? 'إنشاء حلقة' : undefined}
          onAction={canEdit ? openCreate : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCircles.map((c) => {
            const center = bundle.centers.find((x) => x.id === c.center_id);
            const teacher = bundle.teachers.find((t) => t.id === c.teacher_id);
            const members = bundle.students.filter((s) => s.circle_id === c.id);
            const circlePages = aggregateMemorizedPages(bundle.recitations.filter((r) => r.circle_id === c.id));
            return (
              <div
                key={c.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs font-mono-num text-slate-500">
                        {c.code} · {center?.name} · {c.status}
                      </p>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">{c.name}</h3>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white"
                          title="تعديل الحلقة"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          data-testid={`delete-circle-${c.id}`}
                          onClick={() => setConfirmDeleteCircle(c)}
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          title="حذف الحلقة"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">
                    المحفظ: {teacher?.full_name || 'غير مسند'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {c.work_days.join('، ')} · {c.start_time} - {c.end_time}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-center rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 p-2">
                    <div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">صفحات اليوم</p>
                      <p className="text-xs font-bold text-[#064E3B] dark:text-emerald-400 font-mono-num tabular-nums">
                        {formatPagesCount(circlePages.todayPages)} صفحة
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">إجمالي صفحات الحلقة</p>
                      <p className="text-xs font-bold text-slate-900 dark:text-white font-mono-num tabular-nums">
                        {formatPagesCount(circlePages.totalPages)} صفحة
                      </p>
                    </div>
                  </div>
                  <div className="mt-3">
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-500">السعة الاستيعابية</span>
                      <span className="font-mono-num font-bold">
                        {members.length} / {c.max_capacity}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-[#064E3B] dark:bg-emerald-500 rounded-full"
                        style={{ width: `${Math.min(100, (members.length / Math.max(1, c.max_capacity)) * 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setViewingCircle(c)}
                    className="inline-flex items-center gap-1.5 font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>ملف الحلقة والطلاب</span>
                  </button>
                  <span className="text-slate-500">{c.location}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Circle Form Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `تعديل ${editing.name}` : 'إنشاء حلقة قرآنية جديدة'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">اسم الحلقة *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الرقم التعريفي</label>
              <input
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المركز *</label>
              <select
                required
                value={form.center_id}
                onChange={(e) => setForm({ ...form, center_id: e.target.value })}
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
              <label className="block text-xs font-semibold mb-1">المحفظ المسؤول</label>
              <select
                value={form.teacher_id}
                onChange={(e) => setForm({ ...form, teacher_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="">غير مسند</option>
                {bundle.teachers
                  .filter((t) => !form.center_id || t.center_id === form.center_id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المحفظ البديل</label>
              <select
                value={form.substitute_teacher_id}
                onChange={(e) => setForm({ ...form, substitute_teacher_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="">لا يوجد</option>
                {bundle.teachers
                  .filter((t) => !form.center_id || t.center_id === form.center_id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الفئة العمرية</label>
              <input
                value={form.age_group}
                onChange={(e) => setForm({ ...form, age_group: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المستوى القرآني</label>
              <input
                value={form.quran_level}
                onChange={(e) => setForm({ ...form, quran_level: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">مكان الحلقة</label>
              <input
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">وقت البداية</label>
              <input
                type="time"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">وقت النهاية</label>
              <input
                type="time"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الحد الأقصى للطلاب</label>
              <input
                type="number"
                min={1}
                value={form.max_capacity}
                onChange={(e) => setForm({ ...form, max_capacity: Number(e.target.value) })}
                className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حالة الحلقة</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as Circle['status'] })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="نشطة">نشطة</option>
                <option value="معلقة">معلقة</option>
                <option value="مكتملة">مكتملة</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">أيام الدوام</label>
            <div className="flex flex-wrap gap-2">
              {WEEK_DAYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDay(d)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                    form.work_days.includes(d)
                      ? 'bg-[#064E3B] text-white border-[#064E3B]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">الخطة القرآنية للحلقة</label>
            <textarea
              rows={2}
              value={form.plan_summary}
              onChange={(e) => setForm({ ...form, plan_summary: e.target.value })}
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
            <button type="submit" className="rounded-xl bg-[#064E3B] px-5 py-2 text-xs font-semibold text-white">
              حفظ الحلقة
            </button>
          </div>
        </form>
      </Modal>

      {/* Circle Profile Modal */}
      <Modal
        open={!!viewingCircle}
        onClose={() => setViewingCircle(null)}
        title={viewingCircle ? viewingCircle.name : ''}
        subtitle={viewingCircle ? `${viewingCircle.code} · ${viewingCircle.quran_level}` : ''}
        maxWidth="max-w-2xl"
      >
        {viewingCircle && (() => {
          const viewingCirclePages = aggregateMemorizedPages(
            bundle.recitations.filter((r) => r.circle_id === viewingCircle.id)
          );
          return (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 p-2.5">
                <p className="text-slate-500">صفحات الحفظ اليوم</p>
                <p className="text-sm font-bold text-[#064E3B] dark:text-emerald-400 font-mono-num mt-0.5">
                  {formatPagesCount(viewingCirclePages.todayPages)} صفحة
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-2.5">
                <p className="text-slate-500">صفحات الأسبوع</p>
                <p className="text-sm font-bold font-mono-num mt-0.5">
                  {formatPagesCount(viewingCirclePages.weekPages)} صفحة
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-2.5">
                <p className="text-slate-500">إجمالي صفحات الحلقة</p>
                <p className="text-sm font-bold font-mono-num mt-0.5">
                  {formatPagesCount(viewingCirclePages.totalPages)} صفحة
                </p>
              </div>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              الخطة المعتمدة: {viewingCircle.plan_summary || 'غير محددة'}
            </p>
            <div>
              <h4 className="font-bold text-slate-500 mb-2">طلاب الحلقة</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {bundle.students
                  .filter((s) => s.circle_id === viewingCircle.id)
                  .map((s) => {
                    const stPages = aggregateMemorizedPages(
                      bundle.recitations.filter((r) => r.student_id === s.id)
                    );
                    return (
                    <div key={s.id} className="p-3 flex justify-between items-center gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{s.full_name}</p>
                        <p className="text-slate-500">{s.status} · {s.tajweed_level}</p>
                      </div>
                      <div className="text-left font-mono-num">
                        <span className="block font-semibold text-[#064E3B] dark:text-emerald-400">
                          اليوم {formatPagesCount(stPages.todayPages)} ص · الإجمالي {formatPagesCount(stPages.totalPages)} ص
                        </span>
                        <span className="text-slate-500">{s.guardian_phone}</span>
                      </div>
                    </div>
                    );
                  })}
                {bundle.students.filter((s) => s.circle_id === viewingCircle.id).length === 0 && (
                  <p className="p-4 text-slate-500 text-center">لا يوجد طلاب في هذه الحلقة حاليًا</p>
                )}
              </div>
            </div>
            {canEdit && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCircle(viewingCircle)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف الحلقة</span>
                </button>
              </div>
            )}
          </div>
          );
        })()}
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteCircle}
        onClose={() => setConfirmDeleteCircle(null)}
        onConfirm={handleDeleteCircle}
        title="تأكيد حذف الحلقة"
        itemName={confirmDeleteCircle?.name}
        description="سيتم حذف الحلقة القرآنية وخطط الحفظ الجماعية الخاصة بها مع بقاء الطلاب المسجلين لإمكانية إسنادهم لحلقة أخرى."
        busy={deletingCircle}
        confirmTestId="confirm-delete-circle-btn"
      />
    </div>
  );
};
