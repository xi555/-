import React, { useMemo, useState } from 'react';
import { Bell, CalendarDays, Send, Trash2 } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { NotificationItem } from '../../types/itqan.ts';
import { formatGregorianDate, formatHijriDate } from '../../utils/arabic.ts';
import { ConfirmDeleteModal, Modal, PageHeader } from '../ui/CommonUI.tsx';

export const NotificationsModule: React.FC = () => {
  const { user, bundle, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canSend = hasPermission('send_notifications');
  const [open, setOpen] = useState(false);
  const [confirmDeleteNtf, setConfirmDeleteNtf] = useState<NotificationItem | null>(null);
  const [deletingNtf, setDeletingNtf] = useState(false);

  const [form, setForm] = useState({
    target_scope: 'all' as NotificationItem['target_scope'],
    target_id: '',
    center_id: '',
    category: 'تعميم' as NotificationItem['category'],
    title: '',
    message: '',
  });

  if (!bundle) return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await mutateRecord('notifications', 'upsert', {
      id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
      center_id: form.target_scope === 'all' ? null : form.center_id || user?.center_id || null,
      target_scope: form.target_scope,
      target_id: form.target_id || null,
      category: form.category,
      title: form.title,
      message: form.message,
      sender_name: user?.full_name || 'الإدارة',
      read_by: [],
    });
    notifyToast('تم إرسال التعميم / الإشعار بنجاح');
    setOpen(false);
    setForm({ ...form, title: '', message: '' });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="التعاميم والإشعارات"
        subtitle="تعميم موجه لجميع المراكز أو مركز محدد أو حلقة أو مجموعة مستخدمين مع تتبع حالة القراءة"
        actions={
          canSend && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white"
            >
              <Send className="w-4 h-4" />
              <span>إرسال تعميم / تنبيه</span>
            </button>
          )
        }
      />

      <div className="space-y-3">
        {bundle.notifications.map((n) => {
          const isRead = user ? (n.read_by || []).includes(user.id) : false;
          return (
            <div
              key={n.id}
              className={`rounded-2xl border p-5 ${
                isRead
                  ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  : 'border-[#10B981]/50 bg-emerald-50/40 dark:bg-emerald-950/20'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs text-slate-500">
                    {n.category} · المرسل: {n.sender_name} · <span className="font-mono-num">{n.created_at.slice(0, 10)}</span> · قُرئ بواسطة {(n.read_by || []).length}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Bell className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
                    <span>{n.title}</span>
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{n.message}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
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
                      className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      تأكيد القراءة
                    </button>
                  )}
                  {canSend && (user?.role === 'super_admin' || n.center_id === user?.center_id) && (
                    <button
                      type="button"
                      data-testid={`delete-notification-${n.id}`}
                      onClick={() => setConfirmDeleteNtf(n)}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      title="حذف التعميم"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="إرسال تعميم أو إشعار">
        <form onSubmit={handleSend} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block font-semibold mb-1">نطاق الإرسال</label>
              <select
                value={form.target_scope}
                onChange={(e) => setForm({ ...form, target_scope: e.target.value as NotificationItem['target_scope'] })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
              >
                <option value="all">جميع المراكز</option>
                <option value="center">مركز محدد</option>
                <option value="circle">حلقة محددة</option>
                <option value="role">مجموعة مستخدمين (محفظين / طلاب)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">التصنيف</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as NotificationItem['category'] })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
              >
                <option value="تعميم">تعميم</option>
                <option value="تنبيه غياب">تنبيه غياب</option>
                <option value="اختبار">اختبار</option>
                <option value="اجتماع">اجتماع</option>
                <option value="دورة">دورة</option>
                <option value="تذكير حفظ">تذكير حفظ</option>
              </select>
            </div>
          </div>

          {form.target_scope === 'center' && (
            <select
              value={form.center_id}
              onChange={(e) => setForm({ ...form, center_id: e.target.value, target_id: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              <option value="">اختر المركز</option>
              {bundle.centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {form.target_scope === 'circle' && (
            <select
              value={form.target_id}
              onChange={(e) => setForm({ ...form, target_id: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              <option value="">اختر الحلقة</option>
              {bundle.circles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {form.target_scope === 'role' && (
            <select
              value={form.target_id}
              onChange={(e) => setForm({ ...form, target_id: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2"
            >
              <option value="teacher">المحفظون</option>
              <option value="student">الطلاب</option>
              <option value="admin">الإداريون</option>
            </select>
          )}

          <input
            required
            placeholder="عنوان التعميم"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
          />
          <textarea
            required
            rows={3}
            placeholder="نص التعميم أو التذكير..."
            value={form.message}
            onChange={(e) => setForm({ ...form, message: e.target.value })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
          />
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 font-semibold text-white">
            إرسال الآن
          </button>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteNtf}
        onClose={() => setConfirmDeleteNtf(null)}
        onConfirm={async () => {
          if (!confirmDeleteNtf) return;
          setDeletingNtf(true);
          try {
            await mutateRecord('notifications', 'delete', confirmDeleteNtf);
            notifyToast(`تم حذف التعميم «${confirmDeleteNtf.title}»`, 'info');
            setConfirmDeleteNtf(null);
          } finally {
            setDeletingNtf(false);
          }
        }}
        title="تأكيد حذف التعميم"
        itemName={confirmDeleteNtf?.title}
        description="سيتم حذف هذا التعميم أو الإشعار من جميع حسابات المركز."
        busy={deletingNtf}
        confirmTestId="confirm-delete-notification-btn"
      />
    </div>
  );
};

export const CalendarModule: React.FC = () => {
  const { bundle, selectedCenterFilter } = useItqan();
  const [viewMode, setViewMode] = useState<'month' | 'week' | 'day'>('month');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [hijriOffset, setHijriOffset] = useState(() => bundle?.settings[0]?.hijri_offset ?? 0);

  const events = useMemo(() => {
    if (!bundle) return [];
    const list: Array<{ id: string; date: string; kind: string; title: string; color: string }> = [];
    const filterCtr = (cid?: string | null) => selectedCenterFilter === 'all' || !cid || cid === selectedCenterFilter;

    for (const ex of bundle.exams) {
      if (filterCtr(ex.center_id)) list.push({ id: ex.id, date: ex.date, kind: 'اختبار', title: ex.name, color: '#064E3B' });
    }
    for (const m of bundle.meetings) {
      if (filterCtr(m.center_id)) list.push({ id: m.id, date: m.date, kind: 'اجتماع', title: m.title, color: '#0F172A' });
    }
    for (const a of bundle.activities) {
      if (filterCtr(a.center_id)) list.push({ id: a.id, date: a.date, kind: 'نشاط', title: a.name, color: '#C5A059' });
    }
    for (const c of bundle.courses) {
      if (filterCtr(c.center_id)) list.push({ id: c.id, date: c.start_date, kind: 'دورة', title: c.name, color: '#10B981' });
    }
    for (const t of bundle.tasks) {
      if (filterCtr(t.center_id)) list.push({ id: t.id, date: t.due_date, kind: 'مهمة', title: t.title, color: '#D97706' });
    }
    return list;
  }, [bundle, selectedCenterFilter]);

  if (!bundle) return null;

  const currentMonthPrefix = selectedDate.slice(0, 7);
  const [year, month] = currentMonthPrefix.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthDays = Array.from({ length: daysInMonth }, (_, i) => {
    const dayStr = String(i + 1).padStart(2, '0');
    return `${currentMonthPrefix}-${dayStr}`;
  });

  const dayEvents = events.filter((e) => e.date === selectedDate);

  return (
    <div className="space-y-6">
      <PageHeader
        title="التقويم الموحد (ميلادي وهجري)"
        subtitle={`${formatHijriDate(selectedDate, hijriOffset)} · ${formatGregorianDate(selectedDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs">
              <span>تصحيح الهجري:</span>
              <button type="button" onClick={() => setHijriOffset((o) => o - 1)} className="px-1.5 font-bold">
                -
              </button>
              <span className="font-mono-num font-bold">{hijriOffset >= 0 ? `+${hijriOffset}` : hijriOffset}</span>
              <button type="button" onClick={() => setHijriOffset((o) => o + 1)} className="px-1.5 font-bold">
                +
              </button>
            </div>
            <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs">
              {(['month', 'week', 'day'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`px-3 py-1.5 rounded-lg font-semibold ${
                    viewMode === m ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-500'
                  }`}
                >
                  {m === 'month' ? 'شهري' : m === 'week' ? 'أسبوعي' : 'يومي'}
                </button>
              ))}
            </div>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono-num"
            />
            <span className="text-xs text-slate-500">{events.length} حدث مجدول</span>
          </div>

          {viewMode === 'month' && (
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
              {monthDays.map((iso) => {
                const evs = events.filter((e) => e.date === iso);
                const isSelected = iso === selectedDate;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedDate(iso)}
                    className={`rounded-xl border p-2 text-right min-h-[72px] flex flex-col justify-between transition-colors ${
                      isSelected
                        ? 'border-[#064E3B] bg-emerald-50/50 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="font-mono-num text-xs font-bold">{Number(iso.slice(8))}</span>
                    <div className="space-y-0.5 w-full">
                      {evs.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          className="text-[10px] truncate rounded px-1 py-0.5 text-white"
                          style={{ backgroundColor: ev.color }}
                        >
                          {ev.kind}: {ev.title}
                        </div>
                      ))}
                      {evs.length > 2 && <span className="text-[10px] text-slate-400">+{evs.length - 2}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {viewMode !== 'month' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {(viewMode === 'day' ? dayEvents : events).map((ev) => (
                <div key={ev.id} className="py-3 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{ev.title}</p>
                    <p className="text-slate-500">{ev.kind}</p>
                  </div>
                  <span className="font-mono-num text-slate-500">{ev.date}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
            <h3 className="text-sm font-bold">أحداث يوم {selectedDate}</h3>
          </div>
          <p className="text-xs text-slate-500">{formatHijriDate(selectedDate, hijriOffset)}</p>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
            {dayEvents.map((ev) => (
              <div key={ev.id} className="py-2.5 text-xs">
                <p className="font-bold text-slate-900 dark:text-white">{ev.title}</p>
                <p className="text-slate-500">{ev.kind}</p>
              </div>
            ))}
            {dayEvents.length === 0 && (
              <p className="text-xs text-slate-500 py-6 text-center">لا توجد أحداث مجدولة في هذا اليوم</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
