import React, { useState } from 'react';
import { ArrowLeft, CheckSquare, ClipboardList, FileText, FolderKanban, Plus, Trash2, Users } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { AdminTask } from '../../types/itqan.ts';
import { ConfirmDeleteModal, Modal, PageHeader } from '../ui/CommonUI.tsx';

type AffairTab = 'tasks' | 'meetings' | 'decisions' | 'visits' | 'plans';
const TASK_COLUMNS: AdminTask['status'][] = ['جديدة', 'قيد التنفيذ', 'مراجعة', 'مكتملة'];

export const AdminAffairsModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canManage = hasPermission('manage_admin_affairs');
  const [tab, setTab] = useState<AffairTab>('tasks');
  const [confirmDeleteAffair, setConfirmDeleteAffair] = useState<{
    table: 'tasks' | 'meetings' | 'decisions' | 'supervisory_visits' | 'admin_plans';
    title: string;
    name: string;
    record: Record<string, unknown>;
  } | null>(null);
  const [deletingAffair, setDeletingAffair] = useState(false);

  const [taskModal, setTaskModal] = useState(false);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    assignee_name: '',
    due_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    priority: 'متوسطة' as AdminTask['priority'],
    follow_up_notes: '',
  });

  const [meetingModal, setMeetingModal] = useState(false);
  const [meetingForm, setMeetingForm] = useState({
    title: '',
    date: new Date().toISOString().slice(0, 10),
    location: '',
    attendees: '',
    absentees: '',
    agenda: '',
    minutes: '',
    decisions: '',
    recommendations: '',
    responsible: '',
  });

  const [decisionModal, setDecisionModal] = useState(false);
  const [decisionForm, setDecisionForm] = useState({
    decision_number: `ق-${new Date().getFullYear()}/${Math.floor(10 + Math.random() * 90)}`,
    title: '',
    content: '',
    issuing_authority: 'إدارة المركز',
    target_audience: 'جميع المحفظين',
    date: new Date().toISOString().slice(0, 10),
    execution_status: 'قيد التنفيذ' as 'قيد التنفيذ' | 'منفذ' | 'مؤجل',
  });

  const [visitModal, setVisitModal] = useState(false);
  const [visitForm, setVisitForm] = useState({
    supervisor_name: user?.full_name || '',
    circle_id: '',
    teacher_id: '',
    date: new Date().toISOString().slice(0, 10),
    objectives: '',
    strengths: '',
    improvements: '',
    pedagogical_notes: '',
    recommendations: '',
    follow_up_actions: '',
  });

  const [planModal, setPlanModal] = useState(false);
  const [planForm, setPlanForm] = useState({
    title: '',
    period: 'شهرية' as 'أسبوعية' | 'شهرية' | 'سنوية',
    objectives: '',
    kpis: '',
    responsibilities: '',
    activities: '',
    completion_percent: 30,
  });

  if (!bundle) return null;

  const defaultCenter = user?.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || 'ctr-ajami');
  const filterByCenter = <T extends { center_id?: string | null }>(list: T[]) =>
    list.filter((item) => selectedCenterFilter === 'all' || !item.center_id || item.center_id === selectedCenterFilter);

  const tasks = filterByCenter(bundle.tasks);
  const meetings = filterByCenter(bundle.meetings);
  const decisions = filterByCenter(bundle.decisions);
  const visits = filterByCenter(bundle.supervisory_visits);
  const adminPlans = filterByCenter(bundle.admin_plans);

  const moveTaskStatus = async (task: AdminTask, nextStatus: AdminTask['status']) => {
    const progress =
      nextStatus === 'جديدة' ? 10 : nextStatus === 'قيد التنفيذ' ? 50 : nextStatus === 'مراجعة' ? 85 : 100;
    await mutateRecord('tasks', 'upsert', { ...task, status: nextStatus, progress });
    notifyToast(`تم نقل المهمة إلى "${nextStatus}"`);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="الشؤون الإدارية والإشرافية"
        subtitle="المهام (Kanban)، الاجتماعات، القرارات، الزيارات الإشرافية، والخطط الإدارية"
        actions={
          canManage && (
            <button
              type="button"
              onClick={() => {
                if (tab === 'tasks') setTaskModal(true);
                else if (tab === 'meetings') setMeetingModal(true);
                else if (tab === 'decisions') setDecisionModal(true);
                else if (tab === 'visits') {
                  setVisitForm((v) => ({
                    ...v,
                    circle_id: bundle.circles[0]?.id || '',
                    teacher_id: bundle.teachers[0]?.id || '',
                  }));
                  setVisitModal(true);
                } else setPlanModal(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة سجل جديد</span>
            </button>
          )
        }
      />

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {[
          { id: 'tasks' as AffairTab, label: 'المهام والتكليفات (Kanban)', icon: <FolderKanban className="w-4 h-4" /> },
          { id: 'meetings' as AffairTab, label: 'الاجتماعات', icon: <Users className="w-4 h-4" /> },
          { id: 'decisions' as AffairTab, label: 'القرارات والتعاميم', icon: <FileText className="w-4 h-4" /> },
          { id: 'visits' as AffairTab, label: 'الزيارات الإشرافية', icon: <ClipboardList className="w-4 h-4" /> },
          { id: 'plans' as AffairTab, label: 'الخطط الإدارية', icon: <CheckSquare className="w-4 h-4" /> },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'bg-[#064E3B] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Kanban Board for Tasks */}
      {tab === 'tasks' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {TASK_COLUMNS.map((col) => {
            const colTasks = tasks.filter((t) => t.status === col);
            return (
              <div
                key={col}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">{col}</h3>
                  <span className="font-mono-num text-xs text-slate-500">{colTasks.length}</span>
                </div>
                {colTasks.map((t) => {
                  const colIdx = TASK_COLUMNS.indexOf(col);
                  const nextCol = colIdx < TASK_COLUMNS.length - 1 ? TASK_COLUMNS[colIdx + 1] : null;
                  return (
                    <div
                      key={t.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white">{t.title}</h4>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] font-semibold text-amber-600">{t.priority}</span>
                          {canManage && (
                            <button
                              type="button"
                              data-testid={`delete-task-${t.id}`}
                              onClick={() =>
                                setConfirmDeleteAffair({
                                  table: 'tasks',
                                  title: 'تأكيد حذف المهمة',
                                  name: t.title,
                                  record: t as unknown as Record<string, unknown>,
                                })
                              }
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              title="حذف المهمة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2">{t.description}</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        المسؤول: {t.assignee_name} · الموعد: <span className="font-mono-num">{t.due_date}</span>
                      </p>
                      <div className="flex items-center justify-between pt-1">
                        <span className="font-mono-num text-[11px] font-bold text-[#064E3B] dark:text-emerald-400">
                          {t.progress}%
                        </span>
                        {canManage && nextCol && (
                          <button
                            type="button"
                            onClick={() => moveTaskStatus(t, nextCol)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                          >
                            <span>نقل إلى {nextCol}</span>
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {/* Meetings */}
      {tab === 'meetings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {meetings.map((m) => (
            <div key={m.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2 text-xs">
              <div className="flex justify-between items-start gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{m.title}</h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono-num text-slate-500">{m.date}</span>
                  {canManage && (
                    <button
                      type="button"
                      data-testid={`delete-meeting-${m.id}`}
                      onClick={() =>
                        setConfirmDeleteAffair({
                          table: 'meetings',
                          title: 'تأكيد حذف محضر الاجتماع',
                          name: m.title,
                          record: m as unknown as Record<string, unknown>,
                        })
                      }
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      title="حذف الاجتماع"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p className="text-slate-500">المكان: {m.location} · المسؤول: {m.responsible}</p>
              <p><strong>الحضور:</strong> {m.attendees}</p>
              <p><strong>جدول الأعمال:</strong> {m.agenda}</p>
              <p><strong>القرارات:</strong> {m.decisions}</p>
              <p><strong>التوصيات:</strong> {m.recommendations}</p>
            </div>
          ))}
        </div>
      )}

      {/* Decisions */}
      {tab === 'decisions' && (
        <div className="space-y-3">
          {decisions.map((d) => (
            <div key={d.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-xs space-y-2">
              <div className="flex flex-wrap justify-between items-start gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {d.decision_number} — {d.title}
                </h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-semibold text-[#064E3B] dark:text-emerald-400">{d.execution_status}</span>
                  {canManage && (user?.role === 'super_admin' || d.center_id === user?.center_id) && (
                    <button
                      type="button"
                      data-testid={`delete-decision-${d.id}`}
                      onClick={() =>
                        setConfirmDeleteAffair({
                          table: 'decisions',
                          title: 'تأكيد حذف القرار الإداري',
                          name: d.title,
                          record: d as unknown as Record<string, unknown>,
                        })
                      }
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      title="حذف القرار"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{d.content}</p>
              <p className="text-slate-500">
                الجهة المصدرة: {d.issuing_authority} · المستهدفون: {d.target_audience} · {d.date}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Supervisory Visits */}
      {tab === 'visits' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visits.map((v) => {
            const cir = bundle.circles.find((c) => c.id === v.circle_id);
            const tch = bundle.teachers.find((t) => t.id === v.teacher_id);
            return (
              <div key={v.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-xs space-y-2">
                <div className="flex justify-between items-start gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    زيارة {cir?.name || 'حلقة'} — {tch?.full_name || ''}
                  </h3>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono-num text-slate-500">{v.date}</span>
                    {canManage && (
                      <button
                        type="button"
                        data-testid={`delete-visit-${v.id}`}
                        onClick={() =>
                          setConfirmDeleteAffair({
                            table: 'supervisory_visits',
                            title: 'تأكيد حذف الزيارة الإشرافية',
                            name: `زيارة ${cir?.name || 'حلقة'} (${v.date})`,
                            record: v as unknown as Record<string, unknown>,
                          })
                        }
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        title="حذف الزيارة"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-slate-500">المشرف: {v.supervisor_name}</p>
                <p><strong>الأهداف:</strong> {v.objectives}</p>
                <p><strong>نقاط القوة:</strong> {v.strengths}</p>
                <p><strong>جوانب التحسين:</strong> {v.improvements}</p>
                <p><strong>التوصيات والمتابعة:</strong> {v.recommendations} · {v.follow_up_actions}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* Admin Plans */}
      {tab === 'plans' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {adminPlans.map((p) => (
            <div key={p.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-xs space-y-2.5">
              <div className="flex justify-between items-start gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{p.title}</h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-semibold text-[#C5A059]">{p.period}</span>
                  {canManage && (
                    <button
                      type="button"
                      data-testid={`delete-admin-plan-${p.id}`}
                      onClick={() =>
                        setConfirmDeleteAffair({
                          table: 'admin_plans',
                          title: 'تأكيد حذف الخطة الإدارية',
                          name: p.title,
                          record: p as unknown as Record<string, unknown>,
                        })
                      }
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      title="حذف الخطة"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p><strong>الأهداف:</strong> {p.objectives}</p>
              <p><strong>مؤشرات الأداء:</strong> {p.kpis}</p>
              <p><strong>المسؤوليات:</strong> {p.responsibilities}</p>
              <div className="pt-1">
                <div className="flex justify-between mb-1">
                  <span>نسبة الإنجاز</span>
                  <span className="font-mono-num font-bold">{p.completion_percent}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-[#064E3B] rounded-full" style={{ width: `${p.completion_percent}%` }} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modals */}
      <Modal open={taskModal} onClose={() => setTaskModal(false)} title="إضافة مهمة إدارية جديدة">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('tasks', 'upsert', {
              id: `tsk-${crypto.randomUUID().slice(0, 8)}`,
              center_id: defaultCenter,
              ...taskForm,
              assigned_at: new Date().toISOString().slice(0, 10),
              progress: 10,
              status: 'جديدة',
            });
            notifyToast('تمت إضافة المهمة');
            setTaskModal(false);
          }}
          className="space-y-3"
        >
          <input
            required
            placeholder="اسم المهمة"
            value={taskForm.title}
            onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
          />
          <textarea
            rows={2}
            placeholder="الوصف"
            value={taskForm.description}
            onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              required
              placeholder="المسؤول"
              value={taskForm.assignee_name}
              onChange={(e) => setTaskForm({ ...taskForm, assignee_name: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
            />
            <input
              type="date"
              value={taskForm.due_date}
              onChange={(e) => setTaskForm({ ...taskForm, due_date: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
            />
            <select
              value={taskForm.priority}
              onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value as AdminTask['priority'] })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
            >
              <option value="عاجلة">عاجلة</option>
              <option value="مرتفعة">مرتفعة</option>
              <option value="متوسطة">متوسطة</option>
              <option value="منخفضة">منخفضة</option>
            </select>
          </div>
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ المهمة
          </button>
        </form>
      </Modal>

      <Modal open={meetingModal} onClose={() => setMeetingModal(false)} title="توثيق اجتماع جديد">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('meetings', 'upsert', {
              id: `mtg-${crypto.randomUUID().slice(0, 8)}`,
              center_id: defaultCenter,
              ...meetingForm,
            });
            notifyToast('تم توثيق محضر الاجتماع');
            setMeetingModal(false);
          }}
          className="space-y-3 text-xs"
        >
          <input
            required
            placeholder="عنوان الاجتماع"
            value={meetingForm.title}
            onChange={(e) => setMeetingForm({ ...meetingForm, title: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={meetingForm.date}
              onChange={(e) => setMeetingForm({ ...meetingForm, date: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
            <input
              placeholder="المكان"
              value={meetingForm.location}
              onChange={(e) => setMeetingForm({ ...meetingForm, location: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
          </div>
          <input
            placeholder="الحاضرون"
            value={meetingForm.attendees}
            onChange={(e) => setMeetingForm({ ...meetingForm, attendees: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <input
            placeholder="جدول الأعمال"
            value={meetingForm.agenda}
            onChange={(e) => setMeetingForm({ ...meetingForm, agenda: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <textarea
            rows={2}
            placeholder="محضر الاجتماع والقرارات"
            value={meetingForm.decisions}
            onChange={(e) => setMeetingForm({ ...meetingForm, decisions: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ الاجتماع
          </button>
        </form>
      </Modal>

      <Modal open={decisionModal} onClose={() => setDecisionModal(false)} title="إصدار قرار إداري">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('decisions', 'upsert', {
              id: `dec-${crypto.randomUUID().slice(0, 8)}`,
              center_id: defaultCenter,
              ...decisionForm,
            });
            notifyToast('تم حفظ القرار الإداري');
            setDecisionModal(false);
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-2 gap-2">
            <input
              required
              placeholder="رقم القرار"
              value={decisionForm.decision_number}
              onChange={(e) => setDecisionForm({ ...decisionForm, decision_number: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono-num"
            />
            <input
              type="date"
              value={decisionForm.date}
              onChange={(e) => setDecisionForm({ ...decisionForm, date: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            />
          </div>
          <input
            required
            placeholder="عنوان القرار"
            value={decisionForm.title}
            onChange={(e) => setDecisionForm({ ...decisionForm, title: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <textarea
            rows={3}
            placeholder="نص القرار"
            value={decisionForm.content}
            onChange={(e) => setDecisionForm({ ...decisionForm, content: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ القرار
          </button>
        </form>
      </Modal>

      <Modal open={visitModal} onClose={() => setVisitModal(false)} title="توثيق زيارة إشرافية">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('supervisory_visits', 'upsert', {
              id: `vis-${crypto.randomUUID().slice(0, 8)}`,
              center_id: defaultCenter,
              ...visitForm,
            });
            notifyToast('تم حفظ الزيارة الإشرافية');
            setVisitModal(false);
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-2 gap-2">
            <select
              value={visitForm.circle_id}
              onChange={(e) => setVisitForm({ ...visitForm, circle_id: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              {bundle.circles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={visitForm.teacher_id}
              onChange={(e) => setVisitForm({ ...visitForm, teacher_id: e.target.value })}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              {bundle.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                </option>
              ))}
            </select>
          </div>
          <input
            required
            placeholder="أهداف الزيارة"
            value={visitForm.objectives}
            onChange={(e) => setVisitForm({ ...visitForm, objectives: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <input
            placeholder="نقاط القوة"
            value={visitForm.strengths}
            onChange={(e) => setVisitForm({ ...visitForm, strengths: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <input
            placeholder="جوانب التحسين والتوصيات"
            value={visitForm.recommendations}
            onChange={(e) => setVisitForm({ ...visitForm, recommendations: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ الزيارة
          </button>
        </form>
      </Modal>

      <Modal open={planModal} onClose={() => setPlanModal(false)} title="إضافة خطة إدارية">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await mutateRecord('admin_plans', 'upsert', {
              id: `apl-${crypto.randomUUID().slice(0, 8)}`,
              center_id: defaultCenter,
              ...planForm,
            });
            notifyToast('تمت إضافة الخطة الإدارية');
            setPlanModal(false);
          }}
          className="space-y-3 text-xs"
        >
          <input
            required
            placeholder="عنوان الخطة"
            value={planForm.title}
            onChange={(e) => setPlanForm({ ...planForm, title: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <select
            value={planForm.period}
            onChange={(e) => setPlanForm({ ...planForm, period: e.target.value as 'أسبوعية' | 'شهرية' | 'سنوية' })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          >
            <option value="أسبوعية">أسبوعية</option>
            <option value="شهرية">شهرية</option>
            <option value="سنوية">سنوية</option>
          </select>
          <input
            placeholder="الأهداف"
            value={planForm.objectives}
            onChange={(e) => setPlanForm({ ...planForm, objectives: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <input
            placeholder="مؤشرات الأداء"
            value={planForm.kpis}
            onChange={(e) => setPlanForm({ ...planForm, kpis: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ الخطة
          </button>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteAffair}
        onClose={() => setConfirmDeleteAffair(null)}
        onConfirm={async () => {
          if (!confirmDeleteAffair) return;
          setDeletingAffair(true);
          try {
            await mutateRecord(confirmDeleteAffair.table, 'delete', confirmDeleteAffair.record);
            notifyToast(`تم حذف «${confirmDeleteAffair.name}» بنجاح`, 'info');
            setConfirmDeleteAffair(null);
          } finally {
            setDeletingAffair(false);
          }
        }}
        title={confirmDeleteAffair?.title || 'تأكيد الحذف'}
        itemName={confirmDeleteAffair?.name}
        description="سيتم حذف هذا السجل نهائيًا من السجلات الإدارية والمزامنة."
        busy={deletingAffair}
        confirmTestId="confirm-delete-affair-btn"
      />
    </div>
  );
};
