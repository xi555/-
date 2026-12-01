import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckCircle2,
  CloudOff,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  HardDriveDownload,
  Printer,
  Trash2,
  Upload,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useItqan } from '../../context/ItqanContext.tsx';
import {
  aggregateMemorizedPages,
  computeStudentQuranProgress,
  formatPagesCount,
  getRecitationMemorizedPages,
  getSurahByNumber,
} from '../../data/quranSurahs.ts';
import {
  clearOfflineReportsCache,
  getOfflineReportsCache,
  getWeeklyPackMeta,
  saveOfflineReportsCache,
  saveWeeklyPackMeta,
  type CachedOfflineReport,
  type WeeklyReportsPackMeta,
} from '../../db/offlineDb.ts';
import type { Student, Teacher } from '../../types/itqan.ts';
import {
  arabicIncludes,
  formatGregorianDate,
  formatHijriDate,
  maskNationalId,
  maskPhone,
} from '../../utils/arabic.ts';
import {
  exportArabicTableToPdf,
  exportToCsv,
  exportToExcel,
} from '../../utils/exportTools.ts';
import { buildOfflineWeeklyReportsPack } from '../../utils/offlineReportsPack.ts';
import { EmptyState, PageHeader } from '../ui/CommonUI.tsx';

type ReportTypeId =
  | 'general_centers'
  | 'individual_center'
  | 'students'
  | 'teachers'
  | 'admins'
  | 'circles'
  | 'attendance'
  | 'dropouts'
  | 'recitations'
  | 'mem_review'
  | 'quran_progress'
  | 'exams_results'
  | 'certificates'
  | 'courses'
  | 'activities'
  | 'admin_affairs'
  | 'supervisory_visits'
  | 'monthly_annual';

const REPORT_TYPES: Array<{ id: ReportTypeId; label: string; group: string }> = [
  { id: 'general_centers', label: '1. التقرير العام للمراكز', group: 'المراكز والإدارة' },
  { id: 'individual_center', label: '2. تقرير المركز الفردي', group: 'المراكز والإدارة' },
  { id: 'students', label: '3. كشوف الطلاب', group: 'الأشخاص والحلقات' },
  { id: 'teachers', label: '4. كشوف المحفظين', group: 'الأشخاص والحلقات' },
  { id: 'admins', label: '5. كشوف الإداريين', group: 'الأشخاص والحلقات' },
  { id: 'circles', label: '6. كشوف الحلقات', group: 'الأشخاص والحلقات' },
  { id: 'attendance', label: '7. الحضور والغياب', group: 'المتابعة اليومية' },
  { id: 'dropouts', label: '8. الطلاب المنقطعون', group: 'المتابعة اليومية' },
  { id: 'recitations', label: '9. التسميع اليومي', group: 'المتابعة اليومية' },
  { id: 'mem_review', label: '10. الحفظ والمراجعة', group: 'القرآن الكريم' },
  { id: 'quran_progress', label: '11. الإنجاز القرآني التراكمي', group: 'القرآن الكريم' },
  { id: 'exams_results', label: '12. الاختبارات والنتائج', group: 'التقييم والشهادات' },
  { id: 'certificates', label: '13. الشهادات الصادرة', group: 'التقييم والشهادات' },
  { id: 'courses', label: '14. الدورات التدريبية', group: 'البرامج والإشراف' },
  { id: 'activities', label: '15. الأنشطة والفعاليات', group: 'البرامج والإشراف' },
  { id: 'admin_affairs', label: '16. الشؤون الإدارية', group: 'البرامج والإشراف' },
  { id: 'supervisory_visits', label: '17. الزيارات الإشرافية', group: 'البرامج والإشراف' },
  { id: 'monthly_annual', label: '18. التقرير الشهري / السنوي الشامل', group: 'التقييم والشهادات' },
];

interface ReportDataset {
  title: string;
  allColumns: string[];
  rows: Array<Record<string, string | number>>;
}

