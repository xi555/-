import React, { useMemo, useState } from 'react';
import { GraduationCap, Plus, Printer, Sparkles, Trash2 } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import { exportArabicTableToPdf } from '../../utils/exportTools.ts';
import { ConfirmDeleteModal, EmptyState, Modal, PageHeader } from '../ui/CommonUI.tsx';

const COURSE_CATEGORIES = [
  'دورة إتقان الفاتحة',
  'دورة تأهيل المحفظين',
  'دورة أحكام التجويد',
  'دورات القراءات',
  'الدورات الإدارية والتربوية',
];

export const CoursesModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canManage = hasPermission('manage_courses');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    center_id: '',
    name: '',
    category: COURSE_CATEGORIES[0],
    trainer_name: '',
    target_audience: 'جميع الطلاب والمحفظين',
    hours: 12,
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    location: '',
    description: '',
    status: 'جارية' as 'مخططة' | 'جارية' | 'مكتملة',
  });

  const courses = useMemo(() => {
    if (!bundle) return [];
    return bundle.courses.filter((c) => selectedCenterFilter === 'all' || c.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);
  const [confirmDeleteCourse, setConfirmDeleteCourse] = useState<(typeof courses)[number] | null>(null);
  const [deletingCourse, setDeletingCourse] = useState(false);

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="الدورات التدريبية والتأهيلية"
        subtitle="إتقان الفاتحة · تأهيل المحفظين · أحكام التجويد · القراءات · الدورات الإدارية والتربوية"
        actions={
          canManage && (
            <button
              type="button"
              onClick={() => {
                setForm((f) => ({
                  ...f,
                  center_id:
                    user?.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || ''),
                }));
                setOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء دورة</span>
            </button>
          )
        }
      />

      {courses.length === 0 ? (
        <EmptyState
          icon={<GraduationCap className="w-6 h-6" />}
          title="لا توجد دورات مسجلة"
          description="أضف دورة تدريبية وتابع المشاركين والحضور والنتائج."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {courses.map((c) => {
            const ctr = bundle.centers.find((x) => x.id === c.center_id);
            return (
              <div key={c.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-500">
                      {c.category} · {ctr?.name} · {c.status}
                    </p>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">{c.name}</h3>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono-num text-xs font-bold text-[#064E3B] dark:text-emerald-400">
                      {c.hours} ساعة
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        data-testid={`delete-course-${c.id}`}
                        onClick={() => setConfirmDeleteCourse(c)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        title="حذف الدورة"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">{c.description}</p>
                <p className="text-xs text-slate-500">
                  المدرب: {c.trainer_name} · من {c.start_date} إلى {c.end_date} · {c.location}
                </p>
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <p className="font-semibold mb-1.5">المشاركون ({c.participants.length}):</p>
                  {c.participants.map((p, idx) => (
                    <div key={idx} className="flex justify-between py-1 text-slate-600 dark:text-slate-300">
                      <span>{p.name} ({p.role})</span>
                      <span className="font-mono-num">
                        حضور {p.attendance_pct}% {p.score ? `· درجة ${p.score}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="إضافة دورة تدريبية">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('courses', 'upsert', {
              id: `crs-${crypto.randomUUID().slice(0, 8)}`,
              ...form,
              participants: [],
            });
            notifyToast('تمت إضافة الدورة التدريبية');
            setOpen(false);
          }}
          className="space-y-3 text-xs"
        >
          <input
            required
            placeholder="اسم الدورة"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              {COURSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <select
              value={form.center_id}
              onChange={(e) => setForm({ ...form, center_id: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              {bundle.centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              required
              placeholder="المدرب"
              value={form.trainer_name}
              onChange={(e) => setForm({ ...form, trainer_name: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
            <input
              type="number"
              placeholder="الساعات"
              value={form.hours}
              onChange={(e) => setForm({ ...form, hours: Number(e.target.value) })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono-num"
            />
            <input
              type="date"
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
            <input
              type="date"
              value={form.end_date}
              onChange={(e) => setForm({ ...form, end_date: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
          </div>
          <textarea
            rows={2}
            placeholder="وصف الدورة"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 font-semibold text-white">
            حفظ الدورة
          </button>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteCourse}
        onClose={() => setConfirmDeleteCourse(null)}
        onConfirm={async () => {
          if (!confirmDeleteCourse) return;
          setDeletingCourse(true);
          try {
            await mutateRecord('courses', 'delete', confirmDeleteCourse);
            notifyToast(`تم حذف الدورة «${confirmDeleteCourse.name}» بنجاح`, 'info');
            setConfirmDeleteCourse(null);
          } finally {
            setDeletingCourse(false);
          }
        }}
        title="تأكيد حذف الدورة"
        itemName={confirmDeleteCourse?.name}
        description="سيتم حذف الدورة التدريبية وسجل المشاركين فيها من المركز."
        busy={deletingCourse}
        confirmTestId="confirm-delete-course-btn"
      />
    </div>
  );
};

export const ActivitiesModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canManage = hasPermission('manage_activities');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    center_id: '',
    name: '',
    type: 'حفل تكريم ومسابقات',
    date: new Date().toISOString().slice(0, 10),
    target_audience: 'الطلاب وأولياء الأمور',
    participants_count: 30,
    supervising_team: '',
    follow_up_owner: '',
    objectives: '',
    summary: '',
    pedagogical_notes: '',
    outcomes: '',
    recommendations: '',
  });

  const activities = useMemo(() => {
    if (!bundle) return [];
    return bundle.activities.filter((a) => selectedCenterFilter === 'all' || a.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);
  const [confirmDeleteActivity, setConfirmDeleteActivity] = useState<(typeof activities)[number] | null>(null);
  const [deletingActivity, setDeletingActivity] = useState(false);

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="الأنشطة والفعاليات"
        subtitle="توثيق الأنشطة والبرامج مع إنشاء تقارير نشاط جاهزة للطباعة والمشاركة"
        actions={
          canManage && (
            <button
              type="button"
              onClick={() => {
                setForm((f) => ({
                  ...f,
                  center_id:
                    user?.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || ''),
                }));
                setOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="w-4 h-4" />
              <span>توثيق نشاط</span>
            </button>
          )
        }
      />

      {activities.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="w-6 h-6" />}
          title="لا توجد أنشطة موثقة"
          description="وثّق الأنشطة والفعاليات لطباعة تقاريرها ومتابعة توصياتها."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {activities.map((a) => {
            const ctr = bundle.centers.find((c) => c.id === a.center_id);
            return (
              <div key={a.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-slate-500">
                      {a.type} · {ctr?.name} · <span className="font-mono-num">{a.date}</span>
                    </p>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">{a.name}</h3>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        exportArabicTableToPdf({
                          title: `تقرير نشاط: ${a.name}`,
                          subtitle: `${ctr?.name || ''} · ${a.date} · عدد المشاركين: ${a.participants_count}`,
                          columns: ['البند', 'التفاصيل'],
                          rows: [
                            ['الأهداف', a.objectives],
                            ['ملخص التنفيذ', a.summary],
                            ['الملاحظات التربوية', a.pedagogical_notes],
                            ['النتائج', a.outcomes],
                            ['التوصيات', a.recommendations],
                          ],
                          fileName: `تقرير_نشاط_${a.name}`,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>تقرير PDF</span>
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        data-testid={`delete-activity-${a.id}`}
                        onClick={() => setConfirmDeleteActivity(a)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        title="حذف النشاط"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-slate-600 dark:text-slate-300">{a.summary}</p>
                <p><strong>الأهداف:</strong> {a.objectives}</p>
                <p><strong>النتائج:</strong> {a.outcomes}</p>
                <p><strong>التوصيات:</strong> {a.recommendations}</p>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="توثيق نشاط أو فعالية">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('activities', 'upsert', {
              id: `act-${crypto.randomUUID().slice(0, 8)}`,
              ...form,
            });
            notifyToast('تم توثيق النشاط بنجاح');
            setOpen(false);
          }}
          className="space-y-3 text-xs"
        >
          <input
            required
            placeholder="اسم النشاط"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              placeholder="نوع النشاط"
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
            <input
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
            <input
              type="number"
              placeholder="عدد المشاركين"
              value={form.participants_count}
              onChange={(e) => setForm({ ...form, participants_count: Number(e.target.value) })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono-num"
            />
            <input
              placeholder="الفريق المشرف"
              value={form.supervising_team}
              onChange={(e) => setForm({ ...form, supervising_team: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
          </div>
          <textarea
            rows={2}
            placeholder="ملخص التنفيذ والنتائج والتوصيات"
            value={form.summary}
            onChange={(e) => setForm({ ...form, summary: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 font-semibold text-white">
            حفظ النشاط
          </button>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteActivity}
        onClose={() => setConfirmDeleteActivity(null)}
        onConfirm={async () => {
          if (!confirmDeleteActivity) return;
          setDeletingActivity(true);
          try {
            await mutateRecord('activities', 'delete', confirmDeleteActivity);
            notifyToast(`تم حذف النشاط «${confirmDeleteActivity.name}» بنجاح`, 'info');
            setConfirmDeleteActivity(null);
          } finally {
            setDeletingActivity(false);
          }
        }}
        title="تأكيد حذف النشاط"
        itemName={confirmDeleteActivity?.name}
        description="سيتم حذف سجل النشاط وتفاصيله من المركز."
        busy={deletingActivity}
        confirmTestId="confirm-delete-activity-btn"
      />
    </div>
  );
};
