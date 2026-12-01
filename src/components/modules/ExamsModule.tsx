import React, { useMemo, useState } from 'react';
import { Award, CheckCircle2, ClipboardCheck, FileSpreadsheet, Plus, Trash2 } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { Exam, ExamResult, ExamType } from '../../types/itqan.ts';
import { computeGradeLabel } from '../../utils/arabic.ts';
import { exportArabicTableToPdf, exportToExcel } from '../../utils/exportTools.ts';
import { ConfirmDeleteModal, EmptyState, Modal, PageHeader } from '../ui/CommonUI.tsx';

const EXAM_TYPES: ExamType[] = [
  'اختبار حفظ',
  'اختبار مراجعة',
  'اختبار تجويد',
  'اختبار إتقان الفاتحة',
  'اختبار أجزاء القرآن',
  'اختبار القرآن كاملًا',
  'اختبار تأهيل المحفظين',
  'اختبارات الدورات',
];

export const ExamsModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast, setActiveSection } = useItqan();
  const canManage = hasPermission('manage_exams');
  const canApprove = hasPermission('approve_exam_results');

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
  const [confirmDeleteExam, setConfirmDeleteExam] = useState<Exam | null>(null);
  const [confirmDeleteResult, setConfirmDeleteResult] = useState<ExamResult | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);
  const [gradeForm, setGradeForm] = useState({
    student_id: '',
    mem_score: 45,
    tajweed_score: 27,
    performance_score: 18,
    examiner_notes: '',
  });

  const [examForm, setExamForm] = useState({
    center_id: '',
    circle_id: '',
    name: '',
    type: 'اختبار حفظ' as ExamType,
    syllabus: '',
    date: new Date().toISOString().slice(0, 10),
    examiner_name: '',
    total_score: 100,
    passing_score: 60,
  });

  const exams = useMemo(() => {
    if (!bundle) return [];
    return bundle.exams.filter((e) => selectedCenterFilter === 'all' || e.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);

  if (!bundle) return null;

  const openCreate = () => {
    const defaultCenter = user?.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || '');
    setExamForm({
      center_id: defaultCenter,
      circle_id: '',
      name: '',
      type: 'اختبار حفظ',
      syllabus: '',
      date: new Date().toISOString().slice(0, 10),
      examiner_name: user?.full_name || '',
      total_score: 100,
      passing_score: 60,
    });
    setCreateOpen(true);
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    await mutateRecord('exams', 'upsert', {
      id: `exm-${crypto.randomUUID().slice(0, 8)}`,
      ...examForm,
      circle_id: examForm.circle_id || null,
      status: 'مجدول',
    });
    notifyToast('تم إنشاء الاختبار القرآني بنجاح');
    setCreateOpen(false);
  };

  const examResults = selectedExam ? bundle.exam_results.filter((r) => r.exam_id === selectedExam.id) : [];
  const examCenterSettings = selectedExam ? bundle.settings.find((s) => s.center_id === selectedExam.center_id) : undefined;
  const centerStudents = selectedExam
    ? bundle.students.filter((s) => s.center_id === selectedExam.center_id && (!selectedExam.circle_id || s.circle_id === selectedExam.circle_id))
    : [];

  const handleSaveResult = async (approve: boolean) => {
    if (!selectedExam || !gradeForm.student_id) {
      notifyToast('يرجى اختيار الطالب', 'warning');
      return;
    }
    if (approve && !canApprove) {
      notifyToast('ليست لديك صلاحية الاعتماد الرسمي للنتائج', 'error');
      return;
    }
    const total = Number(gradeForm.mem_score) + Number(gradeForm.tajweed_score) + Number(gradeForm.performance_score);
    const pct = Math.min(100, Math.round((total / Math.max(1, selectedExam.total_score)) * 100));
    const grade = computeGradeLabel(pct, examCenterSettings?.grading_scale);
    const passed = total >= selectedExam.passing_score ? 1 : 0;
    const prev = examResults.find((r) => r.student_id === gradeForm.student_id);

    await mutateRecord('exam_results', 'upsert', {
      id: prev?.id || `exr-${selectedExam.id}-${gradeForm.student_id}`,
      exam_id: selectedExam.id,
      center_id: selectedExam.center_id,
      student_id: gradeForm.student_id,
      mem_score: Number(gradeForm.mem_score),
      tajweed_score: Number(gradeForm.tajweed_score),
      performance_score: Number(gradeForm.performance_score),
      total_score: total,
      percentage: pct,
      grade,
      passed,
      status: approve ? 'معتمد' : 'مسودة',
      examiner_notes: gradeForm.examiner_notes,
      version: prev?.version || 0,
      created_at: prev?.created_at || new Date().toISOString(),
    });
    notifyToast(approve ? 'تم اعتماد النتيجة رسميًا وتسجيلها في سجل العمليات' : 'تم حفظ النتيجة كمسودة');
  };

  const handleBatchIssueCertificates = async () => {
    if (!selectedExam) return;
    const passing = examResults.filter((r) => r.passed === 1 && r.status === 'معتمد');
    if (passing.length === 0) {
      notifyToast('لا توجد نتائج ناجحة معتمدة لإصدار شهادات جماعية', 'warning');
      return;
    }
    const center = bundle.centers.find((c) => c.id === selectedExam.center_id);
    for (const res of passing) {
      const student = bundle.students.find((s) => s.id === res.student_id);
      if (!student) continue;
      const teacher = bundle.teachers.find((t) => t.id === student.teacher_id);
      await mutateRecord('certificates', 'upsert', {
        id: `crt-${selectedExam.id}-${student.id}`,
        center_id: selectedExam.center_id,
        student_id: student.id,
        exam_id: selectedExam.id,
        serial_number: `ITQ-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
        type: 'شهادة نجاح',
        template_id: examCenterSettings?.default_certificate_template || 'emerald_royal',
        recipient_name: student.full_name,
        center_name: center?.name || '',
        title: `شهادة نجاح في ${selectedExam.name}`,
        body_text: `تشهد إدارة ${center?.name || 'المركز'} باجتياز الطالب ${student.full_name} مقرر ${selectedExam.syllabus || selectedExam.name} بنجاح وتفوق.`,
        reason: selectedExam.name,
        score: `${res.percentage}%`,
        grade: res.grade,
        issue_date: new Date().toISOString().slice(0, 10),
        teacher_name: teacher?.full_name || '',
        examiner_name: selectedExam.examiner_name,
        director_name: center?.director_name || '',
        include_stamp: 1,
      });
    }
    notifyToast(`تم إصدار ${passing.length} شهادة نجاح جماعية بنجاح`);
    setActiveSection('certificates');
  };

  const exportResultsSheet = (filterPass?: boolean) => {
    if (!selectedExam) return;
    const list = examResults.filter((r) => (filterPass === undefined ? true : Boolean(r.passed) === filterPass));
    exportToExcel(
      list.map((r) => ({
        الطالب: bundle.students.find((s) => s.id === r.student_id)?.full_name || '',
        الحفظ: r.mem_score,
        التجويد: r.tajweed_score,
        الأداء: r.performance_score,
        المجموع: r.total_score,
        النسبة: `${r.percentage}%`,
        التقدير: r.grade,
        النتيجة: r.passed ? 'ناجح' : 'راسب',
        الحالة: r.status,
      })),
      'نتائج الاختبار',
      `كشف_${selectedExam.name}`
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="الاختبارات القرآنية والنتائج"
        subtitle="رصد الدرجات (مسودة أو اعتماد رسمي)، سلم التقديرات، وإصدار الشهادات الفردي والجماعي"
        actions={
          canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء اختبار جديد</span>
            </button>
          )
        }
      />

      {exams.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck className="w-6 h-6" />}
          title="لا توجد اختبارات مسجلة"
          description="أنشئ اختبارًا جديدًا لبدء رصد الدرجات وإصدار الشهادات."
          actionLabel={canManage ? 'إنشاء اختبار' : undefined}
          onAction={canManage ? openCreate : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {exams.map((ex) => {
            const resCount = bundle.exam_results.filter((r) => r.exam_id === ex.id).length;
            const center = bundle.centers.find((c) => c.id === ex.center_id);
            return (
              <div
                key={ex.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-slate-500">
                      {ex.type} · {center?.name} · {ex.date}
                    </p>
                    {canManage && (
                      <button
                        type="button"
                        data-testid={`delete-exam-${ex.id}`}
                        onClick={() => setConfirmDeleteExam(ex)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0"
                        title="حذف الاختبار"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">{ex.name}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5">المقرر: {ex.syllabus || '—'}</p>
                  <p className="text-xs text-slate-500 mt-1">
                    الممتحن: {ex.examiner_name} · النجاح من {ex.passing_score}/{ex.total_score}
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="font-mono-num text-slate-500">{resCount} نتيجة مرصودة</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExam(ex);
                      const firstSt = bundle.students.find((s) => s.center_id === ex.center_id);
                      setGradeForm((g) => ({ ...g, student_id: firstSt?.id || '' }));
                    }}
                    className="font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    رصد النتائج والناجحين ←
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Exam Results & Grading Modal */}
      <Modal
        open={!!selectedExam}
        onClose={() => setSelectedExam(null)}
        title={selectedExam ? selectedExam.name : ''}
        subtitle={selectedExam ? `${selectedExam.type} · المقرر: ${selectedExam.syllabus}` : ''}
        maxWidth="max-w-4xl"
      >
        {selectedExam && (
          <div className="space-y-5">
            {canManage && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3">
                <h4 className="text-xs font-bold">رصد درجة متقدم</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="lg:col-span-2">
                    <label className="block text-[11px] font-semibold mb-1">الطالب</label>
                    <select
                      value={gradeForm.student_id}
                      onChange={(e) => setGradeForm({ ...gradeForm, student_id: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    >
                      {centerStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">الحفظ (50)</label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={gradeForm.mem_score}
                      onChange={(e) => setGradeForm({ ...gradeForm, mem_score: Number(e.target.value) })}
                      className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">التجويد (30)</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={gradeForm.tajweed_score}
                      onChange={(e) => setGradeForm({ ...gradeForm, tajweed_score: Number(e.target.value) })}
                      className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">الأداء (20)</label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={gradeForm.performance_score}
                      onChange={(e) => setGradeForm({ ...gradeForm, performance_score: Number(e.target.value) })}
                      className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <input
                    value={gradeForm.examiner_notes}
                    onChange={(e) => setGradeForm({ ...gradeForm, examiner_notes: e.target.value })}
                    placeholder="ملاحظات الممتحن..."
                    className="flex-1 min-w-[200px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveResult(false)}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
                    >
                      حفظ كمسودة
                    </button>
                    {canApprove && (
                      <button
                        type="button"
                        onClick={() => handleSaveResult(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>اعتماد رسميًا</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => exportResultsSheet()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>كشف النتائج</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportResultsSheet(true)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
                >
                  كشف الناجحين
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportArabicTableToPdf({
                      title: `نتائج ${selectedExam.name}`,
                      subtitle: `التاريخ: ${selectedExam.date} · الممتحن: ${selectedExam.examiner_name}`,
                      columns: ['الطالب', 'المجموع', 'النسبة', 'التقدير', 'النتيجة', 'الاعتماد'],
                      rows: examResults.map((r) => [
                        bundle.students.find((s) => s.id === r.student_id)?.full_name || '',
                        r.total_score,
                        `${r.percentage}%`,
                        r.grade,
                        r.passed ? 'ناجح' : 'راسب',
                        r.status,
                      ]),
                      fileName: `نتائج_${selectedExam.name}`,
                    })
                  }
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
                >
                  تصدير PDF
                </button>
              </div>
              {hasPermission('issue_certificates') && (
                <button
                  type="button"
                  onClick={handleBatchIssueCertificates}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#C5A059] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Award className="w-4 h-4" />
                  <span>إصدار شهادات للناجحين جماعيًا</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3">الطالب</th>
                    <th className="py-2.5 px-3">الحفظ</th>
                    <th className="py-2.5 px-3">التجويد</th>
                    <th className="py-2.5 px-3">الأداء</th>
                    <th className="py-2.5 px-3">النسبة والتقدير</th>
                    <th className="py-2.5 px-3">الحالة</th>
                    {canManage && <th className="py-2.5 px-3 text-left">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {examResults.map((r: ExamResult) => {
                    const st = bundle.students.find((s) => s.id === r.student_id);
                    return (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-bold">{st?.full_name || '—'}</td>
                        <td className="py-2.5 px-3 font-mono-num">{r.mem_score}</td>
                        <td className="py-2.5 px-3 font-mono-num">{r.tajweed_score}</td>
                        <td className="py-2.5 px-3 font-mono-num">{r.performance_score}</td>
                        <td className="py-2.5 px-3 font-mono-num font-bold">
                          {r.percentage}% · {r.grade}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={r.passed ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                            {r.passed ? 'ناجح' : 'راسب'}
                          </span>{' '}
                          · {r.status}
                        </td>
                        {canManage && (
                          <td className="py-2.5 px-3 text-left">
                            <button
                              type="button"
                              data-testid={`delete-exam-result-${r.id}`}
                              onClick={() => setConfirmDeleteResult(r)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              title="حذف النتيجة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {examResults.length === 0 && (
                    <tr>
                      <td colSpan={canManage ? 7 : 6} className="py-6 text-center text-slate-500">
                        لم تُرصد نتائج لهذا الاختبار بعد
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Exam Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="إنشاء اختبار قرآني">
        <form onSubmit={handleCreateExam} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">اسم الاختبار *</label>
              <input
                required
                value={examForm.name}
                onChange={(e) => setExamForm({ ...examForm, name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">نوع الاختبار</label>
              <select
                value={examForm.type}
                onChange={(e) => setExamForm({ ...examForm, type: e.target.value as ExamType })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                {EXAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المركز</label>
              <select
                value={examForm.center_id}
                onChange={(e) => setExamForm({ ...examForm, center_id: e.target.value })}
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
              <label className="block text-xs font-semibold mb-1">الحلقة (اختياري)</label>
              <select
                value={examForm.circle_id}
                onChange={(e) => setExamForm({ ...examForm, circle_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="">جميع حلقات المركز</option>
                {bundle.circles
                  .filter((c) => c.center_id === examForm.center_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تاريخ الاختبار</label>
              <input
                type="date"
                value={examForm.date}
                onChange={(e) => setExamForm({ ...examForm, date: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">مقرر الاختبار</label>
              <input
                value={examForm.syllabus}
                onChange={(e) => setExamForm({ ...examForm, syllabus: e.target.value })}
                placeholder="مثال: من سورة الملك إلى الناس"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">اسم الممتحن</label>
              <input
                value={examForm.examiner_name}
                onChange={(e) => setExamForm({ ...examForm, examiner_name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">الدرجة الكلية</label>
                <input
                  type="number"
                  value={examForm.total_score}
                  onChange={(e) => setExamForm({ ...examForm, total_score: Number(e.target.value) })}
                  className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">درجة النجاح</label>
                <input
                  type="number"
                  value={examForm.passing_score}
                  onChange={(e) => setExamForm({ ...examForm, passing_score: Number(e.target.value) })}
                  className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ الاختبار
          </button>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeleteExam}
        onClose={() => setConfirmDeleteExam(null)}
        onConfirm={async () => {
          if (!confirmDeleteExam) return;
          setDeletingItem(true);
          try {
            await mutateRecord('exams', 'delete', confirmDeleteExam);
            if (selectedExam?.id === confirmDeleteExam.id) setSelectedExam(null);
            notifyToast(`تم حذف الاختبار «${confirmDeleteExam.name}» ونتائجه`, 'info');
            setConfirmDeleteExam(null);
          } finally {
            setDeletingItem(false);
          }
        }}
        title="تأكيد حذف الاختبار"
        itemName={confirmDeleteExam?.name}
        description="سيتم حذف الاختبار وجميع الدرجات والنتائج المرصودة تحته."
        busy={deletingItem}
        confirmTestId="confirm-delete-exam-btn"
      />

      <ConfirmDeleteModal
        open={!!confirmDeleteResult}
        onClose={() => setConfirmDeleteResult(null)}
        onConfirm={async () => {
          if (!confirmDeleteResult) return;
          setDeletingItem(true);
          try {
            await mutateRecord('exam_results', 'delete', confirmDeleteResult);
            notifyToast('تم حذف نتيجة الاختبار بنجاح', 'info');
            setConfirmDeleteResult(null);
          } finally {
            setDeletingItem(false);
          }
        }}
        title="تأكيد حذف النتيجة"
        itemName={
          confirmDeleteResult
            ? bundle.students.find((s) => s.id === confirmDeleteResult.student_id)?.full_name || 'نتيجة طالب'
            : undefined
        }
        description="سيتم حذف نتيجة الطالب المرصودة في هذا الاختبار."
        busy={deletingItem}
        confirmTestId="confirm-delete-exam-result-btn"
      />
    </div>
  );
};