export const ReportsModule: React.FC = () => {
  const { user, bundle, isOnline, selectedCenterFilter, hasPermission, logAuditClient, notifyToast } = useItqan();
  const canExport = hasPermission('export_reports');

  const [reportType, setReportType] = useState<ReportTypeId>('students');
  const [centerId, setCenterId] = useState<string>(
    user?.role === 'super_admin' ? (selectedCenterFilter !== 'all' ? selectedCenterFilter : 'all') : user?.center_id || 'all'
  );
  const [circleId, setCircleId] = useState<string>('all');
  const [teacherId, setTeacherId] = useState<string>('all');
  const [studentId, setStudentId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [maskSensitive, setMaskSensitive] = useState<boolean>(true);
  const [customHeader, setCustomHeader] = useState<string>('');
  const [signaturesText, setSignaturesText] = useState<string>('المشرف التربوي | مدير المركز | الاعتماد العام');
  const [selectedColsByType, setSelectedColsByType] = useState<Record<string, string[]>>({});
  const [exportingPdf, setExportingPdf] = useState(false);

  // Offline Browsing Mode & IndexedDB Daily/Weekly Cache
  const [offlineBrowseMode, setOfflineBrowseMode] = useState<boolean>(false);
  const [cachedReports, setCachedReports] = useState<CachedOfflineReport[]>([]);
  const [weeklyMeta, setWeeklyMeta] = useState<WeeklyReportsPackMeta | null>(null);
  const [selectedCachedId, setSelectedCachedId] = useState<string>('');
  const [downloadingPack, setDownloadingPack] = useState<boolean>(false);

  const centerMap = useMemo(() => new Map((bundle?.centers || []).map((c) => [c.id, c])), [bundle?.centers]);
  const circleMap = useMemo(() => new Map((bundle?.circles || []).map((c) => [c.id, c])), [bundle?.circles]);
  const teacherMap = useMemo(() => new Map((bundle?.teachers || []).map((t) => [t.id, t])), [bundle?.teachers]);
  const studentMap = useMemo(() => new Map((bundle?.students || []).map((s) => [s.id, s])), [bundle?.students]);
  const examMap = useMemo(() => new Map((bundle?.exams || []).map((e) => [e.id, e])), [bundle?.exams]);

  const activeSetting = useMemo(() => {
    if (!bundle) return undefined;
    const cid = centerId !== 'all' ? centerId : user?.center_id || bundle.centers[0]?.id;
    return bundle.settings.find((s) => s.center_id === cid);
  }, [bundle, centerId, user?.center_id]);

  const effectiveHeader = customHeader.trim() || activeSetting?.report_header || 'إتقان | ITQAN — منظومة إدارة مراكز تحفيظ القرآن الكريم';

  const dataset: ReportDataset = useMemo(() => {
    if (!bundle) return { title: '', allColumns: [], rows: [] };

    const matchCenter = (cid?: string | null) => centerId === 'all' || cid === centerId;
    const matchDate = (d?: string) => {
      if (!d) return true;
      const day = d.slice(0, 10);
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;
      return true;
    };
    const nidVal = (v: string) => (maskSensitive ? maskNationalId(v) : v || '—');
    const phoneVal = (v: string) => (maskSensitive ? maskPhone(v) : v || '—');

    switch (reportType) {
      case 'general_centers': {
        const rows = bundle.centers.filter((c) => matchCenter(c.id)).map((c) => {
          const stCount = bundle.students.filter((s) => s.center_id === c.id).length;
          const trCount = bundle.teachers.filter((t) => t.center_id === c.id).length;
          const cirCount = bundle.circles.filter((ci) => ci.center_id === c.id).length;
          const recRows = bundle.recitations.filter((r) => r.center_id === c.id && matchDate(r.date));
          const allPages = aggregateMemorizedPages(bundle.recitations.filter((r) => r.center_id === c.id));
          const rangePages = aggregateMemorizedPages(recRows);
          return {
            'رمز المركز': c.code,
            'اسم المركز': c.name,
            'المحافظة': c.governorate,
            'المدير': c.director_name,
            'الجوال': phoneVal(c.phone),
            'الحلقات': cirCount,
            'المحفظون': trCount,
            'الطلاب': stCount,
            'سجلات التسميع': recRows.length,
            'صفحات الحفظ اليوم': formatPagesCount(allPages.todayPages),
            'إجمالي صفحات الحفظ': formatPagesCount(fromDate || toDate ? rangePages.totalPages : allPages.totalPages),
            'الحالة': c.status,
          };
        });
        return {
          title: 'التقرير العام للمراكز',
          allColumns: ['رمز المركز', 'اسم المركز', 'المحافظة', 'المدير', 'الجوال', 'الحلقات', 'المحفظون', 'الطلاب', 'سجلات التسميع', 'صفحات الحفظ اليوم', 'إجمالي صفحات الحفظ', 'الحالة'],
          rows,
        };
      }

      case 'individual_center': {
        const targetCenters = bundle.centers.filter((c) => matchCenter(c.id));
        const rows = targetCenters.map((c) => {
          const students = bundle.students.filter((s) => s.center_id === c.id);
          const regular = students.filter((s) => s.status === 'منتظم' || s.status === 'جديد').length;
          const dropouts = students.filter((s) => s.status === 'منقطع').length;
          const att = bundle.attendance_records.filter((a) => a.center_id === c.id && matchDate(a.date));
          const attRate = att.length ? Math.round((att.filter((a) => a.status === 'حاضر' || a.status === 'متأخر').length / att.length) * 100) : 0;
          const certs = bundle.certificates.filter((ct) => ct.center_id === c.id && matchDate(ct.issue_date)).length;
          const pagesStats = aggregateMemorizedPages(bundle.recitations.filter((r) => r.center_id === c.id));
          return {
            'المركز': c.name,
            'الجهة المشرفة': c.supervising_body,
            'العنوان': c.address,
            'الطلاب المنتظمون': regular,
            'الطلاب المنقطعون': dropouts,
            'صفحات الحفظ اليوم': formatPagesCount(pagesStats.todayPages),
            'إجمالي صفحات الحفظ': formatPagesCount(pagesStats.totalPages),
            'نسبة الحضور %': attRate,
            'الاختبارات': bundle.exams.filter((e) => e.center_id === c.id).length,
            'الشهادات الصادرة': certs,
            'الحالة': c.status,
          };
        });
        return {
          title: 'تقرير المركز التفصيلي',
          allColumns: ['المركز', 'الجهة المشرفة', 'العنوان', 'الطلاب المنتظمون', 'الطلاب المنقطعون', 'صفحات الحفظ اليوم', 'إجمالي صفحات الحفظ', 'نسبة الحضور %', 'الاختبارات', 'الشهادات الصادرة', 'الحالة'],
          rows,
        };
      }

      case 'students': {
        const rows = bundle.students
          .filter((s) => matchCenter(s.center_id))
          .filter((s) => circleId === 'all' || s.circle_id === circleId)
          .filter((s) => teacherId === 'all' || s.teacher_id === teacherId)
          .filter((s) => studentId === 'all' || s.id === studentId)
          .filter((s) => statusFilter === 'all' || s.status === statusFilter)
          .map((s) => ({
            'اسم الطالب': s.full_name,
            'رقم الهوية': nidVal(s.national_id),
            'المركز': centerMap.get(s.center_id)?.name || '—',
            'الحلقة': s.circle_id ? circleMap.get(s.circle_id)?.name || '—' : 'غير مسكن',
            'المحفظ': s.teacher_id ? teacherMap.get(s.teacher_id)?.full_name || '—' : '—',
            'ولي الأمر': s.guardian_name || '—',
            'جوال ولي الأمر': phoneVal(s.guardian_phone || s.phone),
            'تاريخ التسجيل': s.enrolled_at,
            'الحالة': s.status,
          }));
        return {
          title: 'كشوف الطلاب',
          allColumns: ['اسم الطالب', 'رقم الهوية', 'المركز', 'الحلقة', 'المحفظ', 'ولي الأمر', 'جوال ولي الأمر', 'تاريخ التسجيل', 'الحالة'],
          rows,
        };
      }

      case 'teachers': {
        const rows = bundle.teachers
          .filter((t) => matchCenter(t.center_id))
          .filter((t) => teacherId === 'all' || t.id === teacherId)
          .filter((t) => statusFilter === 'all' || t.employment_status === statusFilter)
          .map((t) => ({
            'اسم المحفظ': t.full_name,
            'رقم الهوية': nidVal(t.national_id),
            'المركز': centerMap.get(t.center_id)?.name || '—',
            'الجوال': phoneVal(t.phone),
            'المؤهل العلمي': t.academic_qualification || '—',
            'الإجازات': t.ijazat || '—',
            'مقدار الحفظ': t.memorization_amount || '—',
            'سنوات الخبرة': t.experience_years,
            'الحالة': t.employment_status,
          }));
        return {
          title: 'كشوف المحفظين',
          allColumns: ['اسم المحفظ', 'رقم الهوية', 'المركز', 'الجوال', 'المؤهل العلمي', 'الإجازات', 'مقدار الحفظ', 'سنوات الخبرة', 'الحالة'],
          rows,
        };
      }

      case 'admins': {
        const rows = bundle.users
          .filter((u) => u.role === 'admin' || u.role === 'super_admin')
          .filter((u) => matchCenter(u.center_id))
          .filter((u) => statusFilter === 'all' || u.status === statusFilter)
          .map((u) => ({
            'الاسم': u.full_name,
            'رقم الهوية': nidVal(u.national_id),
            'الدور': u.role === 'super_admin' ? 'مسؤول النظام العام' : 'إداري مركز',
            'المركز': u.center_id ? centerMap.get(u.center_id)?.name || '—' : 'جميع المراكز',
            'المسمى الوظيفي': u.job_title || '—',
            'الجوال': phoneVal(u.phone),
            'عدد الصلاحيات': u.permissions.length,
            'الحالة': u.status,
          }));
        return {
          title: 'كشوف الإداريين',
          allColumns: ['الاسم', 'رقم الهوية', 'الدور', 'المركز', 'المسمى الوظيفي', 'الجوال', 'عدد الصلاحيات', 'الحالة'],
          rows,
        };
      }

      case 'circles': {
        const rows = bundle.circles
          .filter((c) => matchCenter(c.center_id))
          .filter((c) => circleId === 'all' || c.id === circleId)
          .filter((c) => teacherId === 'all' || c.teacher_id === teacherId)
          .filter((c) => statusFilter === 'all' || c.status === statusFilter)
          .map((c) => {
            const pagesStats = aggregateMemorizedPages(bundle.recitations.filter((r) => r.circle_id === c.id));
            return {
              'الرمز': c.code,
              'اسم الحلقة': c.name,
              'المركز': centerMap.get(c.center_id)?.name || '—',
              'المحفظ': c.teacher_id ? teacherMap.get(c.teacher_id)?.full_name || '—' : '—',
              'الفئة العمرية': c.age_group,
              'المستوى': c.quran_level,
              'أيام العمل': (c.work_days || []).join('، '),
              'الوقت': `${c.start_time} - ${c.end_time}`,
              'عدد الطلاب': bundle.students.filter((s) => s.circle_id === c.id).length,
              'السعة': c.max_capacity,
              'صفحات الحفظ اليوم': formatPagesCount(pagesStats.todayPages),
              'إجمالي صفحات الحفظ': formatPagesCount(pagesStats.totalPages),
              'الحالة': c.status,
            };
          });
        return {
          title: 'كشوف الحلقات',
          allColumns: ['الرمز', 'اسم الحلقة', 'المركز', 'المحفظ', 'الفئة العمرية', 'المستوى', 'أيام العمل', 'الوقت', 'عدد الطلاب', 'السعة', 'صفحات الحفظ اليوم', 'إجمالي صفحات الحفظ', 'الحالة'],
          rows,
        };
      }

      case 'attendance': {
        const rows = bundle.attendance_records
          .filter((a) => matchCenter(a.center_id))
          .filter((a) => circleId === 'all' || a.circle_id === circleId)
          .filter((a) => studentId === 'all' || a.student_id === studentId)
          .filter((a) => statusFilter === 'all' || a.status === statusFilter)
          .filter((a) => matchDate(a.date))
          .map((a) => ({
            'التاريخ': a.date,
            'الطالب': studentMap.get(a.student_id)?.full_name || '—',
            'المركز': centerMap.get(a.center_id)?.name || '—',
            'الحلقة': circleMap.get(a.circle_id)?.name || '—',
            'الحالة': a.status,
            'السبب / الملاحظة': a.reason || '—',
          }));
        return {
          title: 'تقرير الحضور والغياب',
          allColumns: ['التاريخ', 'الطالب', 'المركز', 'الحلقة', 'الحالة', 'السبب / الملاحظة'],
          rows,
        };
      }

      case 'dropouts': {
        const rows = bundle.students
          .filter((s) => s.status === 'منقطع' || s.status === 'موقوف')
          .filter((s) => matchCenter(s.center_id))
          .filter((s) => circleId === 'all' || s.circle_id === circleId)
          .map((s) => {
            const absCount = bundle.attendance_records.filter(
              (a) => a.student_id === s.id && (a.status === 'غائب' || a.status === 'غائب بعذر')
            ).length;
            return {
              'اسم الطالب': s.full_name,
              'المركز': centerMap.get(s.center_id)?.name || '—',
              'الحلقة': s.circle_id ? circleMap.get(s.circle_id)?.name || '—' : '—',
              'الحالة': s.status,
              'عدد أيام الغياب': absCount,
              'ولي الأمر': s.guardian_name || '—',
              'جوال التواصل': phoneVal(s.guardian_phone || s.phone),
              'ملاحظات': s.notes || '—',
            };
          });
        return {
          title: 'كشف الطلاب المنقطعين والموقوفين',
          allColumns: ['اسم الطالب', 'المركز', 'الحلقة', 'الحالة', 'عدد أيام الغياب', 'ولي الأمر', 'جوال التواصل', 'ملاحظات'],
          rows,
        };
      }

      case 'recitations': {
        const rows = bundle.recitations
          .filter((r) => matchCenter(r.center_id))
          .filter((r) => circleId === 'all' || r.circle_id === circleId)
          .filter((r) => teacherId === 'all' || r.teacher_id === teacherId)
          .filter((r) => studentId === 'all' || r.student_id === studentId)
          .filter((r) => matchDate(r.date))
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
        return {
          title: 'تقرير التسميع اليومي',
          allColumns: ['التاريخ', 'الطالب', 'الحلقة', 'النوع', 'السورة', 'الآيات', 'صفحات الحفظ', 'درجة الحفظ', 'درجة التجويد', 'التقدير'],
          rows,
        };
      }

      case 'mem_review': {
        const rows = bundle.recitations
          .filter((r) => matchCenter(r.center_id))
          .filter((r) => studentId === 'all' || r.student_id === studentId)
          .filter((r) => matchDate(r.date))
          .map((r) => ({
            'الطالب': studentMap.get(r.student_id)?.full_name || '—',
            'التصنيف': r.type === 'حفظ جديد' ? 'حفظ جديد' : 'مراجعة',
            'النوع التفصيلي': r.type,
            'السورة': getSurahByNumber(r.surah_number)?.nameAr || String(r.surah_number),
            'من آية': r.from_ayah,
            'إلى آية': r.to_ayah,
            'عدد الآيات': Math.max(0, r.to_ayah - r.from_ayah + 1),
            'صفحات الحفظ': formatPagesCount(getRecitationMemorizedPages(r)),
            'التاريخ': r.date,
            'التقدير': r.rating,
          }));
        return {
          title: 'تقرير الحفظ والمراجعة',
          allColumns: ['الطالب', 'التصنيف', 'النوع التفصيلي', 'السورة', 'من آية', 'إلى آية', 'عدد الآيات', 'صفحات الحفظ', 'التاريخ', 'التقدير'],
          rows,
        };
      }

      case 'quran_progress': {
        const rows = bundle.students
          .filter((s) => matchCenter(s.center_id))
          .filter((s) => circleId === 'all' || s.circle_id === circleId)
          .filter((s) => studentId === 'all' || s.id === studentId)
          .map((s) => {
            const p = computeStudentQuranProgress(bundle.recitations.filter((r) => r.student_id === s.id));
            return {
              'اسم الطالب': s.full_name,
              'المركز': centerMap.get(s.center_id)?.name || '—',
              'الآيات المحفوظة (دون تكرار)': p.uniqueAyahsMemorized,
              'صفحات الحفظ اليوم': formatPagesCount(p.todayPagesMemorized),
              'إجمالي صفحات الحفظ': formatPagesCount(p.totalPagesMemorized),
              'الأجزاء المكتملة': p.completedJuzs.length,
              'نسبة الإنجاز %': p.completionPercent,
              'مستوى المراجعة': p.reviewLevel,
            };
          });
        return {
          title: 'تقرير الإنجاز القرآني التراكمي',
          allColumns: ['اسم الطالب', 'المركز', 'الآيات المحفوظة (دون تكرار)', 'صفحات الحفظ اليوم', 'إجمالي صفحات الحفظ', 'الأجزاء المكتملة', 'نسبة الإنجاز %', 'مستوى المراجعة'],
          rows,
        };
      }

      case 'exams_results': {
        const rows = bundle.exam_results
          .filter((r) => matchCenter(r.center_id))
          .filter((r) => studentId === 'all' || r.student_id === studentId)
          .map((r) => {
            const ex = examMap.get(r.exam_id);
            return {
              'الاختبار': ex?.name || '—',
              'التاريخ': ex?.date || '—',
              'الطالب': studentMap.get(r.student_id)?.full_name || '—',
              'الحفظ': r.mem_score,
              'التجويد': r.tajweed_score,
              'الأداء': r.performance_score,
              'المجموع': r.total_score,
              'النسبة %': r.percentage,
              'التقدير': r.grade,
              'النتيجة': r.passed ? 'ناجح' : 'راسب',
              'الاعتماد': r.status,
            };
          });
        return {
          title: 'تقرير الاختبارات والنتائج',
          allColumns: ['الاختبار', 'التاريخ', 'الطالب', 'الحفظ', 'التجويد', 'الأداء', 'المجموع', 'النسبة %', 'التقدير', 'النتيجة', 'الاعتماد'],
          rows,
        };
      }

      case 'certificates': {
        const rows = bundle.certificates
          .filter((c) => matchCenter(c.center_id))
          .filter((c) => matchDate(c.issue_date))
          .map((c) => ({
            'الرقم التسلسلي': c.serial_number,
            'نوع الشهادة': c.type,
            'اسم المكرم': c.recipient_name,
            'المركز': c.center_name,
            'العنوان': c.title,
            'الدرجة / التقدير': `${c.score || '—'} ${c.grade ? `(${c.grade})` : ''}`.trim(),
            'تاريخ الإصدار': c.issue_date,
          }));
        return {
          title: 'سجل الشهادات الصادرة',
          allColumns: ['الرقم التسلسلي', 'نوع الشهادة', 'اسم المكرم', 'المركز', 'العنوان', 'الدرجة / التقدير', 'تاريخ الإصدار'],
          rows,
        };
      }

      case 'courses': {
        const rows = bundle.courses
          .filter((c) => matchCenter(c.center_id))
          .map((c) => ({
            'اسم الدورة': c.name,
            'التصنيف': c.category,
            'المدرب': c.trainer_name,
            'المركز': centerMap.get(c.center_id)?.name || '—',
            'الساعات': c.hours,
            'البداية': c.start_date,
            'النهاية': c.end_date,
            'المشاركون': (c.participants || []).length,
            'الحالة': c.status,
          }));
        return {
          title: 'تقرير الدورات التدريبية',
          allColumns: ['اسم الدورة', 'التصنيف', 'المدرب', 'المركز', 'الساعات', 'البداية', 'النهاية', 'المشاركون', 'الحالة'],
          rows,
        };
      }

      case 'activities': {
        const rows = bundle.activities
          .filter((a) => matchCenter(a.center_id))
          .filter((a) => matchDate(a.date))
          .map((a) => ({
            'النشاط': a.name,
            'النوع': a.type,
            'التاريخ': a.date,
            'المركز': centerMap.get(a.center_id)?.name || '—',
            'الفئة المستهدفة': a.target_audience,
            'عدد المشاركين': a.participants_count,
            'المشرف': a.follow_up_owner,
            'المخرجات': a.outcomes || '—',
          }));
        return {
          title: 'تقرير الأنشطة والفعاليات',
          allColumns: ['النشاط', 'النوع', 'التاريخ', 'المركز', 'الفئة المستهدفة', 'عدد المشاركين', 'المشرف', 'المخرجات'],
          rows,
        };
      }

      case 'admin_affairs': {
        const rows = [
          ...bundle.tasks.filter((t) => matchCenter(t.center_id)).map((t) => ({
            'البند': 'مهمة',
            'العنوان': t.title,
            'المركز': centerMap.get(t.center_id)?.name || '—',
            'المسؤول': t.assignee_name,
            'التاريخ': t.due_date,
            'الحالة / الإنجاز': `${t.status} (${t.progress}%)`,
          })),
          ...bundle.decisions.filter((d) => !d.center_id || matchCenter(d.center_id)).map((d) => ({
            'البند': 'قرار إداري',
            'العنوان': `${d.decision_number}: ${d.title}`,
            'المركز': d.center_id ? centerMap.get(d.center_id)?.name || '—' : 'عام',
            'المسؤول': d.issuing_authority,
            'التاريخ': d.date,
            'الحالة / الإنجاز': d.execution_status,
          })),
        ];
        return {
          title: 'تقرير الشؤون الإدارية والمهام والقرارات',
          allColumns: ['البند', 'العنوان', 'المركز', 'المسؤول', 'التاريخ', 'الحالة / الإنجاز'],
          rows,
        };
      }

      case 'supervisory_visits': {
        const rows = bundle.supervisory_visits
          .filter((v) => matchCenter(v.center_id))
          .filter((v) => matchDate(v.date))
          .map((v) => ({
            'التاريخ': v.date,
            'المشرف الزائر': v.supervisor_name,
            'المركز': centerMap.get(v.center_id)?.name || '—',
            'الحلقة': circleMap.get(v.circle_id)?.name || '—',
            'المحفظ': teacherMap.get(v.teacher_id)?.full_name || '—',
            'نقاط القوة': v.strengths,
            'التوصيات': v.recommendations,
          }));
        return {
          title: 'تقرير الزيارات الإشرافية',
          allColumns: ['التاريخ', 'المشرف الزائر', 'المركز', 'الحلقة', 'المحفظ', 'نقاط القوة', 'التوصيات'],
          rows,
        };
      }

      case 'monthly_annual': {
        const rows = bundle.centers.filter((c) => matchCenter(c.id)).map((c) => {
          const rec = bundle.recitations.filter((r) => r.center_id === c.id && matchDate(r.date));
          const allPages = aggregateMemorizedPages(bundle.recitations.filter((r) => r.center_id === c.id));
          const rangePages = aggregateMemorizedPages(rec);
          const att = bundle.attendance_records.filter((a) => a.center_id === c.id && matchDate(a.date));
          const exams = bundle.exam_results.filter((e) => e.center_id === c.id);
          return {
            'المركز': c.name,
            'إجمالي الطلاب': bundle.students.filter((s) => s.center_id === c.id).length,
            'جلسات التسميع': rec.length,
            'صفحات الحفظ اليوم': formatPagesCount(allPages.todayPages),
            'إجمالي صفحات الحفظ': formatPagesCount(fromDate || toDate ? rangePages.totalPages : allPages.totalPages),
            'آيات الحفظ الجديد': rec.filter((r) => r.type === 'حفظ جديد').reduce((s, r) => s + Math.max(0, r.to_ayah - r.from_ayah + 1), 0),
            'آيات المراجعة': rec.filter((r) => r.type !== 'حفظ جديد').reduce((s, r) => s + Math.max(0, r.to_ayah - r.from_ayah + 1), 0),
            'سجلات الحضور': att.filter((a) => a.status === 'حاضر' || a.status === 'متأخر').length,
            'سجلات الغياب': att.filter((a) => a.status === 'غائب' || a.status === 'غائب بعذر').length,
            'ناجحو الاختبارات': exams.filter((e) => e.passed === 1).length,
            'الشهادات': bundle.certificates.filter((ct) => ct.center_id === c.id).length,
            'الأنشطة': bundle.activities.filter((ac) => ac.center_id === c.id).length,
          };
        });
        return {
          title: 'التقرير الدوري الشامل (الشهري / السنوي)',
          allColumns: ['المركز', 'إجمالي الطلاب', 'جلسات التسميع', 'صفحات الحفظ اليوم', 'إجمالي صفحات الحفظ', 'آيات الحفظ الجديد', 'آيات المراجعة', 'سجلات الحضور', 'سجلات الغياب', 'ناجحو الاختبارات', 'الشهادات', 'الأنشطة'],
          rows,
        };
      }
    }
  }, [bundle, reportType, centerId, circleId, teacherId, studentId, statusFilter, fromDate, toDate, maskSensitive, centerMap, circleMap, teacherMap, studentMap, examMap]);

  // Load saved IndexedDB reports & auto-cache daily attendance & recitation reports
  useEffect(() => {
    let cancelled = false;
    void Promise.all([getOfflineReportsCache(), getWeeklyPackMeta()])
      .then(([items, meta]) => {
        if (cancelled) return;
        setCachedReports(items);
        setWeeklyMeta(meta);
        if (items.length > 0 && !selectedCachedId) {
          setSelectedCachedId(items[0].id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedCachedId]);

  useEffect(() => {
    if (!bundle) return;
    const today = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();

    const todayAttRows = bundle.attendance_records
      .filter((a) => (centerId === 'all' || a.center_id === centerId) && a.date.slice(0, 10) === today)
      .map((a) => ({
        'التاريخ': a.date,
        'الطالب': studentMap.get(a.student_id)?.full_name || '—',
        'المركز': centerMap.get(a.center_id)?.name || '—',
        'الحلقة': circleMap.get(a.circle_id)?.name || '—',
        'الحالة': a.status,
        'السبب / الملاحظة': a.reason || '—',
      }));

    const todayRecRows = bundle.recitations
      .filter((r) => (centerId === 'all' || r.center_id === centerId) && r.date.slice(0, 10) === today)
      .map((r) => ({
        'التاريخ': r.date,
        'الطالب': studentMap.get(r.student_id)?.full_name || '—',
        'الحلقة': circleMap.get(r.circle_id)?.name || '—',
        'النوع': r.type,
        'السورة': getSurahByNumber(r.surah_number)?.nameAr || String(r.surah_number),
        'الآيات': `${r.from_ayah} - ${r.to_ayah}`,
        'صفحات الحفظ': formatPagesCount(getRecitationMemorizedPages(r)),
        'درجة الحفظ': r.mem_score,
        'درجة التجويد': r.tajweed_score,
        'التقدير': r.rating,
      }));

    const dailySnapshots: CachedOfflineReport[] = [
      {
        id: `daily-auto-attendance-${centerId}-${today}`,
        report_type: 'attendance',
        title: `التقرير اليومي للحضور والغياب (${today})`,
        date: today,
        date_from: today,
        date_to: today,
        columns: ['التاريخ', 'الطالب', 'المركز', 'الحلقة', 'الحالة', 'السبب / الملاحظة'],
        rows: todayAttRows,
        source_mode: 'daily_auto',
        cached_at: nowIso,
      },
      {
        id: `daily-auto-recitations-${centerId}-${today}`,
        report_type: 'recitations',
        title: `التقرير اليومي للتسميع (${today})`,
        date: today,
        date_from: today,
        date_to: today,
        columns: ['التاريخ', 'الطالب', 'الحلقة', 'النوع', 'السورة', 'الآيات', 'صفحات الحفظ', 'درجة الحفظ', 'درجة التجويد', 'التقدير'],
        rows: todayRecRows,
        source_mode: 'daily_auto',
        cached_at: nowIso,
      },
    ];

    void saveOfflineReportsCache(dailySnapshots)
      .then(() => getOfflineReportsCache())
      .then((all) => {
        setCachedReports(all);
        if (!selectedCachedId && all.length > 0) {
          setSelectedCachedId(all[0].id);
        }
      })
      .catch(() => {});
  }, [bundle, centerId, centerMap, circleMap, studentMap, selectedCachedId]);

  const activeCachedReport = useMemo(() => {
    if (cachedReports.length === 0) return null;
    return cachedReports.find((r) => r.id === selectedCachedId) || cachedReports[0];
  }, [cachedReports, selectedCachedId]);

  const effectiveDataset: ReportDataset = useMemo(() => {
    if (offlineBrowseMode && activeCachedReport) {
      return {
        title: activeCachedReport.title,
        allColumns: activeCachedReport.columns,
        rows: activeCachedReport.rows,
      };
    }
    return dataset;
  }, [offlineBrowseMode, activeCachedReport, dataset]);

  const activeColumns = useMemo(() => {
    if (offlineBrowseMode && activeCachedReport) {
      return activeCachedReport.columns;
    }
    const saved = selectedColsByType[reportType];
    if (saved && saved.length > 0) {
      return saved.filter((c) => effectiveDataset.allColumns.includes(c));
    }
    return effectiveDataset.allColumns;
  }, [offlineBrowseMode, activeCachedReport, selectedColsByType, reportType, effectiveDataset.allColumns]);

  const filteredRowsForExport = useMemo(() => {
    return effectiveDataset.rows.map((r) => {
      const out: Record<string, string | number> = {};
      for (const col of activeColumns) {
        out[col] = r[col] ?? '—';
      }
      return out;
    });
  }, [effectiveDataset.rows, activeColumns]);

  const handleDownloadWeeklyPack = async () => {
    if (!bundle) return;
    setDownloadingPack(true);
    try {
      const { reports, meta } = buildOfflineWeeklyReportsPack(bundle, {
        centerId,
        maskSensitive,
      });
      await saveOfflineReportsCache(reports);
      await saveWeeklyPackMeta(meta);
      const updated = await getOfflineReportsCache();
      setCachedReports(updated);
      setWeeklyMeta(meta);
      if (reports.length > 0) {
        setSelectedCachedId(reports[0].id);
      }
      setOfflineBrowseMode(true);
      await logAuditClient(
        'تنزيل حزمة تقارير الأسبوع الماضي للعمل دون إنترنت',
        'report',
        'weekly_offline_pack',
        `${meta.reportCount} تقارير (${meta.fromDate} - ${meta.toDate})`
      );
      notifyToast(
        `تم حفظ ${meta.reportCount} تقريرًا للأسبوع الماضي (${meta.fromDate} إلى ${meta.toDate}) في IndexedDB بنجاح`,
        'success'
      );
    } catch {
      notifyToast('تعذر حفظ حزمة التقارير محليًا', 'error');
    } finally {
      setDownloadingPack(false);
    }
  };

  const handleClearOfflineReports = async () => {
    await clearOfflineReportsCache();
    setCachedReports([]);
    setWeeklyMeta(null);
    setSelectedCachedId('');
    setOfflineBrowseMode(false);
    notifyToast('تم مسح ذاكرة التقارير المحفوظة محليًا', 'info');
  };

  const toggleColumn = (col: string) => {
    setSelectedColsByType((prev) => {
      const current = prev[reportType] || dataset.allColumns;
      if (current.includes(col)) {
        if (current.length <= 1) return prev;
        return { ...prev, [reportType]: current.filter((c) => c !== col) };
      }
      return { ...prev, [reportType]: [...current, col] };
    });
  };

  const moveColumn = (col: string, dir: -1 | 1) => {
    setSelectedColsByType((prev) => {
      const current = [...(prev[reportType] || dataset.allColumns)];
      const idx = current.indexOf(col);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= current.length) return prev;
      const [item] = current.splice(idx, 1);
      current.splice(target, 0, item);
      return { ...prev, [reportType]: current };
    });
  };

  const handleExportExcel = async () => {
    if (!canExport || filteredRowsForExport.length === 0) return;
    exportToExcel(
      filteredRowsForExport,
      effectiveDataset.title,
      `itqan-${offlineBrowseMode ? 'offline-' : ''}${reportType}-${new Date().toISOString().slice(0, 10)}.xlsx`
    );
    await logAuditClient('تصدير تقرير Excel', 'report', reportType, `${effectiveDataset.title} (${filteredRowsForExport.length} سجل)`);
    notifyToast('تم تصدير ملف Excel بنجاح');
  };

  const handleExportCsv = async () => {
    if (!canExport || filteredRowsForExport.length === 0) return;
    exportToCsv(filteredRowsForExport, `itqan-${offlineBrowseMode ? 'offline-' : ''}${reportType}-${new Date().toISOString().slice(0, 10)}.csv`);
    await logAuditClient('تصدير تقرير CSV', 'report', reportType, `${effectiveDataset.title} (${filteredRowsForExport.length} سجل)`);
    notifyToast('تم تصدير ملف CSV بنجاح');
  };

  const handleExportPdf = async () => {
    if (!canExport || filteredRowsForExport.length === 0) return;
    setExportingPdf(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      await exportArabicTableToPdf({
        title: effectiveDataset.title,
        subtitle: `التاريخ: ${formatGregorianDate(today)} · ${formatHijriDate(today, activeSetting?.hijri_offset || 0)} · عدد السجلات: ${filteredRowsForExport.length}`,
        headerText: effectiveHeader,
        footerSignatures: signaturesText
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean),
        columns: activeColumns,
        rows: filteredRowsForExport.map((r) => activeColumns.map((c) => r[c] ?? '—')),
        fileName: `itqan-${offlineBrowseMode ? 'offline-' : ''}${reportType}-${today}.pdf`,
      });
      await logAuditClient('تصدير تقرير PDF', 'report', reportType, `${effectiveDataset.title} (${filteredRowsForExport.length} سجل)`);
      notifyToast('تم إنشاء ملف PDF باللغة العربية بنجاح');
    } finally {
      setExportingPdf(false);
    }
  };

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="مركز التقارير والتصدير المتقدم"
        subtitle="18 تقريرًا معتمدًا مع تخصيص الأعمدة وإخفاء البيانات الحساسة والتصدير الحقيقي لـ Excel وCSV وPDF"
        actions={
          canExport && (
            <div className="flex flex-wrap items-center gap-2 no-print">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredRowsForExport.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredRowsForExport.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={filteredRowsForExport.length === 0 || exportingPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5A059] bg-[#C5A059]/10 px-3.5 py-2 text-xs font-semibold text-[#8A6A28] dark:text-[#DFC07D] disabled:opacity-50"
              >
                <FileText className="w-4 h-4" />
                <span>{exportingPdf ? 'جاري التجهيز...' : 'تصدير PDF'}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة</span>
              </button>
            </div>
          )
        }
      />

      {/* Offline Browsing Mode & Past-Week IndexedDB Download Card */}
      <div
        data-testid="reports-offline-browsing-card"
        className="rounded-2xl border border-[#064E3B]/25 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 sm:p-5 space-y-3 no-print"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#064E3B] text-white flex items-center justify-center shrink-0">
              {offlineBrowseMode || !isOnline ? <CloudOff className="w-5 h-5" /> : <Database className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  وضع التصفح دون إنترنت (Offline Browsing Mode)
                </h3>
                <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 font-mono-num">
                  {cachedReports.length} تقارير مخزنة في IndexedDB
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                يُحفظ التقرير اليومي تلقائيًا، ويمكنك تحميل جميع تقارير الأسبوع الماضي (الحضور والتسميع اليومي والملخصات) للرجوع إليها في أي وقت حتى عند انقطاع الشبكة.
              </p>
              {weeklyMeta && (
                <p className="text-[11px] text-[#064E3B] dark:text-emerald-300 font-medium mt-1 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    آخر حزمة أسبوعية محفوظة: {weeklyMeta.fromDate} ← {weeklyMeta.toDate} ({weeklyMeta.reportCount} تقارير ·{' '}
                    {weeklyMeta.totalRows} سجل)
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadWeeklyPack}
              disabled={downloadingPack}
              data-testid="download-weekly-offline-reports-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
            >
              <HardDriveDownload className="w-4 h-4" />
              <span>{downloadingPack ? 'جاري التحميل والحفظ...' : 'تحميل تقارير الأسبوع الماضي بالكامل'}</span>
            </button>

            <button
              type="button"
              onClick={() => setOfflineBrowseMode((v) => !v)}
              data-testid="toggle-offline-browsing-btn"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                offlineBrowseMode
                  ? 'border-amber-400 bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Calendar className="w-4 h-4" />
              <span>{offlineBrowseMode ? 'العودة إلى التقارير المباشرة' : 'تصفح التقارير المحفوظة دون إنترنت'}</span>
            </button>

            {cachedReports.length > 0 && (
              <button
                type="button"
                onClick={handleClearOfflineReports}
                title="مسح ذاكرة التقارير المحفوظة"
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:text-rose-600"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {offlineBrowseMode && (
          <div className="pt-3 border-t border-emerald-200/70 dark:border-emerald-800/40 space-y-2.5">
            {cachedReports.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                لا توجد تقارير محفوظة بعد — اضغط على «تحميل تقارير الأسبوع الماضي بالكامل» لحفظها في IndexedDB.
              </p>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  اختر التقرير المحفوظ محليًا لاستعراضه وتصديره:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-52 overflow-y-auto pl-1">
                  {cachedReports.map((cr) => {
                    const selected = activeCachedReport?.id === cr.id;
                    return (
                      <button
                        key={cr.id}
                        type="button"
                        onClick={() => setSelectedCachedId(cr.id)}
                        className={`text-right rounded-xl border p-2.5 text-xs transition-colors ${
                          selected
                            ? 'border-[#064E3B] bg-white dark:bg-slate-900 ring-2 ring-[#064E3B]/20'
                            : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 hover:bg-white'
                        }`}
                      >
                        <p className="font-bold text-slate-900 dark:text-white truncate">{cr.title}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center justify-between">
                          <span>{cr.source_mode === 'weekly_pack' ? 'حزمة الأسبوع الماضي' : 'تقرير يومي تلقائي'}</span>
                          <span className="font-mono-num font-semibold">{cr.rows.length} سجل</span>
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Controls & Filters Panel */}
      {!offlineBrowseMode && (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">نوع التقرير (18 تقريرًا)</label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportTypeId)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm font-medium"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>

          {user?.role === 'super_admin' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">المركز</label>
              <select
                value={centerId}
                onChange={(e) => setCenterId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
              >
                <option value="all">جميع المراكز</option>
                {bundle.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">الحلقة</label>
            <select
              value={circleId}
              onChange={(e) => setCircleId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
            >
              <option value="all">جميع الحلقات</option>
              {bundle.circles
                .filter((c) => centerId === 'all' || c.center_id === centerId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">المحفظ</label>
            <select
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
            >
              <option value="all">الكل</option>
              {bundle.teachers
                .filter((t) => centerId === 'all' || t.center_id === centerId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">الطالب</label>
            <select
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
            >
              <option value="all">الكل</option>
              {bundle.students
                .filter((s) => centerId === 'all' || s.center_id === centerId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">من تاريخ</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-mono-num"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">إلى تاريخ</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-mono-num"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">الحالة</label>
            <input
              type="text"
              value={statusFilter === 'all' ? '' : statusFilter}
              onChange={(e) => setStatusFilter(e.target.value || 'all')}
              placeholder="الكل (مثال: منتظم، حاضر...)"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Customization Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">ترويسة التقرير المخصصة</label>
            <input
              type="text"
              value={customHeader}
              onChange={(e) => setCustomHeader(e.target.value)}
              placeholder={effectiveHeader}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">التواقيع في التذييل (افصل بعلامة |)</label>
            <input
              type="text"
              value={signaturesText}
              onChange={(e) => setSignaturesText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => setMaskSensitive((m) => !m)}
              className={`w-full inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                maskSensitive
                  ? 'border-[#064E3B] bg-[#064E3B]/10 text-[#064E3B] dark:text-emerald-300'
                  : 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              {maskSensitive ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>{maskSensitive ? 'الهوية والجوال مخفيان جزئيًا (آمن)' : 'إظهار البيانات الحساسة كاملة'}</span>
            </button>
          </div>
        </div>

        {/* Column Selection & Ordering */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
            اختيار وترتيب الأعمدة ({activeColumns.length} من {dataset.allColumns.length}):
          </p>
          <div className="flex flex-wrap gap-2">
            {activeColumns.map((col, idx) => (
              <div
                key={col}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => moveColumn(col, -1)}
                  disabled={idx === 0}
                  className="text-slate-500 hover:text-slate-900 disabled:opacity-30"
                  title="تقديم"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => moveColumn(col, 1)}
                  disabled={idx === activeColumns.length - 1}
                  className="text-slate-500 hover:text-slate-900 disabled:opacity-30"
                  title="تأخير"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleColumn(col)}
                  className="font-semibold text-[#064E3B] dark:text-emerald-300 px-1"
                >
                  {col} ×
                </button>
              </div>
            ))}
            {dataset.allColumns
              .filter((c) => !activeColumns.includes(c))
              .map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => toggleColumn(col)}
                  className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 hover:border-[#064E3B]"
                >
                  + {col}
                </button>
              ))}
          </div>
        </div>
      </div>
      )}

      {/* Printable Report Sheet */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400">{effectiveHeader}</p>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{effectiveDataset.title}</h2>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            إجمالي السجلات: <strong className="text-slate-900 dark:text-white">{filteredRowsForExport.length}</strong> ·{' '}
            {formatGregorianDate(new Date().toISOString().slice(0, 10))}
          </div>
        </div>

        {filteredRowsForExport.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<FileText className="w-6 h-6" />}
              title="لا توجد بيانات مطابقة"
              description="عدّل معايير التصفية أعلاه لعرض البيانات المطلوبة في التقرير."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 text-xs">
                <tr>
                  <th className="px-3 py-3 font-semibold w-10">#</th>
                  {activeColumns.map((col) => (
                    <th key={col} className="px-3 py-3 font-semibold whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRowsForExport.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2.5 text-xs text-slate-400 tabular-nums">{idx + 1}</td>
                    {activeColumns.map((col) => (
                      <td key={col} className="px-3 py-2.5 text-slate-800 dark:text-slate-200 whitespace-nowrap tabular-nums">
                        {String(row[col] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="hidden print:grid grid-cols-3 gap-4 p-6 border-t border-slate-200 text-center text-xs font-semibold text-slate-700">
          {signaturesText
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((sig, i) => (
              <div key={i} className="pt-6 border-t border-dashed border-slate-300">
                {sig}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
};

// ==========================================
// 10-Step Bulk Excel Import Wizard
// ==========================================
interface MappedImportRow {
  rowIndex: number;
  full_name: string;
  national_id: string;
  phone: string;
  guardian_name: string;
  guardian_phone: string;
  school_grade: string;
  birth_date: string;
  center_name: string;
  circle_name: string;
  qualification: string;
  ijazat: string;
  errors: string[];
  isDuplicateInDb: boolean;
  isDuplicateInFile: boolean;
}

const STUDENT_FIELDS = [
  { key: 'full_name', label: 'الاسم الكامل *', aliases: ['الاسم', 'اسم الطالب', 'full_name', 'name'] },
  { key: 'national_id', label: 'رقم الهوية *', aliases: ['الهوية', 'رقم الهوية', 'national_id', 'id'] },
  { key: 'phone', label: 'الجوال', aliases: ['الجوال', 'الهاتف', 'phone', 'mobile'] },
  { key: 'guardian_name', label: 'اسم ولي الأمر', aliases: ['ولي الأمر', 'guardian_name', 'guardian'] },
  { key: 'guardian_phone', label: 'جوال ولي الأمر', aliases: ['جوال ولي الأمر', 'guardian_phone'] },
  { key: 'school_grade', label: 'المرحلة الدراسية', aliases: ['المرحلة', 'الصف', 'school_grade'] },
  { key: 'birth_date', label: 'تاريخ الميلاد', aliases: ['الميلاد', 'تاريخ الميلاد', 'birth_date'] },
  { key: 'center_name', label: 'المركز', aliases: ['المركز', 'center'] },
  { key: 'circle_name', label: 'الحلقة', aliases: ['الحلقة', 'circle'] },
] as const;

const TEACHER_FIELDS = [
  { key: 'full_name', label: 'اسم المحفظ *', aliases: ['الاسم', 'اسم المحفظ', 'full_name', 'name'] },
  { key: 'national_id', label: 'رقم الهوية *', aliases: ['الهوية', 'رقم الهوية', 'national_id'] },
  { key: 'phone', label: 'الجوال', aliases: ['الجوال', 'الهاتف', 'phone'] },
  { key: 'birth_date', label: 'تاريخ الميلاد', aliases: ['الميلاد', 'تاريخ الميلاد', 'birth_date'] },
  { key: 'qualification', label: 'المؤهل العلمي', aliases: ['المؤهل', 'academic_qualification'] },
  { key: 'ijazat', label: 'الإجازات القرآنية', aliases: ['الإجازات', 'ijazat'] },
  { key: 'center_name', label: 'المركز', aliases: ['المركز', 'center'] },
] as const;

export const BulkImportModule: React.FC = () => {
  const { user, bundle, mutateRecord, logAuditClient, notifyToast } = useItqan();

  const [step, setStep] = useState<number>(1);
  const [entityType, setEntityType] = useState<'student' | 'teacher'>('student');
  const [targetCenterId, setTargetCenterId] = useState<string>(user?.center_id || bundle?.centers[0]?.id || 'ctr-ajami');
  const [fileName, setFileName] = useState<string>('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [mappedRows, setMappedRows] = useState<MappedImportRow[]>([]);
  const [allowOverwriteExisting, setAllowOverwriteExisting] = useState<boolean>(false);
  const [confirmChecked, setConfirmChecked] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [summary, setSummary] = useState<{ inserted: number; updated: number; skipped: number } | null>(null);

  if (!bundle) return null;

  const activeFields = entityType === 'student' ? STUDENT_FIELDS : TEACHER_FIELDS;

  // Step 1: Download approved Excel template
  const handleDownloadTemplate = () => {
    const sample =
      entityType === 'student'
        ? [
            {
              'الاسم': 'يوسف خالد عبد الله المنصور',
              'رقم الهوية': '2000001055',
              'الجوال': '01091234567',
              'ولي الأمر': 'خالد عبد الله المنصور',
              'جوال ولي الأمر': '01091234568',
              'المرحلة': 'السادس الابتدائي',
              'تاريخ الميلاد': '2013-04-12',
              'المركز': bundle.centers[0]?.name || 'مركز العجمي القديم',
              'الحلقة': bundle.circles[0]?.name || '',
            },
          ]
        : [
            {
              'الاسم': 'الشيخ محمود حسن إبراهيم',
              'رقم الهوية': '1000005099',
              'الجوال': '01081112223',
              'تاريخ الميلاد': '1988-02-15',
              'المؤهل': 'ليسانس أصول الدين',
              'الإجازات': 'إجازة برواية حفص عن عاصم',
              'المركز': bundle.centers[0]?.name || 'مركز العجمي القديم',
            },
          ];
    exportToExcel(sample, entityType === 'student' ? 'نموذج_الطلاب' : 'نموذج_المحفظين', `itqan-template-${entityType}.xlsx`);
    notifyToast('تم تحميل القالب المعتمد');
    setStep(2);
  };

  // Steps 2 & 3: Upload and Parse Excel/CSV file
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) throw new Error('الملف لا يحتوي على أوراق عمل');
      const ws = wb.Sheets[firstSheet];
      const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      if (json.length === 0) throw new Error('الملف فارغ');

      const headers = Object.keys(json[0]);
      setFileName(file.name);
      setRawHeaders(headers);
      setRawRows(json);

      // Auto-guess column mapping (Step 4 preparation)
      const autoMap: Record<string, string> = {};
      for (const field of activeFields) {
        const match = headers.find((h) =>
          field.aliases.some((alias) => arabicIncludes(h, alias) || h.toLowerCase().includes(field.key))
        );
        if (match) autoMap[field.key] = match;
      }
      setColumnMap(autoMap);
      setStep(4);
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : 'تعذر قراءة الملف', 'error');
    }
  };

  // Steps 5 & 6: Validate rows & detect duplicates
  const buildValidatedRows = (overrideRows?: MappedImportRow[]) => {
    const existingNids = new Set(
      (entityType === 'student' ? bundle.students : bundle.teachers).map((x) => x.national_id.trim())
    );

    const sourceList: MappedImportRow[] =
      overrideRows ||
      rawRows.map((raw, idx) => ({
        rowIndex: idx + 2,
        full_name: String(raw[columnMap.full_name] ?? '').trim(),
        national_id: String(raw[columnMap.national_id] ?? '').trim(),
        phone: String(raw[columnMap.phone] ?? '').trim(),
        guardian_name: String(raw[columnMap.guardian_name] ?? '').trim(),
        guardian_phone: String(raw[columnMap.guardian_phone] ?? '').trim(),
        school_grade: String(raw[columnMap.school_grade] ?? '').trim(),
        birth_date: String(raw[columnMap.birth_date] ?? '').trim(),
        center_name: String(raw[columnMap.center_name] ?? '').trim(),
        circle_name: String(raw[columnMap.circle_name] ?? '').trim(),
        qualification: String(raw[columnMap.qualification] ?? '').trim(),
        ijazat: String(raw[columnMap.ijazat] ?? '').trim(),
        errors: [],
        isDuplicateInDb: false,
        isDuplicateInFile: false,
      }));

    const seenInFile = new Map<string, number>();
    for (const r of sourceList) {
      if (r.national_id) {
        seenInFile.set(r.national_id, (seenInFile.get(r.national_id) || 0) + 1);
      }
    }

    const validated = sourceList.map((r) => {
      const errs: string[] = [];
      if (!r.full_name || r.full_name.length < 3) errs.push('الاسم مطلوب (3 أحرف فأكثر)');
      if (!r.national_id || r.national_id.length < 4) errs.push('رقم الهوية غير صالح');
      const dupFile = Boolean(r.national_id && (seenInFile.get(r.national_id) || 0) > 1);
      if (dupFile) errs.push('مكرر داخل الملف');
      const dupDb = Boolean(r.national_id && existingNids.has(r.national_id));
      return { ...r, errors: errs, isDuplicateInDb: dupDb, isDuplicateInFile: dupFile };
    });

    setMappedRows(validated);
    setStep(7);
  };

  const updateInlineCell = (idx: number, field: keyof MappedImportRow, value: string) => {
    const next = mappedRows.map((r, i) => (i === idx ? { ...r, [field]: value } : r));
    buildValidatedRows(next);
  };

  // Steps 9 & 10: Confirm & Execute Import
  const executeImport = async () => {
    if (!confirmChecked) return;
    setImporting(true);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    try {
      const nowDate = new Date().toISOString().slice(0, 10);
      for (const row of mappedRows) {
        if (row.errors.length > 0) {
          skipped++;
          continue;
        }
        const matchedCenter =
          bundle.centers.find((c) => arabicIncludes(c.name, row.center_name))?.id || targetCenterId;

        if (entityType === 'student') {
          const existing = bundle.students.find((s) => s.national_id === row.national_id);
          if (existing && !allowOverwriteExisting) {
            skipped++;
            continue;
          }
          const matchedCircle = bundle.circles.find(
            (c) => c.center_id === matchedCenter && arabicIncludes(c.name, row.circle_name)
          );
          const payload: Partial<Student> & { id: string } = existing
            ? {
                ...existing,
                full_name: row.full_name,
                phone: row.phone || existing.phone,
                guardian_name: row.guardian_name || existing.guardian_name,
                guardian_phone: row.guardian_phone || existing.guardian_phone,
                school_grade: row.school_grade || existing.school_grade,
                birth_date: row.birth_date || existing.birth_date,
                circle_id: matchedCircle?.id ?? existing.circle_id,
              }
            : {
                id: `std-${crypto.randomUUID().slice(0, 8)}`,
                center_id: matchedCenter,
                full_name: row.full_name,
                national_id: row.national_id,
                birth_date: row.birth_date || '2012-01-01',
                phone: row.phone,
                teacher_id: matchedCircle?.teacher_id || null,
                circle_id: matchedCircle?.id || null,
                guardian_name: row.guardian_name,
                guardian_phone: row.guardian_phone,
                address: '',
                school_grade: row.school_grade,
                enrolled_at: nowDate,
                previous_memorization: '',
                tajweed_level: 'متوسط',
                status: 'جديد',
                notes: 'مستورد عبر معالج الاستيراد الجماعي',
                transfer_history: [],
              };
          await mutateRecord('students', 'upsert', payload);
          if (existing) updated++;
          else inserted++;
        } else {
          const existing = bundle.teachers.find((t) => t.national_id === row.national_id);
          if (existing && !allowOverwriteExisting) {
            skipped++;
            continue;
          }
          const payload: Partial<Teacher> & { id: string } = existing
            ? {
                ...existing,
                full_name: row.full_name,
                phone: row.phone || existing.phone,
                birth_date: row.birth_date || existing.birth_date,
                academic_qualification: row.qualification || existing.academic_qualification,
                ijazat: row.ijazat || existing.ijazat,
              }
            : {
                id: `tch-${crypto.randomUUID().slice(0, 8)}`,
                center_id: matchedCenter,
                full_name: row.full_name,
                national_id: row.national_id,
                birth_date: row.birth_date || '1988-01-01',
                phone: row.phone,
                qiraat_courses: '',
                academic_qualification: row.qualification,
                ijazat: row.ijazat,
                memorization_amount: 'القرآن كاملًا',
                experience_years: 1,
                start_date: nowDate,
                training_courses: '',
                employment_status: 'نشط',
                notes: 'مستورد عبر معالج الاستيراد الجماعي',
              };
          await mutateRecord('teachers', 'upsert', payload);
          if (existing) updated++;
          else inserted++;
        }
      }

      await logAuditClient(
        'استيراد جماعي من Excel',
        entityType,
        fileName || 'bulk',
        `جديد: ${inserted} · محدث: ${updated} · متخطى: ${skipped}`
      );
      setSummary({ inserted, updated, skipped });
      setStep(10);
      notifyToast(`تمت معالجة الاستيراد (${inserted} جديد، ${updated} محدث)`);
    } finally {
      setImporting(false);
    }
  };

  const validCount = mappedRows.filter((r) => r.errors.length === 0).length;
  const errorCount = mappedRows.filter((r) => r.errors.length > 0).length;
  const dupDbCount = mappedRows.filter((r) => r.isDuplicateInDb).length;

  const STEP_LABELS = [
    '1. القالب',
    '2. اختيار الملف',
    '3. القراءة',
    '4. مطابقة الأعمدة',
    '5. التحقق',
    '6. كشف التكرار',
    '7. المعاينة',
    '8. تعديل الأخطاء',
    '9. التأكيد',
    '10. الملخص',
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="الاستيراد الجماعي من Excel"
        subtitle="معالج من 10 خطوات لاستيراد الطلاب والمحفظين مع مطابقة الأعمدة وكشف التكرار والتحرير الفوري"
      />

      {/* Stepper Ribbon */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-max">
          {STEP_LABELS.map((lbl, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            return (
              <div
                key={lbl}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#064E3B] text-white'
                    : done
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                }`}
              >
                {lbl}
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 1-3: Entity, Template Download & File Upload */}
      {step <= 3 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">نوع البيانات المراد استيرادها</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEntityType('student')}
                  className={`rounded-xl border py-2.5 text-sm font-semibold ${
                    entityType === 'student'
                      ? 'border-[#064E3B] bg-[#064E3B] text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  بيانات الطلاب
                </button>
                <button
                  type="button"
                  onClick={() => setEntityType('teacher')}
                  className={`rounded-xl border py-2.5 text-sm font-semibold ${
                    entityType === 'teacher'
                      ? 'border-[#064E3B] bg-[#064E3B] text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  بيانات المحفظين
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">المركز الافتراضي للسجلات</label>
              <select
                value={targetCenterId}
                onChange={(e) => setTargetCenterId(e.target.value)}
                disabled={user?.role !== 'super_admin'}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm"
              >
                {bundle.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400">الخطوة 1</p>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">تنزيل القالب المعتمد (.xlsx)</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  يحتوي على أسماء الأعمدة القياسية وصف تجريبي لتسهيل تعبئة البيانات دون أخطاء تنسيق.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#064E3B] text-[#064E3B] dark:text-emerald-400 py-2.5 text-xs font-semibold hover:bg-[#064E3B]/5"
              >
                <Download className="w-4 h-4" />
                <span>تحميل القالب المعتمد</span>
              </button>
            </div>

            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-5 flex flex-col justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400">الخطوة 2 و 3</p>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">رفع وقراءة ملف Excel / CSV</h3>
                <p className="text-xs text-slate-500 mt-1">يدعم صيغ .xlsx و .xls و .csv حتى آلاف الصفوف.</p>
              </div>
              <label className="cursor-pointer inline-flex items-center justify-center gap-2 rounded-xl bg-[#064E3B] py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e]">
                <Upload className="w-4 h-4" />
                <span>اختيار ملف من الجهاز</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFileChange} className="hidden" />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Step 4-6: Column Mapping */}
      {step >= 4 && step <= 6 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                مطابقة الأعمدة ({fileName} — {rawRows.length} صف)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">طابق أعمدة ملفك مع حقول النظام قبل التحقق وكشف التكرار.</p>
            </div>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              تغيير الملف
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {activeFields.map((f) => (
              <div key={f.key} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">{f.label}</label>
                <select
                  value={columnMap[f.key] || ''}
                  onChange={(e) => setColumnMap({ ...columnMap, [f.key]: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs"
                >
                  <option value="">— تجاهل الحقل —</option>
                  {rawHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => buildValidatedRows()}
              className="rounded-xl bg-[#064E3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e]"
            >
              فحص القيم وكشف التكرار والمعاينة
            </button>
          </div>
        </div>
      )}

      {/* Step 7-9: Preview, Inline Error Correction & Explicit Confirmation */}
      {step >= 7 && step <= 9 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                سجلات سليمة: {validCount}
              </span>
              <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-400 font-semibold">
                <AlertTriangle className="w-4 h-4" />
                بها أخطاء: {errorCount}
              </span>
              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                مطابقة لسجلات موجودة بالقاعدة: {dupDbCount}
              </span>
            </div>
            <button type="button" onClick={() => setStep(4)} className="text-xs font-semibold text-slate-500 hover:underline">
              العودة لمطابقة الأعمدة
            </button>
          </div>

          <p className="text-xs text-slate-500">
            يمكنك تعديل أي خانة مباشرة داخل الجدول أدناه لإصلاح الأخطاء فورًا قبل الاعتماد.
          </p>

          <div className="overflow-x-auto max-h-96 border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                <tr>
                  <th className="px-3 py-2.5">الصف</th>
                  <th className="px-3 py-2.5">الاسم</th>
                  <th className="px-3 py-2.5">رقم الهوية</th>
                  <th className="px-3 py-2.5">الجوال</th>
                  <th className="px-3 py-2.5">حالة الفحص</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {mappedRows.map((row, idx) => (
                  <tr
                    key={row.rowIndex}
                    className={row.errors.length > 0 ? 'bg-rose-50/50 dark:bg-rose-950/20' : ''}
                  >
                    <td className="px-3 py-2 font-mono-num text-slate-400">{row.rowIndex}</td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={row.full_name}
                        onChange={(e) => updateInlineCell(idx, 'full_name', e.target.value)}
                        className="w-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={row.national_id}
                        onChange={(e) => updateInlineCell(idx, 'national_id', e.target.value)}
                        className="w-32 font-mono-num rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={row.phone}
                        onChange={(e) => updateInlineCell(idx, 'phone', e.target.value)}
                        className="w-32 font-mono-num rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      {row.errors.length > 0 ? (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">{row.errors.join(' · ')}</span>
                      ) : row.isDuplicateInDb ? (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          موجود مسبقًا ({allowOverwriteExisting ? 'سيُحدّث' : 'سيُتخطى'})
                        </span>
                      ) : (
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">جاهز للإضافة</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Step 9: Explicit Confirmation Controls */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 space-y-2.5">
            {dupDbCount > 0 && (
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowOverwriteExisting}
                  onChange={(e) => setAllowOverwriteExisting(e.target.checked)}
                  className="rounded border-slate-300 text-[#064E3B]"
                />
                <span>
                  تحديث السجلات التي يتطابق رقم هويتها مع قاعدة البيانات ({dupDbCount} سجل) — لن يتم الاستبدال الصامت بدون تفعيل هذا الخيار.
                </span>
              </label>
            )}

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white cursor-pointer">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="rounded border-slate-300 text-[#064E3B]"
              />
              <span>أؤكد مراجعة البيانات والموافقة على تنفيذ الاستيراد الآن.</span>
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={executeImport}
              disabled={!confirmChecked || importing || validCount === 0}
              className="rounded-xl bg-[#064E3B] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e] disabled:opacity-50"
            >
              {importing ? 'جاري الاستيراد...' : `اعتماد واستيراد (${validCount} سجل)`}
            </button>
          </div>
        </div>
      )}

      {/* Step 10: Operation Summary */}
      {step === 10 && summary && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-bold text-slate-900 dark:text-white">اكتمل الاستيراد الجماعي بنجاح</h3>
          <div className="grid grid-cols-3 gap-4 max-w-md mx-auto pt-2">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-xs text-slate-500">سجلات جديدة</p>
              <p className="text-xl font-bold text-emerald-600 tabular-nums mt-1">{summary.inserted}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-xs text-slate-500">سجلات محدثة</p>
              <p className="text-xl font-bold text-[#C5A059] tabular-nums mt-1">{summary.updated}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-xs text-slate-500">متخطاة</p>
              <p className="text-xl font-bold text-slate-600 dark:text-slate-300 tabular-nums mt-1">{summary.skipped}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setStep(1);
              setMappedRows([]);
              setRawRows([]);
              setConfirmChecked(false);
              setSummary(null);
            }}
            className="mt-4 rounded-xl bg-[#064E3B] px-5 py-2.5 text-sm font-semibold text-white"
          >
            استيراد ملف جديد
          </button>
        </div>
      )}
    </div>
  );
};
