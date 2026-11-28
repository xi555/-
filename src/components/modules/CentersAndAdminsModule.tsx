import React, { useState } from 'react';
import { Building2, Edit3, Eye, Plus, Shield, UserPlus } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { Center, PermissionKey, UserAccount } from '../../types/itqan.ts';
import { EmptyState, Modal, PageHeader } from '../ui/CommonUI.tsx';

const PERMISSION_LABELS: Array<{ key: PermissionKey; label: string }> = [
  { key: 'manage_students', label: 'إدارة الطلاب' },
  { key: 'manage_teachers', label: 'إدارة المحفظين' },
  { key: 'manage_circles', label: 'إدارة الحلقات' },
  { key: 'manage_attendance', label: 'تسجيل الحضور والغياب' },
  { key: 'approve_dropout', label: 'اعتماد حالات الانقطاع' },
  { key: 'manage_recitations', label: 'متابعة التسميع اليومي' },
  { key: 'manage_plans', label: 'إدارة الخطط القرآنية' },
  { key: 'manage_exams', label: 'إدارة الاختبارات' },
  { key: 'approve_exam_results', label: 'اعتماد النتائج رسميًا' },
  { key: 'issue_certificates', label: 'إصدار الشهادات' },
  { key: 'manage_admin_affairs', label: 'إدارة الشؤون الإدارية' },
  { key: 'manage_courses', label: 'إدارة الدورات' },
  { key: 'manage_activities', label: 'إدارة الأنشطة والفعاليات' },
  { key: 'send_notifications', label: 'إرسال التعاميم الداخلية' },
  { key: 'export_reports', label: 'إعداد وتصدير التقارير' },
  { key: 'import_bulk', label: 'الاستيراد الجماعي' },
  { key: 'manage_backups', label: 'النسخ الاحتياطي والاستعادة' },
  { key: 'view_audit_logs', label: 'عرض سجل العمليات' },
  { key: 'manage_settings', label: 'إعدادات المركز' },
];

