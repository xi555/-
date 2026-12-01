import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckSquare, FileSpreadsheet, Printer, RefreshCw, Save, Trash2, UserMinus } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { AttendanceStatus } from '../../types/itqan.ts';
import { exportArabicTableToPdf, exportToExcel } from '../../utils/exportTools.ts';
import { ConfirmDeleteModal, EmptyState, PageHeader } from '../ui/CommonUI.tsx';

const ATTENDANCE_STATUSES: AttendanceStatus[] = ['حاضر', 'غائب', 'غائب بعذر', 'متأخر'];

export const AttendanceModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [circleId, setCircleId] = useState('');
  const [draftMap, setDraftMap] = useState<Record<string, { status: AttendanceStatus; reason: string }>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDeleteSheet, setConfirmDeleteSheet] = useState(false);
  const [deletingSheet, setDeletingSheet] = useState(false);

  const circles = useMemo(() => {
    if (!bundle) return [];
    return bundle.circles.filter((c) => selectedCenterFilter === 'all' || c.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);

  useEffect(() => {
    if (!circleId && circles.length > 0) {
      setCircleId(circles[0].id);
    }
  }, [circles, circleId]);

  const selectedCircle = circles.find((c) => c.id === circleId);
  const centerSetting = bundle?.settings.find((s) => s.center_id === selectedCircle?.center_id);
  const absenceThreshold = centerSetting?.absence_alert_threshold ?? 3;

  // Students in circle: exclude dropped/archived from NEW sheets unless already recorded in this historical session!
  const existingSession = useMemo(() => {
    if (!bundle || !circleId) return null;
    return bundle.attendance_sessions.find((s) => s.circle_id === circleId && s.date === date) || null;
  }, [bundle, circleId, date]);

  const existingRecords = useMemo(() => {
    if (!bundle || !circleId) return [];
    return bundle.attendance_records.filter((r) => r.circle_id === circleId && r.date === date);
  }, [bundle, circleId, date]);

  const sheetStudents = useMemo(() => {
    if (!bundle || !circleId) return [];
    const existingStudentIds = new Set(existingRecords.map((r) => r.student_id));
    return bundle.students.filter(
      (s) =>
        s.circle_id === circleId &&
        (existingStudentIds.has(s.id) || (s.status !== 'منقطع' && s.status !== 'مؤرشف' && s.status !== 'موقوف'))
    );
  }, [bundle, circleId, existingRecords]);

  useEffect(() => {
    const next: Record<string, { status: AttendanceStatus; reason: string }> = {};
    for (const st of sheetStudents) {
      const found = existingRecords.find((r) => r.student_id === st.id);
      next[st.id] = {
        status: found ? found.status : 'حاضر',
        reason: found?.reason || '',
      };
    }
    setDraftMap(next);
  }, [sheetStudents, existingRecords]);

  // Dropout alert calculation (recent absences >= threshold)
  const absenceAlerts = useMemo(() => {
    if (!bundle) return [];
    const alerts: Array<{ studentId: string; fullName: string; absences: number; status: string }> = [];
    for (const s of bundle.students) {
      if (selectedCenterFilter !== 'all' && s.center_id !== selectedCenterFilter) continue;
      if (s.status === 'مؤرشف' || s.status === 'منقطع') continue;
      const stRecs = bundle.attendance_records.filter((r) => r.student_id === s.id);
      const absCount = stRecs.filter((r) => r.status === 'غائب').length;
      if (absCount >= absenceThreshold) {
        alerts.push({ studentId: s.id, fullName: s.full_name, absences: absCount, status: s.status });
      }
    }
    return alerts;
  }, [bundle, selectedCenterFilter, absenceThreshold]);

  const droppedStudents = useMemo(() => {
    if (!bundle) return [];
    return bundle.students.filter(
      (s) => s.status === 'منقطع' && (selectedCenterFilter === 'all' || s.center_id === selectedCenterFilter)
    );
  }, [bundle, selectedCenterFilter]);

  if (!bundle) return null;

  const markAllPresent = () => {
    const next: Record<string, { status: AttendanceStatus; reason: string }> = {};
    for (const st of sheetStudents) {
      next[st.id] = { status: 'حاضر', reason: '' };
    }
    setDraftMap(next);
  };

  const handleSaveSheet = async () => {
    if (!selectedCircle || sheetStudents.length === 0) return;
    setSaving(true);
    try {
      const sessionId = existingSession?.id || `att-${selectedCircle.id}-${date}`;
      await mutateRecord('attendance_sessions', 'upsert', {
        id: sessionId,
        center_id: selectedCircle.center_id,
        circle_id: selectedCircle.id,
        date,
        recorded_by: user?.full_name || '',
        notes: '',
        version: existingSession?.version || 0,
        created_at: existingSession?.created_at || new Date().toISOString(),
      });

      for (const st of sheetStudents) {
        const entry = draftMap[st.id] || { status: 'حاضر' as AttendanceStatus, reason: '' };
        const prevRec = existingRecords.find((r) => r.student_id === st.id);
        await mutateRecord('attendance_records', 'upsert', {
          id: prevRec?.id || `ar-${sessionId}-${st.id}`,
          session_id: sessionId,
          center_id: selectedCircle.center_id,
          circle_id: selectedCircle.id,
          student_id: st.id,
          date,
          status: entry.status,
          reason: entry.reason,
          version: prevRec?.version || 0,
          created_at: prevRec?.created_at || new Date().toISOString(),
        });
      }
      notifyToast('تم حفظ كشف الحضور والغياب بنجاح');
    } finally {
      setSaving(false);
    }
  };

  const approveDropout = async (studentId: string) => {
    const st = bundle.students.find((s) => s.id === studentId);
    if (!st) return;
    await mutateRecord('students', 'upsert', { ...st, status: 'منقطع' });
    notifyToast(`تم اعتماد حالة الانقطاع للطالب ${st.full_name} وإيقاف ظهوره في الكشوف اللاحقة`, 'warning');
  };

  const reactivateStudent = async (studentId: string) => {
    const st = bundle.students.find((s) => s.id === studentId);
    if (!st) return;
    await mutateRecord('students', 'upsert', { ...st, status: 'منتظم' });
    notifyToast(`تمت إعادة تفعيل الطالب ${st.full_name}`);
  };

  const handleExportExcel = () => {
    exportToExcel(
      sheetStudents.map((st) => ({
        التاريخ: date,
        الحلقة: selectedCircle?.name || '',
        الطالب: st.full_name,
        الحالة: draftMap[st.id]?.status || 'حاضر',
        السبب: draftMap[st.id]?.reason || '',
      })),
      'الحضور',
      `حضور_${selectedCircle?.name || 'حلقة'}_${date}`
    );
  };

  const handleExportPdf = () => {
    exportArabicTableToPdf({
      title: `كشف الحضور والغياب — ${selectedCircle?.name || ''}`,
      subtitle: `التاريخ: ${date} · المسجل: ${user?.full_name || ''}`,
      columns: ['الطالب', 'الحالة', 'السبب'],
      rows: sheetStudents.map((st) => [
        st.full_name,
        draftMap[st.id]?.status || 'حاضر',
        draftMap[st.id]?.reason || '—',
      ]),
      footerSignatures: ['توقيع المحفظ', 'اعتماد مدير المركز'],
      fileName: `حضور_${date}`,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="الحضور والغياب اليومي"
        subtitle={existingSession ? 'كشف محفوظ مسبقًا — يمكنك التعديل والحفظ دون تكرار' : 'اختر التاريخ والحلقة لتسجيل الحضور بأقل عدد من النقرات'}
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              <span>PDF</span>
            </button>
          </div>
        }
      />

      {/* Selection Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
          <div>
            <label className="block text-xs font-semibold mb-1">التاريخ</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">الحلقة</label>
            <select
              value={circleId}
              onChange={(e) => setCircleId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
            >
              {circles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={markAllPresent}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
          >
            <Check className="w-4 h-4 text-emerald-600" />
            <span>تحديد الجميع حاضرين</span>
          </button>
          {existingSession && hasPermission('manage_attendance') && (
            <button
              type="button"
              data-testid="delete-attendance-sheet-btn"
              onClick={() => setConfirmDeleteSheet(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 min-h-[42px]"
            >
              <Trash2 className="w-4 h-4" />
              <span>حذف الكشف</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving || sheetStudents.length === 0}
            onClick={handleSaveSheet}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50 min-h-[42px]"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'جاري الحفظ...' : existingSession ? 'تحديث الكشف' : 'حفظ الكشف'}</span>
          </button>
        </div>
      </div>

      {/* Attendance Sheet Rows */}
      {sheetStudents.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="w-6 h-6" />}
          title="لا يوجد طلاب نشطون في هذه الحلقة"
          description="اختر حلقة أخرى أو أضف طلابًا إلى الحلقة أولًا."
        />
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {sheetStudents.map((st, idx) => {
            const entry = draftMap[st.id] || { status: 'حاضر' as AttendanceStatus, reason: '' };
            const totalStRecs = bundle.attendance_records.filter((r) => r.student_id === st.id);
            const presentCount = totalStRecs.filter((r) => r.status === 'حاضر' || r.status === 'متأخر').length;
            const rate = totalStRecs.length > 0 ? Math.round((presentCount / totalStRecs.length) * 100) : 100;

            return (
              <div key={st.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    <span className="font-mono-num text-slate-400 ml-2">{idx + 1}.</span>
                    {st.full_name}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    نسبة الحضور التراكمية: {rate}% · الحالة: {st.status}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {ATTENDANCE_STATUSES.map((statusOption) => {
                      const active = entry.status === statusOption;
                      const activeStyle =
                        statusOption === 'حاضر'
                          ? 'bg-[#064E3B] text-white border-[#064E3B]'
                          : statusOption === 'غائب'
                          ? 'bg-rose-600 text-white border-rose-600'
                          : statusOption === 'غائب بعذر'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-slate-800 text-white border-slate-800';
                      return (
                        <button
                          key={statusOption}
                          type="button"
                          onClick={() =>
                            setDraftMap((prev) => ({
                              ...prev,
                              [st.id]: { ...entry, status: statusOption },
                            }))
                          }
                          className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition-colors min-h-[42px] whitespace-nowrap ${
                            active
                              ? activeStyle
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {statusOption}
                        </button>
                      );
                    })}
                  </div>

                  {(entry.status === 'غائب' || entry.status === 'غائب بعذر' || entry.status === 'متأخر') && (
                    <input
                      type="text"
                      value={entry.reason}
                      onChange={(e) =>
                        setDraftMap((prev) => ({
                          ...prev,
                          [st.id]: { ...entry, reason: e.target.value },
                        }))
                      }
                      placeholder="سبب الغياب أو التأخير..."
                      className="sm:w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Absence Threshold & Dropout Management */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              تنبيهات الغياب المتكرر (الحد المعتمد: {absenceThreshold} مرات)
            </h3>
          </div>
          {absenceAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">لا توجد حالات تجاوزت حد الغياب المعتمد حاليًا</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {absenceAlerts.map((a) => (
                <div key={a.studentId} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{a.fullName}</p>
                    <p className="text-rose-600 tabular-nums">إجمالي الغياب: {a.absences} مرات</p>
                  </div>
                  {hasPermission('approve_dropout') && (
                    <button
                      type="button"
                      onClick={() => approveDropout(a.studentId)}
                      className="inline-flex items-center gap-1 rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                      <span>اعتماد انقطاع</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
            الطلاب المنقطعون (مخفيون من الكشوف الجديدة مع حفظ السجل التاريخي)
          </h3>
          {droppedStudents.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">لا يوجد طلاب منقطعون</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {droppedStudents.map((s) => (
                <div key={s.id} className="py-2.5 flex items-center justify-between text-xs">
                  <span className="font-semibold">{s.full_name}</span>
                  {hasPermission('manage_students') && (
                    <button
                      type="button"
                      onClick={() => reactivateStudent(s.id)}
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 text-xs font-semibold text-[#064E3B] dark:text-emerald-300"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>إعادة تفعيل</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDeleteModal
        open={confirmDeleteSheet}
        onClose={() => setConfirmDeleteSheet(false)}
        onConfirm={async () => {
          if (!existingSession) return;
          setDeletingSheet(true);
          try {
            await mutateRecord('attendance_sessions', 'delete', existingSession);
            notifyToast('تم حذف كشف الحضور والغياب المحدد بنجاح', 'info');
            setConfirmDeleteSheet(false);
          } finally {
            setDeletingSheet(false);
          }
        }}
        title="تأكيد حذف كشف الحضور"
        itemName={selectedCircle ? `${selectedCircle.name} (${date})` : date}
        description="سيتم حذف كشف الحضور والغياب لهذا التاريخ ولن يُحتسب ضمن نسب الحضور والغياب."
        busy={deletingSheet}
        confirmTestId="confirm-delete-attendance-btn"
      />
    </div>
  );
};
