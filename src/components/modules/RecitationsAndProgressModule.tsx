import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Plus, Sparkles, Target, Trash2 } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import {
  aggregateMemorizedPages,
  calculateRecitationPages,
  computeStudentQuranProgress,
  formatPagesCount,
  getRecitationMemorizedPages,
  getSurahByNumber,
  QURAN_SURAHS,
  suggestNextRecitation,
  TOTAL_QURAN_AYAHS,
  validateAyahRange,
} from '../../data/quranSurahs.ts';
import type { MemorizationPlan, Recitation, RecitationRating, RecitationType } from '../../types/itqan.ts';
import { ConfirmDeleteModal, EmptyState, Modal, PageHeader } from '../ui/CommonUI.tsx';

const RECITATION_TYPES: RecitationType[] = ['حفظ جديد', 'مراجعة قريبة', 'مراجعة بعيدة'];
const RATINGS: RecitationRating[] = ['ممتاز', 'جيد جدًا', 'جيد', 'مقبول', 'يحتاج متابعة', 'لم يسمّع'];

export const RecitationsModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canEdit = hasPermission('manage_recitations');

  const students = useMemo(() => {
    if (!bundle) return [];
    return bundle.students.filter(
      (s) => (selectedCenterFilter === 'all' || s.center_id === selectedCenterFilter) && s.status !== 'مؤرشف'
    );
  }, [bundle, selectedCenterFilter]);

  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [surahNumber, setSurahNumber] = useState(78);
  const [fromAyah, setFromAyah] = useState(1);
  const [toAyah, setToAyah] = useState(15);
  const [recType, setRecType] = useState<RecitationType>('حفظ جديد');
  const [memErrors, setMemErrors] = useState(0);
  const [tajweedErrors, setTajweedErrors] = useState(0);
  const [promptsCount, setPromptsCount] = useState(0);
  const [memScore, setMemScore] = useState(98);
  const [tajweedScore, setTajweedScore] = useState(96);
  const [rating, setRating] = useState<RecitationRating>('ممتاز');
  const [pagesCount, setPagesCount] = useState<number>(() => calculateRecitationPages(78, 1, 15));
  const [notes, setNotes] = useState('');
  const [nextHomework, setNextHomework] = useState('');
  const [confirmDeleteRec, setConfirmDeleteRec] = useState<Recitation | null>(null);
  const [deletingRec, setDeletingRec] = useState(false);

  useEffect(() => {
    if (!selectedStudentId && students.length > 0) {
      setSelectedStudentId(students[0].id);
    }
  }, [students, selectedStudentId]);

  const selectedStudent = students.find((s) => s.id === selectedStudentId);

  const studentRecitations = useMemo(() => {
    if (!bundle || !selectedStudentId) return [];
    return bundle.recitations
      .filter((r) => r.student_id === selectedStudentId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  }, [bundle, selectedStudentId]);

  const lastNewMem = useMemo(
    () => studentRecitations.find((r) => r.type === 'حفظ جديد') || studentRecitations[0] || null,
    [studentRecitations]
  );

  // Suggest next Ayah range automatically when student changes
  useEffect(() => {
    if (!selectedStudentId) return;
    const suggestion = suggestNextRecitation(lastNewMem);
    setSurahNumber(suggestion.surah_number);
    setFromAyah(suggestion.from_ayah);
    setToAyah(suggestion.to_ayah);
  }, [selectedStudentId, lastNewMem?.id]);

  // Auto-calculate Mushaf pages count whenever Surah, Ayah range, type, or rating changes
  useEffect(() => {
    if (recType === 'حفظ جديد' && rating !== 'لم يسمّع') {
      setPagesCount(calculateRecitationPages(surahNumber, fromAyah, toAyah));
    } else {
      setPagesCount(0);
    }
  }, [surahNumber, fromAyah, toAyah, recType, rating]);

  const studentPageTotals = useMemo(
    () => aggregateMemorizedPages(studentRecitations, date),
    [studentRecitations, date]
  );

  if (!bundle) return null;

  const currentSurah = getSurahByNumber(surahNumber);
  const ayahValidationError = validateAyahRange(surahNumber, fromAyah, toAyah);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    if (ayahValidationError) {
      notifyToast(ayahValidationError, 'error');
      return;
    }
    const effectivePages =
      recType === 'حفظ جديد' && rating !== 'لم يسمّع' ? Math.max(0, Number(pagesCount) || 0) : 0;
    await mutateRecord('recitations', 'upsert', {
      id: `rec-${crypto.randomUUID().slice(0, 8)}`,
      center_id: selectedStudent.center_id,
      circle_id: selectedStudent.circle_id || '',
      student_id: selectedStudent.id,
      teacher_id: selectedStudent.teacher_id || user?.linked_entity_id || '',
      date,
      surah_number: surahNumber,
      from_ayah: fromAyah,
      to_ayah: toAyah,
      type: recType,
      mem_errors: memErrors,
      tajweed_errors: tajweedErrors,
      prompts_count: promptsCount,
      mem_score: memScore,
      tajweed_score: tajweedScore,
      rating,
      pages_count: effectivePages,
      notes,
      next_homework: nextHomework,
    });
    notifyToast('تم تسجيل التسميع اليومي بنجاح');
    setNotes('');
    setNextHomework('');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="التسميع اليومي (الحفظ والمراجعة)"
        subtitle="بيانات السور الـ114 والآيات مخزنة محليًا مع التحقق الفوري واقتراح التسميع التالي"
      />

      {students.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="w-6 h-6" />}
          title="لا يوجد طلاب متاحون"
          description="أضف طلابًا أو أسند طلابًا لحلقتك لتسجيل التسميع اليومي."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canEdit && (
            <form
              onSubmit={handleSave}
              className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">الطالب *</label>
                  <select
                    value={selectedStudentId}
                    onChange={(e) => setSelectedStudentId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
                  >
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">التاريخ</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              {lastNewMem && (
                <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span>
                    آخر تسميع: <strong>سورة {getSurahByNumber(lastNewMem.surah_number)?.nameAr}</strong> ({lastNewMem.from_ayah} - {lastNewMem.to_ayah}) · {lastNewMem.type}
                  </span>
                  <span className="text-[#064E3B] dark:text-emerald-400 font-semibold inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    تم اقتراح البداية التالية تلقائيًا
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">
                    السورة ({currentSurah?.ayahCount} آية · {currentSurah?.revelationType})
                  </label>
                  <select
                    value={surahNumber}
                    onChange={(e) => {
                      const num = Number(e.target.value);
                      const s = getSurahByNumber(num);
                      setSurahNumber(num);
                      setFromAyah(1);
                      setToAyah(Math.min(15, s?.ayahCount || 7));
                    }}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
                  >
                    {QURAN_SURAHS.map((s) => (
                      <option key={s.number} value={s.number}>
                        {s.number}. سورة {s.nameAr} ({s.ayahCount} آية)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">من آية</label>
                  <input
                    type="number"
                    min={1}
                    max={currentSurah?.ayahCount || 286}
                    value={fromAyah}
                    onChange={(e) => setFromAyah(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">إلى آية</label>
                  <input
                    type="number"
                    min={1}
                    max={currentSurah?.ayahCount || 286}
                    value={toAyah}
                    onChange={(e) => setToAyah(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              {ayahValidationError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {ayahValidationError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold mb-1.5">نوع التسميع</label>
                  <div className="grid grid-cols-3 gap-2">
                    {RECITATION_TYPES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setRecType(t)}
                        className={`py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                          recType === t
                            ? 'bg-[#064E3B] text-white border-[#064E3B]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">عدد صفحات الحفظ اليومي</label>
                  <input
                    type="number"
                    min={0}
                    max={604}
                    step="0.25"
                    disabled={recType !== 'حفظ جديد' || rating === 'لم يسمّع'}
                    value={pagesCount}
                    onChange={(e) => setPagesCount(Math.max(0, Number(e.target.value)))}
                    data-testid="recitation-pages-count-input"
                    className="w-full font-mono-num rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-sm font-bold text-[#064E3B] dark:text-emerald-300 disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">أخطاء الحفظ</label>
                  <input
                    type="number"
                    min={0}
                    value={memErrors}
                    onChange={(e) => setMemErrors(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">أخطاء التجويد</label>
                  <input
                    type="number"
                    min={0}
                    value={tajweedErrors}
                    onChange={(e) => setTajweedErrors(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">مرات التلقين</label>
                  <input
                    type="number"
                    min={0}
                    value={promptsCount}
                    onChange={(e) => setPromptsCount(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">درجة الحفظ</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={memScore}
                    onChange={(e) => setMemScore(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">درجة التجويد</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={tajweedScore}
                    onChange={(e) => setTajweedScore(Number(e.target.value))}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">التقييم العام</label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {RATINGS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRating(r)}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold border ${
                        rating === r
                          ? 'bg-[#C5A059] text-white border-[#C5A059]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">ملاحظات المحفظ التربوية</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">واجب التسميع القادم</label>
                  <input
                    value={nextHomework}
                    onChange={(e) => setNextHomework(e.target.value)}
                    placeholder="مثال: سورة النازعات 27 - 46"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={!!ayahValidationError}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#064E3B] py-3 text-sm font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>اعتماد وحفظ التسميع</span>
              </button>
            </form>
          )}

          {/* Student Recitation History */}
          <div
            className={`${
              canEdit ? 'lg:col-span-5' : 'lg:col-span-12'
            } rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5`}
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  سجل التسميع {selectedStudent ? `— ${selectedStudent.full_name}` : ''}
                </h3>
                <p className="text-xs text-slate-500">{studentRecitations.length} سجل تسميع</p>
              </div>
              {!canEdit && students.length > 1 && (
                <select
                  value={selectedStudentId}
                  onChange={(e) => setSelectedStudentId(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name}
                    </option>
                  ))}
                </select>
              )}
            </div>

              <div className="mb-4 grid grid-cols-2 gap-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 p-3 text-xs">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">صفحات الحفظ اليوم ({date})</p>
                  <p className="font-mono-num text-sm font-bold text-[#064E3B] dark:text-emerald-400 mt-0.5">
                    {formatPagesCount(studentPageTotals.todayPages)} صفحة
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">إجمالي الصفحات المحفوظة للطالب</p>
                  <p className="font-mono-num text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {formatPagesCount(studentPageTotals.totalPages)} صفحة
                  </p>
                </div>
              </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
              {studentRecitations.map((r) => {
                const memPages = getRecitationMemorizedPages(r);
                return (
                <div key={r.id} className="py-3 first:pt-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      سورة {getSurahByNumber(r.surah_number)?.nameAr} ({r.from_ayah} - {r.to_ayah})
                    </span>
                    <div className="flex items-center gap-2">
                      {memPages > 0 && (
                        <span className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 font-mono-num text-[11px] font-bold text-[#064E3B] dark:text-emerald-400">
                          +{formatPagesCount(memPages)} صفحة
                        </span>
                      )}
                      <span className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400">{r.rating}</span>
                      {canEdit && (
                        <button
                          type="button"
                          data-testid={`delete-recitation-${r.id}`}
                          onClick={() => setConfirmDeleteRec(r)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          title="حذف سجل التسميع"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {r.date} · {r.type} · الحفظ {r.mem_score}% · التجويد {r.tajweed_score}%
                  </p>
                  {r.notes && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{r.notes}</p>}
                  {r.next_homework && (
                    <p className="text-[11px] text-[#C5A059] mt-1">الواجب القادم: {r.next_homework}</p>
                  )}
                </div>
                );
              })}
              {studentRecitations.length === 0 && (
                <p className="text-xs text-slate-500 text-center py-8">لا توجد سجلات تسميع لهذا الطالب بعد</p>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={!!confirmDeleteRec}
        onClose={() => setConfirmDeleteRec(null)}
        onConfirm={async () => {
          if (!confirmDeleteRec) return;
          setDeletingRec(true);
          try {
            await mutateRecord('recitations', 'delete', confirmDeleteRec);
            notifyToast('تم حذف سجل التسميع بنجاح', 'info');
            setConfirmDeleteRec(null);
          } finally {
            setDeletingRec(false);
          }
        }}
        title="تأكيد حذف سجل التسميع"
        itemName={
          confirmDeleteRec
            ? `سورة ${getSurahByNumber(confirmDeleteRec.surah_number)?.nameAr || ''} (${confirmDeleteRec.from_ayah}-${confirmDeleteRec.to_ayah})`
            : undefined
        }
        description="سيتم حذف سجل التسميع وإعادة احتساب رصيد الصفحات المحفوظة للطالب تلقائيًا."
        busy={deletingRec}
        confirmTestId="confirm-delete-recitation-btn"
      />
    </div>
  );
};

export const QuranProgressAndPlansModule: React.FC = () => {
  const { user, bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canEditPlans = hasPermission('manage_plans');

  const students = useMemo(() => {
    if (!bundle) return [];
    return bundle.students.filter((s) => selectedCenterFilter === 'all' || s.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);

  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [planOpen, setPlanOpen] = useState(false);
  const [confirmDeletePlan, setConfirmDeletePlan] = useState<MemorizationPlan | null>(null);
  const [deletingPlan, setDeletingPlan] = useState(false);
  const [planForm, setPlanForm] = useState({
    name: '',
    target_type: 'student' as 'student' | 'circle',
    target_id: '',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    target_amount: 'جزء عم',
    daily_mem: 'نصف وجه',
    daily_review: 'وجهان',
    weekly_goal: '3 صفحات حفظ',
    monthly_goal: 'جزء كامل',
    progress_percent: 25,
    status: 'نشطة' as 'نشطة' | 'متأخرة' | 'مكتملة',
  });

  useEffect(() => {
    if (!selectedStudentId && students.length > 0) {
      setSelectedStudentId(students[0].id);
    }
  }, [students, selectedStudentId]);

  const progress = useMemo(() => {
    if (!bundle || !selectedStudentId) return computeStudentQuranProgress([]);
    const recs = bundle.recitations.filter((r) => r.student_id === selectedStudentId);
    return computeStudentQuranProgress(recs);
  }, [bundle, selectedStudentId]);

  if (!bundle) return null;

  const currentStudent = students.find((s) => s.id === selectedStudentId);
  const lastStudentRec = bundle.recitations
    .filter((r) => r.student_id === selectedStudentId && r.type === 'حفظ جديد')
    .sort((a, b) => b.date.localeCompare(a.date))[0];

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const centerId =
      currentStudent?.center_id ||
      user?.center_id ||
      (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || '');
    await mutateRecord('memorization_plans', 'upsert', {
      id: `pln-${crypto.randomUUID().slice(0, 8)}`,
      center_id: centerId,
      ...planForm,
      target_id: planForm.target_id || selectedStudentId,
      recitation_days: ['السبت', 'الاثنين', 'الأربعاء'],
    });
    notifyToast('تمت إضافة خطة الحفظ بنجاح');
    setPlanOpen(false);
  };

  const plans = bundle.memorization_plans.filter(
    (p) => selectedCenterFilter === 'all' || p.center_id === selectedCenterFilter
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="الإنجاز القرآني التفاعلي وخطط الحفظ"
        subtitle="خريطة الأجزاء الثلاثين دون احتساب الآيات المكررة أو المراجعة حفظًا جديدًا"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {students.length > 0 && (
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
              >
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name}
                  </option>
                ))}
              </select>
            )}
            {canEditPlans && (
              <button
                type="button"
                onClick={() => {
                  setPlanForm((f) => ({ ...f, target_id: selectedStudentId }));
                  setPlanOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
              >
                <Plus className="w-4 h-4" />
                <span>خطة حفظ جديدة</span>
              </button>
            )}
          </div>
        }
      />

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          ['صفحات الحفظ اليوم', `${formatPagesCount(progress.todayPagesMemorized)} صفحة`],
          ['صفحات الأسبوع', `${formatPagesCount(progress.weeklyPagesMemorized)} صفحة`],
          ['إجمالي الصفحات المحفوظة', `${formatPagesCount(progress.totalPagesMemorized)} صفحة`],
          ['نسبة الإنجاز الكلية', `${progress.completionPercent}%`],
          ['الآيات المحفوظة', `${progress.uniqueAyahsMemorized} / ${TOTAL_QURAN_AYAHS}`],
          ['السور المكتملة', `${progress.completedSurahs.length} / 114`],
          ['الأجزاء المكتملة', `${progress.completedJuzs.length} / 30`],
          ['الحفظ الأسبوعي', `${progress.weeklyNewAyahs} آية`],
          ['الحفظ الشهري', `${progress.monthlyNewAyahs} آية`],
          ['مستوى المراجعة', progress.reviewLevel],
        ].map(([label, val]) => (
          <div
            key={label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
          >
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
            <p className="mt-1.5 text-sm sm:text-base font-bold text-slate-900 dark:text-white tabular-nums">{val}</p>
          </div>
        ))}
      </div>

      {/* Interactive 30-Juz Grid */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">خريطة أجزاء القرآن الكريم (30 جزءًا)</h3>
            {lastStudentRec && (
              <p className="text-xs text-slate-500 mt-0.5">
                آخر إنجاز: سورة {getSurahByNumber(lastStudentRec.surah_number)?.nameAr} ({lastStudentRec.from_ayah} - {lastStudentRec.to_ayah}) بتاريخ {lastStudentRec.date}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#064E3B]" /> محفوظ ومتقن
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#C5A059]" /> يحتاج مراجعة
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#10B981]/30 border border-[#10B981]" /> قيد الحفظ
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-slate-200 dark:bg-slate-700" /> لم يبدأ
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-10 gap-2.5">
          {progress.juzStatuses.map((j) => {
            const boxStyle =
              j.status === 'محفوظ ومتقن'
                ? 'bg-[#064E3B] text-white border-[#064E3B]'
                : j.status === 'محفوظ ويحتاج مراجعة'
                ? 'bg-[#C5A059] text-white border-[#C5A059]'
                : j.status === 'قيد الحفظ'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#064E3B] dark:text-emerald-300 border-[#10B981]/50'
                : 'bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-800';
            return (
              <div
                key={j.juz}
                className={`rounded-xl border p-3 text-center transition-transform hover:scale-[1.02] ${boxStyle}`}
              >
                <p className="text-xs font-bold tabular-nums">الجزء {j.juz}</p>
                <p className="text-[10px] opacity-90 mt-1">{j.status}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Memorization Plans */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center gap-2 mb-4">
          <Target className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">خطط الحفظ والأهداف الفردية والجماعية</h3>
        </div>
        {plans.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">لا توجد خطط حفظ مضافة بعد</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {plans.map((p) => {
              const targetLabel =
                p.target_type === 'student'
                  ? bundle.students.find((s) => s.id === p.target_id)?.full_name
                  : bundle.circles.find((c) => c.id === p.target_id)?.name;
              const isBehind = p.status === 'متأخرة' || (p.end_date < new Date().toISOString().slice(0, 10) && p.progress_percent < 100);
              return (
                <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">{p.name}</h4>
                      <p className="text-xs text-slate-500">
                        {p.target_type === 'student' ? 'طالب' : 'حلقة'}: {targetLabel || '—'} · {p.start_date} إلى {p.end_date}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={`text-xs font-bold ${isBehind ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {isBehind ? 'تنبيه تأخر' : p.status}
                      </span>
                      {canEditPlans && (
                        <button
                          type="button"
                          data-testid={`delete-plan-${p.id}`}
                          onClick={() => setConfirmDeletePlan(p)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          title="حذف الخطة"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    الحفظ اليومي: {p.daily_mem} · المراجعة: {p.daily_review} · الشهري: {p.monthly_goal}
                  </p>
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span>نسبة الإنجاز الفعلي</span>
                      <span className="font-mono-num font-bold">{p.progress_percent}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isBehind ? 'bg-amber-500' : 'bg-[#064E3B] dark:bg-emerald-500'}`}
                        style={{ width: `${p.progress_percent}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal open={planOpen} onClose={() => setPlanOpen(false)} title="إنشاء خطة حفظ وهدف">
        <form onSubmit={handleSavePlan} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">اسم الخطة *</label>
              <input
                required
                value={planForm.name}
                onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">نوع الهدف</label>
              <select
                value={planForm.target_type}
                onChange={(e) =>
                  setPlanForm({ ...planForm, target_type: e.target.value as 'student' | 'circle', target_id: '' })
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="student">طالب محدد</option>
                <option value="circle">حلقة كاملة</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المستهدف</label>
              <select
                value={planForm.target_id}
                onChange={(e) => setPlanForm({ ...planForm, target_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              >
                {(planForm.target_type === 'student' ? students : bundle.circles).map((item) => (
                  <option key={item.id} value={item.id}>
                    {'full_name' in item ? item.full_name : item.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تاريخ البداية</label>
              <input
                type="date"
                value={planForm.start_date}
                onChange={(e) => setPlanForm({ ...planForm, start_date: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">تاريخ النهاية</label>
              <input
                type="date"
                value={planForm.end_date}
                onChange={(e) => setPlanForm({ ...planForm, end_date: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الحفظ اليومي</label>
              <input
                value={planForm.daily_mem}
                onChange={(e) => setPlanForm({ ...planForm, daily_mem: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">المراجعة اليومية</label>
              <input
                value={planForm.daily_review}
                onChange={(e) => setPlanForm({ ...planForm, daily_review: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <button type="submit" className="w-full rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white">
            حفظ الخطة
          </button>
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={!!confirmDeletePlan}
        onClose={() => setConfirmDeletePlan(null)}
        onConfirm={async () => {
          if (!confirmDeletePlan) return;
          setDeletingPlan(true);
          try {
            await mutateRecord('memorization_plans', 'delete', confirmDeletePlan);
            notifyToast(`تم حذف خطة الحفظ «${confirmDeletePlan.name}»`, 'info');
            setConfirmDeletePlan(null);
          } finally {
            setDeletingPlan(false);
          }
        }}
        title="تأكيد حذف خطة الحفظ"
        itemName={confirmDeletePlan?.name}
        description="سيتم حذف خطة الحفظ من سجل المركز والمزامنة."
        busy={deletingPlan}
        confirmTestId="confirm-delete-plan-btn"
      />
    </div>
  );
};