export const CentersModule: React.FC = () => {
  const { bundle, mutateRecord, notifyToast, setSelectedCenterFilter, setActiveSection } = useItqan();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Center | null>(null);
  const [viewingCenter, setViewingCenter] = useState<Center | null>(null);

  const [form, setForm] = useState({
    name: '',
    governorate: '',
    region: '',
    address: '',
    director_name: '',
    phone: '',
    founded_at: new Date().toISOString().slice(0, 10),
    supervising_body: 'إدارة الشؤون القرآنية المركزية',
    status: 'نشط' as Center['status'],
    notes: '',
  });

  if (!bundle) return null;

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      governorate: '',
      region: '',
      address: '',
      director_name: '',
      phone: '',
      founded_at: new Date().toISOString().slice(0, 10),
      supervising_body: 'إدارة الشؤون القرآنية المركزية',
      status: 'نشط',
      notes: '',
    });
    setFormOpen(true);
  };

  const openEdit = (c: Center) => {
    setEditing(c);
    setForm({
      name: c.name,
      governorate: c.governorate,
      region: c.region,
      address: c.address,
      director_name: c.director_name,
      phone: c.phone,
      founded_at: c.founded_at,
      supervising_body: c.supervising_body,
      status: c.status,
      notes: c.notes,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = editing?.id || `ctr-${crypto.randomUUID().slice(0, 8)}`;
    const code = editing?.code || `ITQ-${101 + bundle.centers.length}`;
    await mutateRecord('centers', 'upsert', {
      id,
      code,
      ...form,
      version: editing?.version || 0,
      created_at: editing?.created_at || new Date().toISOString(),
    });
    notifyToast(editing ? 'تم تحديث بيانات المركز' : 'تمت إضافة المركز الجديد بنجاح');
    setFormOpen(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة مراكز التحفيظ"
        subtitle={`إجمالي المراكز المسجلة: ${bundle.centers.length} (دعم عدد غير محدود من المراكز)`}
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e] transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مركز جديد</span>
          </button>
        }
      />

      {bundle.centers.length === 0 ? (
        <EmptyState
          icon={<Building2 className="w-6 h-6" />}
          title="لا توجد مراكز مضافة"
          description="ابدأ بإضافة أول مركز تحفيظ لإدارة الحلقات والطلاب والمحفظين."
          actionLabel="إضافة مركز"
          onAction={openCreate}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {bundle.centers.map((c) => {
            const stCount = bundle.students.filter((s) => s.center_id === c.id).length;
            const tchCount = bundle.teachers.filter((t) => t.center_id === c.id).length;
            const cirCount = bundle.circles.filter((cir) => cir.center_id === c.id).length;
            return (
              <div
                key={c.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                        {c.code} · {c.status}
                      </p>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">{c.name}</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="تعديل المركز"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                    {c.governorate} · {c.region} · مدير المركز: {c.director_name || 'غير محدد'}
                  </p>
                  <div className="mt-4 grid grid-cols-3 gap-2 text-center rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">الطلاب</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">{stCount}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">المحفظون</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">{tchCount}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">الحلقات</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">{cirCount}</p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingCenter(c)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>الملف الكامل للمركز</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCenterFilter(c.id);
                      setActiveSection('dashboard');
                    }}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    عرض في لوحة القيادة
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Center Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `تعديل ${editing.name}` : 'إضافة مركز تحفيظ جديد'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">اسم المركز *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">أمير / مدير المركز</label>
              <input
                value={form.director_name}
                onChange={(e) => setForm({ ...form, director_name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المحافظة</label>
              <input
                value={form.governorate}
                onChange={(e) => setForm({ ...form, governorate: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المنطقة</label>
              <input
                value={form.region}
                onChange={(e) => setForm({ ...form, region: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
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
              <label className="block text-xs font-semibold mb-1">تاريخ التأسيس</label>
              <input
                type="date"
                value={form.founded_at}
                onChange={(e) => setForm({ ...form, founded_at: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الجهة المشرفة</label>
              <input
                value={form.supervising_body}
                onChange={(e) => setForm({ ...form, supervising_body: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حالة المركز</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as Center['status'] })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="نشط">نشط</option>
                <option value="قيد التأسيس">قيد التأسيس</option>
                <option value="موقوف">موقوف</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">العنوان التفصيلي</label>
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            />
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
          <div className="flex justify-end gap-2 pt-2">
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
              حفظ المركز
            </button>
          </div>
        </form>
      </Modal>

      {/* Center Complete Profile Modal */}
      <Modal
        open={!!viewingCenter}
        onClose={() => setViewingCenter(null)}
        title={viewingCenter ? `ملف ${viewingCenter.name}` : ''}
        subtitle={viewingCenter ? `${viewingCenter.code} · ${viewingCenter.address}` : ''}
        maxWidth="max-w-3xl"
      >
        {viewingCenter && (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">مدير المركز</p>
                <p className="font-bold mt-1">{viewingCenter.director_name || '—'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">الجوال</p>
                <p className="font-mono-num font-bold mt-1">{viewingCenter.phone || '—'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">تاريخ التأسيس</p>
                <p className="font-mono-num font-bold mt-1">{viewingCenter.founded_at || '—'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-slate-500">الجهة المشرفة</p>
                <p className="font-bold mt-1">{viewingCenter.supervising_body || '—'}</p>
              </div>
            </div>

            <div>
              <h4 className="font-bold text-xs text-slate-500 mb-2">الحلقات والمحفظون</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {bundle.circles
                  .filter((cir) => cir.center_id === viewingCenter.id)
                  .map((cir) => {
                    const tch = bundle.teachers.find((t) => t.id === cir.teacher_id);
                    const count = bundle.students.filter((s) => s.circle_id === cir.id).length;
                    return (
                      <div key={cir.id} className="p-3 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{cir.name}</p>
                          <p className="text-slate-500">المحفظ: {tch?.full_name || 'غير مسند'}</p>
                        </div>
                        <span className="font-mono-num font-semibold">{count} طالب</span>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div>
              <h4 className="font-bold text-xs text-slate-500 mb-2">الإداريون التابعون للمركز</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {bundle.users
                  .filter((u) => u.center_id === viewingCenter.id && u.role === 'admin')
                  .map((u) => (
                    <div key={u.id} className="p-3 flex items-center justify-between text-xs">
                      <span className="font-semibold">{u.full_name}</span>
                      <span className="text-slate-500">{u.job_title} · {u.status}</span>
                    </div>
                  ))}
                {bundle.users.filter((u) => u.center_id === viewingCenter.id && u.role === 'admin').length === 0 && (
                  <p className="p-3 text-xs text-slate-500">لا يوجد إداريون مسجلون لهذا المركز بعد</p>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export const AdminsModule: React.FC = () => {
  const { bundle, createOrUpdateUser, notifyToast } = useItqan();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserAccount | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [form, setForm] = useState({
    full_name: '',
    national_id: '',
    birth_date: '',
    phone: '',
    center_id: '',
    job_title: 'مدير مركز',
    hire_date: new Date().toISOString().slice(0, 10),
    status: 'نشط' as 'نشط' | 'موقوف',
    temp_password: '',
    role: 'admin' as 'admin' | 'super_admin',
    permissions: PERMISSION_LABELS.map((p) => p.key) as PermissionKey[],
  });

  if (!bundle) return null;

  const admins = bundle.users.filter((u) => u.role === 'admin' || u.role === 'super_admin');

  const openCreate = () => {
    setEditing(null);
    setErrorMsg(null);
    setForm({
      full_name: '',
      national_id: '',
      birth_date: '',
      phone: '',
      center_id: bundle.centers[0]?.id || '',
      job_title: 'إداري مركز',
      hire_date: new Date().toISOString().slice(0, 10),
      status: 'نشط',
      temp_password: '',
      role: 'admin',
      permissions: PERMISSION_LABELS.map((p) => p.key),
    });
    setModalOpen(true);
  };

  const openEdit = (u: UserAccount) => {
    setEditing(u);
    setErrorMsg(null);
    setForm({
      full_name: u.full_name,
      national_id: u.national_id,
      birth_date: u.birth_date || '',
      phone: u.phone || '',
      center_id: u.center_id || '',
      job_title: u.job_title || '',
      hire_date: u.hire_date || '',
      status: u.status,
      temp_password: '',
      role: u.role === 'super_admin' ? 'super_admin' : 'admin',
      permissions: u.permissions || [],
    });
    setModalOpen(true);
  };

  const togglePerm = (key: PermissionKey) => {
    setForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(key)
        ? prev.permissions.filter((k) => k !== key)
        : [...prev.permissions, key],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSaving(true);
    try {
      await createOrUpdateUser({
        id: editing?.id,
        ...form,
        center_id: form.role === 'super_admin' ? null : form.center_id || null,
      });
      notifyToast(editing ? 'تم تحديث بيانات وصلاحيات الإداري' : 'تم إنشاء حساب الإداري بكلمة مرور مؤقتة');
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الحفظ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="إدارة الإداريين والصلاحيات"
        subtitle="منح وسحب كل صلاحية بشكل مستقل وإجبار تغيير كلمة المرور المؤقتة عند أول دخول"
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e]"
          >
            <UserPlus className="w-4 h-4" />
            <span>إضافة إداري / مسؤول</span>
          </button>
        }
      />

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-3 px-4 font-semibold">الاسم رباعيًا</th>
                <th className="py-3 px-4 font-semibold">رقم الهوية</th>
                <th className="py-3 px-4 font-semibold">المستوى والمركز</th>
                <th className="py-3 px-4 font-semibold">المسمى الإداري</th>
                <th className="py-3 px-4 font-semibold">الصلاحيات</th>
                <th className="py-3 px-4 font-semibold">الحالة</th>
                <th className="py-3 px-4 font-semibold">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {admins.map((u) => {
                const center = bundle.centers.find((c) => c.id === u.center_id);
                return (
                  <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{u.full_name}</td>
                    <td className="py-3 px-4 font-mono-num text-xs text-slate-600 dark:text-slate-300">
                      {u.national_id}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {u.role === 'super_admin' ? 'مسؤول نظام عام' : center?.name || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{u.job_title}</td>
                    <td className="py-3 px-4 font-mono-num text-xs text-slate-600 dark:text-slate-300">
                      {u.role === 'super_admin' ? 'كافة الصلاحيات' : `${u.permissions.length} صلاحية`}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span className={u.status === 'نشط' ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
                        className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                      >
                        تعديل الصلاحيات
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `تعديل حساب: ${editing.full_name}` : 'إضافة إداري جديد'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {errorMsg && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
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
              <label className="block text-xs font-semibold mb-1">تاريخ الميلاد</label>
              <input
                type="date"
                value={form.birth_date}
                onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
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
              <label className="block text-xs font-semibold mb-1">نوع الحساب</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'super_admin' })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="admin">إداري مركز</option>
                <option value="super_admin">مسؤول نظام عام</option>
              </select>
            </div>
            {form.role === 'admin' && (
              <div>
                <label className="block text-xs font-semibold mb-1">المركز التابع له *</label>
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
            )}
            <div>
              <label className="block text-xs font-semibold mb-1">المسمى الإداري</label>
              <input
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تاريخ التعيين</label>
              <input
                type="date"
                value={form.hire_date}
                onChange={(e) => setForm({ ...form, hire_date: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حالة الحساب</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as 'نشط' | 'موقوف' })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="نشط">نشط</option>
                <option value="موقوف">موقوف</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                {editing ? 'إعادة تعيين كلمة مرور مؤقتة (اختياري)' : 'كلمة مرور مؤقتة (6+ أحرف) *'}
              </label>
              <input
                type="password"
                required={!editing}
                minLength={editing ? 0 : 6}
                value={form.temp_password}
                onChange={(e) => setForm({ ...form, temp_password: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {form.role === 'admin' && (
            <div className="pt-2">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-[#064E3B] dark:text-emerald-400" />
                  الصلاحيات المخصصة
                </label>
                <div className="flex gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, permissions: PERMISSION_LABELS.map((p) => p.key) })}
                    className="text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, permissions: [] })}
                    className="text-slate-500 hover:underline"
                  >
                    إلغاء الكل
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-800/40">
                {PERMISSION_LABELS.map((p) => (
                  <label key={p.key} className="flex items-center gap-2 text-xs cursor-pointer py-1">
                    <input
                      type="checkbox"
                      checked={form.permissions.includes(p.key)}
                      onChange={() => togglePerm(p.key)}
                      className="rounded border-slate-300 text-[#064E3B] focus:ring-[#064E3B]"
                    />
                    <span>{p.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#064E3B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ الحساب'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
