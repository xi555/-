import {
  aggregateMemorizedPages,
  computeStudentQuranProgress,
  formatPagesCount,
  getRecitationMemorizedPages,
  getSurahByNumber,
} from '../data/quranSurahs.ts';
import type { CachedOfflineReport, WeeklyReportsPackMeta } from '../db/offlineDb.ts';
import type { SystemStateBundle } from '../types/itqan.ts';
import { maskNationalId, maskPhone } from './arabic.ts';

function isoDateDaysAgo(baseDate: Date, daysAgo: number): string {
  const d = new Date(baseDate.getTime());
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export interface BuildWeeklyPackOptions {
  centerId?: string;
  maskSensitive?: boolean;
  referenceDate?: Date;
}

export function buildOfflineWeeklyReportsPack(
  bundle: SystemStateBundle,
  options: BuildWeeklyPackOptions = {}
): { reports: CachedOfflineReport[]; meta: WeeklyReportsPackMeta } {
  const refDate = options.referenceDate || new Date();
  const centerFilter = options.centerId || 'all';
  const maskSensitive = options.maskSensitive ?? true;
  const nowIso = new Date().toISOString();

  const toDate = isoDateDaysAgo(refDate, 0);
  const fromDate = isoDateDaysAgo(refDate, 6);

  const matchCenter = (cid?: string | null) => centerFilter === 'all' || cid === centerFilter;
  const nidVal = (v: string) => (maskSensitive ? maskNationalId(v) : v || '—');
  const phoneVal = (v: string) => (maskSensitive ? maskPhone(v) : v || '—');

  const centerMap = new Map(bundle.centers.map((c) => [c.id, c]));
  const circleMap = new Map(bundle.circles.map((c) => [c.id, c]));
  const teacherMap = new Map(bundle.teachers.map((t) => [t.id, t]));
  const studentMap = new Map(bundle.students.map((s) => [s.id, s]));

  const reports: CachedOfflineReport[] = [];

  // 1. Daily attendance & recitation reports for each of the past 7 days
  for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
    const day = isoDateDaysAgo(refDate, dayOffset);

    const dayAttendanceRows = bundle.attendance_records
      .filter((a) => matchCenter(a.center_id) && a.date.slice(0, 10) === day)
      .map((a) => ({
        'التاريخ': a.date,
        'الطالب': studentMap.get(a.student_id)?.full_name || '—',
        'المركز': centerMap.get(a.center_id)?.name || '—',
        'الحلقة': circleMap.get(a.circle_id)?.name || '—',
        'الحالة': a.status,
        'السبب / الملاحظة': a.reason || '—',
      }));

    reports.push({
      id: `weekly-daily-attendance-${centerFilter}-${day}`,
      report_type: 'attendance',
      title: `تقرير الحضور اليومي (${day})`,
      date: day,
      date_from: day,
      date_to: day,
      columns: ['التاريخ', 'الطالب', 'المركز', 'الحلقة', 'الحالة', 'السبب / الملاحظة'],
      rows: dayAttendanceRows,
      source_mode: 'weekly_pack',
      cached_at: nowIso,
    });

    const dayRecitationRows = bundle.recitations
      .filter((r) => matchCenter(r.center_id) && r.date.slice(0, 10) === day)
      .map((r) => {
        const surah = getSurahByNumber(r.surah_number);
        return {
          'التاريخ': r.date,
          'الطالب': studentMap.get(r.student_id)?.full_name || '—',
          'الحلقة': circleMap.get(r.circle_id)?.name || '—',
          'النوع': r.type,
          'السورة': surah?.nameAr || String(r.surah_number),
          'الآيات': `${r.from_ayah} - ${r.to_ayah}`,
          'صفحات الحفظ': formatPagesCount(getRecitationMemorizedPages(r)),
          'درجة الحفظ': r.mem_score,
          'درجة التجويد': r.tajweed_score,
          'التقدير': r.rating,
        };
      });

    reports.push({
      id: `weekly-daily-recitations-${centerFilter}-${day}`,
      report_type: 'recitations',
      title: `تقرير التسميع اليومي (${day})`,
      date: day,
      date_from: day,
      date_to: day,
      columns: ['التاريخ', 'الطالب', 'الحلقة', 'النوع', 'السورة', 'الآيات', 'صفحات الحفظ', 'درجة الحفظ', 'درجة التجويد', 'التقدير'],
      rows: dayRecitationRows,
      source_mode: 'weekly_pack',
      cached_at: nowIso,
    });
  }

  // 2. Consolidated Past-Week Attendance Report
  const weekAttendanceRows = bundle.attendance_records
    .filter((a) => {
      const d = a.date.slice(0, 10);
      return matchCenter(a.center_id) && d >= fromDate && d <= toDate;
    })
    .map((a) => ({
      'التاريخ': a.date,
      'الطالب': studentMap.get(a.student_id)?.full_name || '—',
      'المركز': centerMap.get(a.center_id)?.name || '—',
      'الحلقة': circleMap.get(a.circle_id)?.name || '—',
      'الحالة': a.status,
      'السبب / الملاحظة': a.reason || '—',
    }));

  reports.push({
    id: `weekly-summary-attendance-${centerFilter}`,
    report_type: 'attendance',
    title: `ملخص الحضور والغياب للأسبوع الماضي (${fromDate} ← ${toDate})`,
    date: toDate,
    date_from: fromDate,
    date_to: toDate,
    columns: ['التاريخ', 'الطالب', 'المركز', 'الحلقة', 'الحالة', 'السبب / الملاحظة'],
    rows: weekAttendanceRows,
    source_mode: 'weekly_pack',
    cached_at: nowIso,
  });

  // 3. Consolidated Past-Week Recitations Report
  const weekRecitationRows = bundle.recitations
    .filter((r) => {
      const d = r.date.slice(0, 10);
      return matchCenter(r.center_id) && d >= fromDate && d <= toDate;
    })
    .map((r) => {
      const surah = getSurahByNumber(r.surah_number);
      return {
        'التاريخ': r.date,
        'الطالب': studentMap.get(r.student_id)?.full_name || '—',
        'الحلقة': circleMap.get(r.circle_id)?.name || '—',
        'النوع': r.type,
        'السورة': surah?.nameAr || String(r.surah_number),
        'الآيات': `${r.from_ayah} - ${r.to_ayah}`,
        'صفحات الحفظ': formatPagesCount(getRecitationMemorizedPages(r)),
        'درجة الحفظ': r.mem_score,
        'درجة التجويد': r.tajweed_score,
        'التقدير': r.rating,
      };
    });

  reports.push({
    id: `weekly-summary-recitations-${centerFilter}`,
    report_type: 'recitations',
    title: `ملخص التسميع اليومي للأسبوع الماضي (${fromDate} ← ${toDate})`,
    date: toDate,
    date_from: fromDate,
    date_to: toDate,
    columns: ['التاريخ', 'الطالب', 'الحلقة', 'النوع', 'السورة', 'الآيات', 'صفحات الحفظ', 'درجة الحفظ', 'درجة التجويد', 'التقدير'],
    rows: weekRecitationRows,
    source_mode: 'weekly_pack',
    cached_at: nowIso,
  });

  // 4. Weekly Centers Summary Report
  const weeklyCenterRows = bundle.centers
    .filter((c) => matchCenter(c.id))
    .map((c) => {
      const rec = bundle.recitations.filter(
        (r) => r.center_id === c.id && r.date.slice(0, 10) >= fromDate && r.date.slice(0, 10) <= toDate
      );
      const centerPages = aggregateMemorizedPages(rec);
      const att = bundle.attendance_records.filter(
        (a) => a.center_id === c.id && a.date.slice(0, 10) >= fromDate && a.date.slice(0, 10) <= toDate
      );
      return {
        'المركز': c.name,
        'إجمالي الطلاب': bundle.students.filter((s) => s.center_id === c.id).length,
        'جلسات التسميع الأسبوعية': rec.length,
        'صفحات الحفظ الأسبوعية': formatPagesCount(centerPages.totalPages),
        'آيات الحفظ الجديد': rec
          .filter((r) => r.type === 'حفظ جديد')
          .reduce((s, r) => s + Math.max(0, r.to_ayah - r.from_ayah + 1), 0),
        'آيات المراجعة': rec
          .filter((r) => r.type !== 'حفظ جديد')
          .reduce((s, r) => s + Math.max(0, r.to_ayah - r.from_ayah + 1), 0),
        'سجلات الحضور': att.filter((a) => a.status === 'حاضر' || a.status === 'متأخر').length,
        'سجلات الغياب': att.filter((a) => a.status === 'غائب' || a.status === 'غائب بعذر').length,
      };
    });

  reports.push({
    id: `weekly-summary-centers-${centerFilter}`,
    report_type: 'monthly_annual',
    title: `التقرير الإجمالي للمراكز — الأسبوع الماضي (${fromDate} ← ${toDate})`,
    date: toDate,
    date_from: fromDate,
    date_to: toDate,
    columns: ['المركز', 'إجمالي الطلاب', 'جلسات التسميع الأسبوعية', 'صفحات الحفظ الأسبوعية', 'آيات الحفظ الجديد', 'آيات المراجعة', 'سجلات الحضور', 'سجلات الغياب'],
    rows: weeklyCenterRows,
    source_mode: 'weekly_pack',
    cached_at: nowIso,
  });

  // 5. Offline Student Progress & Masked Directory Snapshot
  const progressRows = bundle.students
    .filter((s) => matchCenter(s.center_id))
    .map((s) => {
      const p = computeStudentQuranProgress(bundle.recitations.filter((r) => r.student_id === s.id));
      return {
        'اسم الطالب': s.full_name,
        'رقم الهوية': nidVal(s.national_id),
        'المركز': centerMap.get(s.center_id)?.name || '—',
        'الحلقة': s.circle_id ? circleMap.get(s.circle_id)?.name || '—' : 'غير مسكن',
        'المحفظ': s.teacher_id ? teacherMap.get(s.teacher_id)?.full_name || '—' : '—',
        'جوال ولي الأمر': phoneVal(s.guardian_phone || s.phone),
        'الآيات المحفوظة': p.uniqueAyahsMemorized,
        'صفحات الحفظ اليوم': formatPagesCount(p.todayPagesMemorized),
        'إجمالي صفحات الحفظ': formatPagesCount(p.totalPagesMemorized),
        'نسبة الإنجاز %': p.completionPercent,
        'مستوى المراجعة': p.reviewLevel,
      };
    });

  reports.push({
    id: `weekly-snapshot-students-progress-${centerFilter}`,
    report_type: 'quran_progress',
    title: `سجل الطلاب والإنجاز القرآني المحفوظ محليًا (${toDate})`,
    date: toDate,
    date_from: fromDate,
    date_to: toDate,
    columns: ['اسم الطالب', 'رقم الهوية', 'المركز', 'الحلقة', 'المحفظ', 'جوال ولي الأمر', 'الآيات المحفوظة', 'صفحات الحفظ اليوم', 'إجمالي صفحات الحفظ', 'نسبة الإنجاز %', 'مستوى المراجعة'],
    rows: progressRows,
    source_mode: 'weekly_pack',
    cached_at: nowIso,
  });

  const totalRows = reports.reduce((sum, r) => sum + r.rows.length, 0);
  const meta: WeeklyReportsPackMeta = {
    downloadedAt: nowIso,
    fromDate,
    toDate,
    reportCount: reports.length,
    totalRows,
  };

  return { reports, meta };
}
