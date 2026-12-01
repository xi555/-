import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  Award,
  BookmarkPlus,
  CheckSquare,
  Download,
  FileImage,
  FolderOpen,
  Layers,
  Palette,
  Printer,
  Save,
  Settings,
  Share2,
  Square,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type {
  CenterSettings,
  Certificate,
  CertificateFontFamily,
  CertificateLogoPosition,
  CertificateStyleConfig,
  CertificateTemplateId,
  CertificateType,
  SavedCertificateTemplate,
  Student,
} from '../../types/itqan.ts';
import { arabicIncludes } from '../../utils/arabic.ts';
import {
  ALL_CERTIFICATE_TYPES,
  CERTIFICATE_TEMPLATE_PRESETS,
  CERTIFICATE_TYPE_DEFAULTS,
  MAX_LOGO_SIZE_PX,
  MIN_LOGO_SIZE_PX,
  clampLogoSizePx,
  logoSizeToCanvasPx,
  logoSizeToPreviewCqw,
  resolveCenterDisplayName,
  resolveEffectiveStyleConfig,
} from '../../utils/certificateAssets.ts';
import { triggerBlobDownload } from '../../utils/exportTools.ts';
import { ConfirmDeleteModal, PageHeader } from '../ui/CommonUI.tsx';

interface CertificateDraft {
  id: string;
  center_id: string;
  student_id: string;
  type: CertificateType;
  template_id: CertificateTemplateId;
  recipient_name: string;
  center_name: string;
  title: string;
  body_text: string;
  course_or_competition: string;
  reason: string;
  score: string;
  grade: string;
  show_score: boolean;
  issue_date: string;
  teacher_name: string;
  examiner_name: string;
  director_name: string;
  include_stamp: boolean;
  serial_number: string;
  styleOverrides: Partial<CertificateStyleConfig>;
}

function generateSerialNumber(offset = 0): string {
  const yr = new Date().getFullYear();
  const rnd = Math.floor(1000 + Math.random() * 8900 + offset) % 9999;
  return `ITQ-${yr}-${String(rnd).padStart(4, '0')}`;
}

async function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const img = new Image();
  if (!src.startsWith('data:')) {
    img.crossOrigin = 'anonymous';
  }
  img.src = src;
  return new Promise((resolve) => {
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
  });
}

function drawIslamicCornerOrnament(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  primary: string,
  accent: string
) {
  ctx.save();
  ctx.translate(cx, cy);

  // Outer 8-point Islamic star rosette
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.fillStyle = `${primary}14`;

  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const angle = (i * Math.PI) / 8;
    const r = i % 2 === 0 ? size : size * 0.56;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner rotated square & ring
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.34, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.13, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawWrappedCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4
): number {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return startY;
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  let y = startY;
  for (const ln of lines) {
    ctx.fillText(ln, centerX, y);
    y += lineHeight;
  }
  return y;
}

const CornerOrnamentSvg: React.FC<{
  primary: string;
  accent: string;
  className: string;
}> = ({ primary, accent, className }) => (
  <svg
    viewBox="0 0 100 100"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M50 6 L61 24 L81 19 L76 39 L94 50 L76 61 L81 81 L61 76 L50 94 L39 76 L19 81 L24 61 L6 50 L24 39 L19 19 L39 24 Z"
      fill={primary}
      fillOpacity="0.08"
      stroke={accent}
      strokeWidth="2.5"
    />
    <circle cx="50" cy="50" r="18" fill="none" stroke={primary} strokeWidth="2" />
    <circle cx="50" cy="50" r="7" fill={accent} />
  </svg>
);

export const CertificateStudioModule: React.FC = () => {
  const {
    user,
    bundle,
    selectedCenterFilter,
    mutateRecord,
    hasPermission,
    openSettingsTab,
    pendingCertificateStudentIds,
    clearPendingCertificateStudents,
    notifyToast,
  } = useItqan();

  const canIssue = hasPermission('issue_certificates');
  const canManageTemplates = user?.role === 'super_admin' || user?.role === 'admin' || hasPermission('manage_settings');

  const defaultCenterId = useMemo(() => {
    if (!bundle) return 'ctr-ajami';
    if (selectedCenterFilter !== 'all' && bundle.centers.some((c) => c.id === selectedCenterFilter)) {
      return selectedCenterFilter;
    }
    if (user?.center_id && bundle.centers.some((c) => c.id === user.center_id)) {
      return user.center_id;
    }
    return bundle.centers[0]?.id || 'ctr-ajami';
  }, [bundle, selectedCenterFilter, user?.center_id]);

  const initialCenter = bundle?.centers.find((c) => c.id === defaultCenterId);
  const initialSettings = bundle?.settings.find((s) => s.center_id === defaultCenterId);

  const [studioMode, setStudioMode] = useState<'single' | 'batch'>('single');
  const [editorTab, setEditorTab] = useState<'data' | 'templates' | 'batch'>('data');
  const [batchSearch, setBatchSearch] = useState('');
  const [batchCircleFilter, setBatchCircleFilter] = useState('all');
  const [selectedBatchStudentIds, setSelectedBatchStudentIds] = useState<string[]>([]);
  const [previewStudentId, setPreviewStudentId] = useState<string>('');
  const [isExportingBatch, setIsExportingBatch] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState('');
  const [newTemplateName, setNewTemplateName] = useState('');

  const [form, setForm] = useState<CertificateDraft>(() => ({
    id: '',
    center_id: defaultCenterId,
    student_id: '',
    type: 'شهادة حفظ القرآن الكريم',
    template_id: initialSettings?.default_certificate_template || 'emerald_royal',
    recipient_name: bundle?.students[0]?.full_name || 'ياسين أحمد محمد السيد',
    center_name: resolveCenterDisplayName(initialCenter, initialSettings),
    title: CERTIFICATE_TYPE_DEFAULTS['شهادة حفظ القرآن الكريم'].title,
    body_text: CERTIFICATE_TYPE_DEFAULTS['شهادة حفظ القرآن الكريم'].body_text,
    course_or_competition: 'حفظ المقرر القرآني المعتمد',
    reason: 'اجتياز التقييم الدوري بتفوق وإتقان',
    score: '98%',
    grade: 'ممتاز',
    show_score: true,
    issue_date: new Date().toISOString().slice(0, 10),
    teacher_name: bundle?.teachers[0]?.full_name || 'الشيخ أحمد محمود النجار',
    examiner_name: 'الشيخ طارق عادل الشاذلي',
    director_name: initialSettings?.director_name || initialCenter?.director_name || 'أ. عبد الرحمن محمد السعيد',
    include_stamp: true,
    serial_number: generateSerialNumber(),
    styleOverrides: {},
  }));

  const activeCenter = useMemo(
    () => bundle?.centers.find((c) => c.id === (form.center_id || defaultCenterId)),
    [bundle?.centers, form.center_id, defaultCenterId]
  );

  const activeCenterSettings = useMemo(
    () => bundle?.settings.find((s) => s.center_id === (form.center_id || defaultCenterId)),
    [bundle?.settings, form.center_id, defaultCenterId]
  );

  // Sync center defaults cleanly when center changes on a fresh draft
  useEffect(() => {
    if (!bundle || form.id) return;
    const ctr = bundle.centers.find((c) => c.id === (form.center_id || defaultCenterId));
    const stg = bundle.settings.find((s) => s.center_id === (form.center_id || defaultCenterId));
    if (!ctr && !stg) return;
    setForm((prev) => ({
      ...prev,
      center_id: ctr?.id || prev.center_id || defaultCenterId,
      center_name: resolveCenterDisplayName(ctr, stg),
      director_name: stg?.director_name || ctr?.director_name || prev.director_name,
    }));
  }, [bundle, defaultCenterId, form.center_id, form.id]);

  // Helper to build auto-populated fields from any student record
  const buildDraftPatchFromStudent = useCallback(
    (student: Student) => {
      if (!bundle) return {};
      const ctr = bundle.centers.find((c) => c.id === student.center_id);
      const stg = bundle.settings.find((s) => s.center_id === student.center_id);
      const tch = bundle.teachers.find((t) => t.id === student.teacher_id);
      const latestResult = bundle.exam_results
        .filter((er) => er.student_id === student.id)
        .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))[0];
      const latestExam = latestResult ? bundle.exams.find((e) => e.id === latestResult.exam_id) : null;

      return {
        student_id: student.id,
        center_id: student.center_id,
        recipient_name: student.full_name,
        center_name: resolveCenterDisplayName(ctr, stg),
        teacher_name: tch?.full_name || '',
        examiner_name: latestExam?.examiner_name || '',
        director_name: stg?.director_name || ctr?.director_name || '',
        score: latestResult ? `${latestResult.percentage}%` : '',
        grade: latestResult ? latestResult.grade : '',
        course_or_competition: latestExam?.name || '',
      };
    },
    [bundle]
  );

  // Consume deep-linked student(s) launched from StudentsModule ("إصدار شهادة للطالب" / batch)
  useEffect(() => {
    if (!bundle || pendingCertificateStudentIds.length === 0) return;

    if (pendingCertificateStudentIds.length === 1) {
      const st = bundle.students.find((s) => s.id === pendingCertificateStudentIds[0]);
      if (st) {
        const patch = buildDraftPatchFromStudent(st);
        setStudioMode('single');
        setEditorTab('data');
        setForm((prev) => ({
          ...prev,
          id: '',
          serial_number: generateSerialNumber(),
          ...patch,
          course_or_competition: patch.course_or_competition || prev.course_or_competition,
          score: patch.score || prev.score,
          grade: patch.grade || prev.grade,
        }));
        notifyToast(`تم تجهيز شهادة للطالب: ${st.full_name}`, 'info');
      }
    } else {
      const validIds = pendingCertificateStudentIds.filter((id) => bundle.students.some((s) => s.id === id));
      if (validIds.length > 0) {
        setStudioMode('batch');
        setEditorTab('batch');
        setSelectedBatchStudentIds(validIds);
        setPreviewStudentId(validIds[0]);
        const firstStudent = bundle.students.find((s) => s.id === validIds[0]);
        if (firstStudent) {
          const patch = buildDraftPatchFromStudent(firstStudent);
          setForm((prev) => ({
            ...prev,
            id: '',
            ...patch,
            course_or_competition: patch.course_or_competition || prev.course_or_competition,
          }));
        }
        notifyToast(`تم تحديد ${validIds.length} طلاب للإصدار الجماعي`, 'info');
      }
    }

    clearPendingCertificateStudents();
  }, [
    bundle,
    pendingCertificateStudentIds,
    clearPendingCertificateStudents,
    buildDraftPatchFromStudent,
    notifyToast,
  ]);

  const effectiveStyle = useMemo(
    () => resolveEffectiveStyleConfig(form.template_id, activeCenterSettings, form.styleOverrides),
    [form.template_id, activeCenterSettings, form.styleOverrides]
  );

  // Preview overrides recipient when previewing a specific batch student
  const previewStudent = useMemo(
    () => (studioMode === 'batch' && previewStudentId ? bundle?.students.find((s) => s.id === previewStudentId) : null),
    [studioMode, previewStudentId, bundle?.students]
  );

  const previewDraft = useMemo<CertificateDraft>(() => {
    if (!previewStudent || !bundle) return form;
    const patch = buildDraftPatchFromStudent(previewStudent);
    return {
      ...form,
      ...patch,
      course_or_competition: form.course_or_competition || patch.course_or_competition || '',
      score: form.show_score ? patch.score || form.score : '',
      grade: form.show_score ? patch.grade || form.grade : '',
    };
  }, [form, previewStudent, bundle, buildDraftPatchFromStudent]);

  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  // IMPORTANT SECURITY RULE: Never include National ID inside QR code!
  useEffect(() => {
    const qrPayload = JSON.stringify({
      platform: 'ITQAN',
      serial: previewDraft.serial_number,
      recipient: previewDraft.recipient_name,
      center: previewDraft.center_name,
      title: previewDraft.title,
      date: previewDraft.issue_date,
    });
    QRCode.toDataURL(qrPayload, { width: 180, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [
    previewDraft.serial_number,
    previewDraft.recipient_name,
    previewDraft.center_name,
    previewDraft.title,
    previewDraft.issue_date,
  ]);

  const certificates = useMemo(() => {
    if (!bundle) return [];
    return bundle.certificates.filter((c) => selectedCenterFilter === 'all' || c.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);
  const [confirmDeleteCert, setConfirmDeleteCert] = useState<Certificate | null>(null);
  const [deletingCert, setDeletingCert] = useState(false);

  const batchFilteredStudents = useMemo(() => {
    if (!bundle) return [];
    return bundle.students.filter((s) => {
      if (selectedCenterFilter !== 'all' && s.center_id !== selectedCenterFilter) return false;
      if (batchCircleFilter !== 'all' && s.circle_id !== batchCircleFilter) return false;
      if (batchSearch.trim()) {
        return arabicIncludes(s.full_name, batchSearch) || arabicIncludes(s.school_grade, batchSearch);
      }
      return true;
    });
  }, [bundle, selectedCenterFilter, batchCircleFilter, batchSearch]);

  if (!bundle) return null;

  const savedTemplates = activeCenterSettings?.certificate_templates || [];

  const handleTypeChange = (nextType: CertificateType) => {
    const defaults = CERTIFICATE_TYPE_DEFAULTS[nextType];
    setForm((prev) => ({
      ...prev,
      type: nextType,
      title: defaults.title,
      body_text: defaults.body_text,
      show_score: defaults.showScoreByDefault,
    }));
  };

  const handleSelectTemplatePreset = (templateId: CertificateTemplateId) => {
    const preset = CERTIFICATE_TEMPLATE_PRESETS.find((t) => t.id === templateId) || CERTIFICATE_TEMPLATE_PRESETS[0];
    setForm((prev) => ({
      ...prev,
      template_id: templateId,
      styleOverrides: {
        ...prev.styleOverrides,
        primary_color: preset.primary_color,
        accent_color: preset.accent_color,
        bg_color: preset.bg_color,
        text_color: preset.text_color,
        font_family: preset.font_family,
      },
    }));
  };

  const handleApplySavedTemplate = (tpl: SavedCertificateTemplate) => {
    setForm((prev) => ({
      ...prev,
      type: tpl.type,
      template_id: tpl.template_id,
      title: tpl.title,
      body_text: tpl.body_text,
      course_or_competition: tpl.course_or_competition || prev.course_or_competition,
      include_stamp: tpl.include_stamp,
      styleOverrides: { ...tpl.style_config },
    }));
    notifyToast(`تم تطبيق القالب: ${tpl.name}`, 'info');
  };

  const handleSaveCustomTemplate = async () => {
    const cleanName = newTemplateName.trim() || `${form.type} — ${form.title.slice(0, 22)}`;
    const centerId = form.center_id || defaultCenterId;
    const currentSettings: CenterSettings = activeCenterSettings || {
      center_id: centerId,
      work_days: ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'],
      default_start_time: '16:00',
      default_end_time: '18:00',
      absence_alert_threshold: 3,
      passing_score: 60,
      grading_scale: [],
      default_certificate_template: form.template_id,
      report_header: `إتقان — ${activeCenter?.name || 'المركز'}`,
      hijri_offset: 0,
      center_display_name: form.center_name,
      director_name: form.director_name,
      logo_data_url: '',
      logo_deleted: 0,
      logo_position: effectiveStyle.logo_position,
      logo_size: effectiveStyle.logo_size,
      stamp_label: effectiveStyle.stamp_label,
      signature_data_url: effectiveStyle.signature_data_url,
      certificate_templates: [],
    };

    const nextTemplate: SavedCertificateTemplate = {
      id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
      name: cleanName,
      type: form.type,
      template_id: form.template_id,
      title: form.title,
      body_text: form.body_text,
      course_or_competition: form.course_or_competition,
      include_stamp: form.include_stamp,
      style_config: {
        primary_color: effectiveStyle.primary_color,
        accent_color: effectiveStyle.accent_color,
        bg_color: effectiveStyle.bg_color,
        text_color: effectiveStyle.text_color,
        font_family: effectiveStyle.font_family,
        logo_position: effectiveStyle.logo_position,
        logo_size: effectiveStyle.logo_size,
        stamp_label: effectiveStyle.stamp_label,
      },
      updated_at: new Date().toISOString(),
    };

    const updatedTemplates = [nextTemplate, ...(currentSettings.certificate_templates || [])];

    await mutateRecord('center_settings', 'upsert', {
      ...currentSettings,
      center_id: centerId,
      default_certificate_template: form.template_id,
      logo_position: effectiveStyle.logo_position,
      logo_size: effectiveStyle.logo_size,
      stamp_label: effectiveStyle.stamp_label,
      certificate_templates: updatedTemplates,
    } as unknown as Record<string, unknown>);

    setNewTemplateName('');
    notifyToast(`تم حفظ القالب «${cleanName}» للاستخدام المستقبلي`);
  };

  const handleDeleteSavedTemplate = async (templateId: string) => {
    if (!activeCenterSettings) return;
    await mutateRecord('center_settings', 'upsert', {
      ...activeCenterSettings,
      certificate_templates: (activeCenterSettings.certificate_templates || []).filter((t) => t.id !== templateId),
    } as unknown as Record<string, unknown>);
    notifyToast('تم حذف القالب المحفوظ', 'info');
  };

  const loadExistingCertificate = (cert: Certificate) => {
    setStudioMode('single');
    setForm({
      id: cert.id,
      center_id: cert.center_id,
      student_id: cert.student_id || '',
      type: cert.type,
      template_id: cert.template_id,
      recipient_name: cert.recipient_name,
      center_name: cert.center_name,
      title: cert.title,
      body_text: cert.body_text,
      course_or_competition: cert.course_or_competition || '',
      reason: cert.reason,
      score: cert.score || '',
      grade: cert.grade || '',
      show_score: Boolean(cert.score || cert.grade),
      issue_date: cert.issue_date,
      teacher_name: cert.teacher_name,
      examiner_name: cert.examiner_name,
      director_name: cert.director_name,
      include_stamp: Boolean(cert.include_stamp),
      serial_number: cert.serial_number,
      styleOverrides: cert.style_config || {},
    });
  };

  // High-DPI A4 Landscape Canvas Renderer (2970 x 2100 = exact 297:210mm proportion)
  const renderCertificateCanvas = async (
    draft: CertificateDraft,
    style: CertificateStyleConfig
  ): Promise<HTMLCanvasElement> => {
    if (typeof document !== 'undefined' && 'fonts' in document) {
      try {
        await document.fonts.ready;
      } catch {
        // ignore font wait fallback
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = 2970;
    canvas.height = 2100;
    const ctx = canvas.getContext('2d')!;

    const fontStack =
      style.font_family === 'Cairo'
        ? 'Cairo, sans-serif'
        : 'Amiri, Cairo, serif';

    // 1. Ivory / Theme Background
    ctx.fillStyle = style.bg_color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle Islamic radial ambient sheen in center
    const grad = ctx.createRadialGradient(
      canvas.width / 2,
      canvas.height / 2,
      120,
      canvas.width / 2,
      canvas.height / 2,
      1350
    );
    grad.addColorStop(0, `${style.accent_color}0D`);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 2. Architectural Islamic Double Frame
    ctx.strokeStyle = style.primary_color;
    ctx.lineWidth = 22;
    ctx.strokeRect(58, 58, canvas.width - 116, canvas.height - 116);

    ctx.strokeStyle = style.accent_color;
    ctx.lineWidth = 5;
    ctx.strokeRect(92, 92, canvas.width - 184, canvas.height - 184);

    ctx.save();
    ctx.setLineDash([12, 10]);
    ctx.strokeStyle = `${style.primary_color}55`;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(114, 114, canvas.width - 228, canvas.height - 228);
    ctx.restore();

    // 4 Corner Islamic Rosettes
    drawIslamicCornerOrnament(ctx, 134, 134, 48, style.primary_color, style.accent_color);
    drawIslamicCornerOrnament(ctx, canvas.width - 134, 134, 48, style.primary_color, style.accent_color);
    drawIslamicCornerOrnament(ctx, 134, canvas.height - 134, 48, style.primary_color, style.accent_color);
    drawIslamicCornerOrnament(ctx, canvas.width - 134, canvas.height - 134, 48, style.primary_color, style.accent_color);

    // 3. Center Logo (mandatory visual centerpiece when not deleted)
    const [logoImg, sigImg, qrImg] = await Promise.all([
      style.logo_deleted === 1 ? Promise.resolve(null) : loadImageSafe(style.logo_data_url || ''),
      loadImageSafe(style.signature_data_url || ''),
      (async () => {
        const qrPayload = JSON.stringify({
          platform: 'ITQAN',
          serial: draft.serial_number,
          recipient: draft.recipient_name,
          center: draft.center_name,
          title: draft.title,
          date: draft.issue_date,
        });
        try {
          const url = await QRCode.toDataURL(qrPayload, { width: 240, margin: 1 });
          return await loadImageSafe(url);
        } catch {
          return null;
        }
      })(),
    ]);

    const logoTargetHeight = logoSizeToCanvasPx(style.logo_size);
    let headerTextStartY = 235;
    let isCompactCanvasVertical = false;

    if (logoImg) {
      const aspect = (logoImg.naturalWidth || 1) / (logoImg.naturalHeight || 1);
      const drawH = logoTargetHeight;
      const maxDrawW = style.logo_position === 'top-center' ? 760 : 620;
      const drawW = Math.min(maxDrawW, Math.round(drawH * aspect));

      if (style.logo_position === 'top-center') {
        const lx = (canvas.width - drawW) / 2;
        const ly = drawH > 260 ? 134 : 150;
        ctx.drawImage(logoImg, lx, ly, drawW, drawH);
        headerTextStartY = ly + drawH + (drawH > 260 ? 42 : 54);
        isCompactCanvasVertical = drawH > 260;
      } else if (style.logo_position === 'top-right') {
        const lx = canvas.width - 210 - drawW;
        const ly = 152;
        ctx.drawImage(logoImg, lx, ly, drawW, drawH);
        headerTextStartY = 240;
      } else {
        const lx = 210;
        const ly = 152;
        ctx.drawImage(logoImg, lx, ly, drawW, drawH);
        headerTextStartY = 240;
      }
    }

    // 4. Header: Bismillah + Center Full Official Name
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';

    ctx.fillStyle = style.accent_color;
    ctx.font = `700 34px ${fontStack}`;
    ctx.fillText('بسم الله الرحمن الرحيم', canvas.width / 2, headerTextStartY);

    ctx.fillStyle = style.primary_color;
    ctx.font = `700 44px ${fontStack}`;
    ctx.fillText(draft.center_name, canvas.width / 2, headerTextStartY + (isCompactCanvasVertical ? 58 : 66));

    // Ornamental divider line with center diamond
    const divY = headerTextStartY + (isCompactCanvasVertical ? 94 : 104);
    ctx.strokeStyle = `${style.accent_color}99`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2 - 420, divY);
    ctx.lineTo(canvas.width / 2 - 28, divY);
    ctx.moveTo(canvas.width / 2 + 28, divY);
    ctx.lineTo(canvas.width / 2 + 420, divY);
    ctx.stroke();

    ctx.fillStyle = style.accent_color;
    ctx.save();
    ctx.translate(canvas.width / 2, divY);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-10, -10, 20, 20);
    ctx.restore();

    // 5. Certificate Title & Type Badge
    const titleY = divY + (isCompactCanvasVertical ? 90 : 115);
    ctx.fillStyle = style.primary_color;
    ctx.font = `700 ${isCompactCanvasVertical ? 84 : 94}px ${fontStack}`;
    ctx.fillText(draft.title, canvas.width / 2, titleY);

    ctx.fillStyle = style.accent_color;
    ctx.font = `700 34px ${fontStack}`;
    ctx.fillText(`« ${draft.type} »`, canvas.width / 2, titleY + (isCompactCanvasVertical ? 54 : 60));

    // 6. Student Name Plaque
    const introY = titleY + (isCompactCanvasVertical ? 108 : 140);
    ctx.fillStyle = style.text_color;
    ctx.font = `500 38px Cairo, sans-serif`;
    ctx.fillText('تُمنح هذه الشهادة بكل فخر واعتزاز إلى الطالب / الطالبة:', canvas.width / 2, introY);

    const nameY = introY + (isCompactCanvasVertical ? 84 : 95);
    ctx.fillStyle = style.primary_color;
    ctx.font = `700 ${isCompactCanvasVertical ? 76 : 84}px ${fontStack}`;
    ctx.fillText(draft.recipient_name, canvas.width / 2, nameY);

    // Underline below recipient name
    const nameWidth = Math.min(1400, Math.max(580, ctx.measureText(draft.recipient_name).width + 120));
    ctx.strokeStyle = `${style.accent_color}AA`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2 - nameWidth / 2, nameY + 24);
    ctx.lineTo(canvas.width / 2 + nameWidth / 2, nameY + 24);
    ctx.stroke();

    // 7. Honor Body Text & Course/Competition + Score
    ctx.fillStyle = style.text_color;
    ctx.font = `500 38px Cairo, sans-serif`;
    const afterBodyY = drawWrappedCenteredText(
      ctx,
      draft.body_text,
      canvas.width / 2,
      nameY + (isCompactCanvasVertical ? 82 : 100),
      2080,
      isCompactCanvasVertical ? 52 : 58,
      3
    );

    const highlightParts: string[] = [];
    if (draft.course_or_competition?.trim()) highlightParts.push(draft.course_or_competition.trim());
    if (draft.reason?.trim()) highlightParts.push(draft.reason.trim());
    if (draft.show_score && draft.score?.trim()) highlightParts.push(`النتيجة: ${draft.score.trim()}`);
    if (draft.show_score && draft.grade?.trim()) highlightParts.push(`التقدير: ${draft.grade.trim()}`);

    if (highlightParts.length > 0) {
      ctx.fillStyle = style.accent_color;
      ctx.font = `700 36px Cairo, sans-serif`;
      drawWrappedCenteredText(
        ctx,
        highlightParts.join('  ·  '),
        canvas.width / 2,
        afterBodyY + 34,
        2150,
        50,
        2
      );
    }

    // 8. Signatures Row + Uploaded Signature + Ornamental Center Stamp
    const sigTopY = 1690;
    const cols = [
      { label: 'المحفظ / المشرف', value: draft.teacher_name || '—', x: 2320 },
      { label: 'رئيس لجنة التقييم', value: draft.examiner_name || '—', x: 1485 },
      { label: 'مدير المركز / المسؤول', value: draft.director_name || '—', x: 650 },
    ];

    cols.forEach((col, idx) => {
      ctx.textAlign = 'center';
      ctx.fillStyle = style.primary_color;
      ctx.font = `700 32px Cairo, sans-serif`;
      ctx.fillText(col.label, col.x, sigTopY);

      if (idx === 2 && sigImg) {
        const aspect = (sigImg.naturalWidth || 1) / (sigImg.naturalHeight || 1);
        const sH = 84;
        const sW = Math.min(260, Math.round(sH * aspect));
        ctx.drawImage(sigImg, col.x - sW / 2, sigTopY + 14, sW, sH);
      }

      // Signature line
      ctx.strokeStyle = `${style.accent_color}99`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(col.x - 190, sigTopY + 104);
      ctx.lineTo(col.x + 190, sigTopY + 104);
      ctx.stroke();

      ctx.fillStyle = style.text_color;
      ctx.font = `600 30px Cairo, sans-serif`;
      ctx.fillText(col.value, col.x, sigTopY + 148);
    });

    // Center Ornamental Stamp
    if (draft.include_stamp) {
      const stampX = 330;
      const stampY = 1715;
      ctx.save();
      ctx.strokeStyle = style.primary_color;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(stampX, stampY, 108, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = style.accent_color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(stampX, stampY, 94, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = style.primary_color;
      ctx.textAlign = 'center';
      ctx.font = `700 24px Cairo, sans-serif`;
      ctx.fillText('الختم الرسمي', stampX, stampY - 12);
      ctx.font = `700 22px Cairo, sans-serif`;
      const stampText = (style.stamp_label || 'ختم المركز').slice(0, 22);
      ctx.fillText(stampText, stampX, stampY + 26);
      ctx.restore();
    }

    // 9. Footer Bar: Serial, Issue Date, QR Code
    if (qrImg) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(160, 1780, 166, 166);
      ctx.strokeStyle = `${style.accent_color}88`;
      ctx.lineWidth = 2;
      ctx.strokeRect(160, 1780, 166, 166);
      ctx.drawImage(qrImg, 169, 1789, 148, 148);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = style.text_color;
    ctx.font = `600 28px Cairo, sans-serif`;
    ctx.fillText(
      `الرقم التسلسلي: ${draft.serial_number}   |   تاريخ الإصدار: ${draft.issue_date}`,
      canvas.width - 170,
      1928
    );

    return canvas;
  };

  const buildPdfBlobFromCanvas = (canvas: HTMLCanvasElement): jsPDF => {
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [297, 210] });
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 297, 210, undefined, 'FAST');
    return pdf;
  };

  const handleDownloadPng = async () => {
    const canvas = await renderCertificateCanvas(previewDraft, effectiveStyle);
    canvas.toBlob((blob) => {
      if (blob) triggerBlobDownload(blob, `شهادة_${previewDraft.recipient_name}_${previewDraft.serial_number}.png`);
    }, 'image/png');
  };

  const handleDownloadPdf = async () => {
    const canvas = await renderCertificateCanvas(previewDraft, effectiveStyle);
    const pdf = buildPdfBlobFromCanvas(canvas);
    pdf.save(`شهادة_${previewDraft.recipient_name}_${previewDraft.serial_number}.pdf`);
  };

  const handlePrintA4Landscape = () => {
    const cleanup = () => {
      document.body.classList.remove('printing-certificate');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    document.body.classList.add('printing-certificate');
    window.print();
    setTimeout(cleanup, 1500);
  };

  const buildCertificatePayload = (
    draft: CertificateDraft,
    style: CertificateStyleConfig,
    existingId = ''
  ) => ({
    id: existingId || `crt-${crypto.randomUUID().slice(0, 8)}`,
    center_id: draft.center_id || defaultCenterId,
    student_id: draft.student_id || null,
    serial_number: draft.serial_number,
    type: draft.type,
    template_id: draft.template_id,
    recipient_name: draft.recipient_name,
    center_name: draft.center_name,
    title: draft.title,
    body_text: draft.body_text,
    course_or_competition: draft.course_or_competition,
    reason: draft.reason,
    score: draft.show_score ? draft.score : '',
    grade: draft.show_score ? draft.grade : '',
    issue_date: draft.issue_date,
    teacher_name: draft.teacher_name,
    examiner_name: draft.examiner_name,
    director_name: draft.director_name,
    include_stamp: draft.include_stamp ? 1 : 0,
    style_config: style,
  });

  const handleSaveCertificate = async () => {
    const payload = buildCertificatePayload(form, effectiveStyle, form.id);
    await mutateRecord('certificates', 'upsert', payload);
    setForm((prev) => ({ ...prev, id: payload.id }));
    notifyToast('تم اعتماد وحفظ الشهادة في سجل المركز بنجاح');
  };

  const handleBatchIssue = async (exportPdfs: boolean) => {
    const students = bundle.students.filter((s) => selectedBatchStudentIds.includes(s.id));
    if (students.length === 0) {
      notifyToast('يرجى تحديد طالب واحد على الأقل للإصدار الجماعي', 'warning');
      return;
    }

    setIsExportingBatch(true);
    try {
      for (let i = 0; i < students.length; i++) {
        const st = students[i];
        setBatchProgressText(`جاري معالجة (${i + 1} / ${students.length}): ${st.full_name}`);
        const patch = buildDraftPatchFromStudent(st);
        const stSettings = bundle.settings.find((s) => s.center_id === st.center_id);
        const stStyle = resolveEffectiveStyleConfig(form.template_id, stSettings, form.styleOverrides);

        const stDraft: CertificateDraft = {
          ...form,
          ...patch,
          id: `crt-${crypto.randomUUID().slice(0, 8)}`,
          serial_number: generateSerialNumber(i * 17 + 3),
          course_or_competition: form.course_or_competition || patch.course_or_competition || '',
          score: form.show_score ? patch.score || form.score : '',
          grade: form.show_score ? patch.grade || form.grade : '',
        };

        await mutateRecord('certificates', 'upsert', buildCertificatePayload(stDraft, stStyle, stDraft.id));

        if (exportPdfs) {
          const canvas = await renderCertificateCanvas(stDraft, stStyle);
          const pdf = buildPdfBlobFromCanvas(canvas);
          const safeName = st.full_name.replace(/[\\/:*?"<>|]/g, '_');
          pdf.save(`شهادة_${safeName}_${stDraft.serial_number}.pdf`);
          await new Promise((r) => setTimeout(r, 220));
        }
      }

      notifyToast(
        exportPdfs
          ? `تم إصدار ${students.length} شهادات وتنزيل ملف PDF مستقل لكل طالب`
          : `تم إصدار وحفظ ${students.length} شهادات جماعية بنجاح`
      );
    } finally {
      setIsExportingBatch(false);
      setBatchProgressText('');
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: previewDraft.title,
          text: `${previewDraft.title} — ${previewDraft.recipient_name} (${previewDraft.center_name}) · الرقم التسلسلي: ${previewDraft.serial_number}`,
        });
      } catch {
        // cancelled
      }
    } else {
      await navigator.clipboard?.writeText(
        `${previewDraft.title} — ${previewDraft.recipient_name} · الرقم التسلسلي: ${previewDraft.serial_number}`
      );
      notifyToast('تم نسخ بيانات الشهادة للمشاركة', 'info');
    }
  };

  const toggleBatchStudent = (id: string) => {
    setSelectedBatchStudentIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (!prev.includes(id)) setPreviewStudentId(id);
      return next;
    });
  };

  const toggleSelectAllFilteredBatch = () => {
    const allSelected =
      batchFilteredStudents.length > 0 &&
      batchFilteredStudents.every((s) => selectedBatchStudentIds.includes(s.id));
    if (allSelected) {
      const filteredSet = new Set(batchFilteredStudents.map((s) => s.id));
      setSelectedBatchStudentIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const merged = Array.from(
        new Set([...selectedBatchStudentIds, ...batchFilteredStudents.map((s) => s.id)])
      );
      setSelectedBatchStudentIds(merged);
      if (batchFilteredStudents[0]) setPreviewStudentId(batchFilteredStudents[0].id);
    }
  };

  const logoJustify =
    effectiveStyle.logo_position === 'top-right'
      ? 'justify-start'
      : effectiveStyle.logo_position === 'top-left'
      ? 'justify-end'
      : 'justify-center';

  const clampedLogoSize = clampLogoSizePx(effectiveStyle.logo_size);
  const logoPreviewHeightCqw = logoSizeToPreviewCqw(clampedLogoSize);
  const isLargePreviewLogo = clampedLogoSize >= 320 && effectiveStyle.logo_position === 'top-center';
  const [studioLogoSizeInput, setStudioLogoSizeInput] = useState<string>(() => String(clampedLogoSize));

  useEffect(() => {
    setStudioLogoSizeInput(String(clampedLogoSize));
  }, [clampedLogoSize]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="استوديو الشهادات الإلكترونية — A4 أفقي"
        subtitle="تصميم إسلامي عصري بمقاس 297×210 مم · شعار المركز التلقائي · إصدار فردي وجماعي بملفات PDF مستقلة"
        actions={
          <div className="flex flex-wrap gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <FileImage className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
              <span>تصدير PNG</span>
            </button>
            <button
              type="button"
              data-testid="export-certificate-pdf-btn"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-4 h-4 text-[#C5A059]" />
              <span>تصدير PDF (A4 أفقي)</span>
            </button>
            <button
              type="button"
              onClick={handlePrintA4Landscape}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة A4</span>
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Share2 className="w-4 h-4" />
              <span>مشاركة</span>
            </button>
            {canIssue && studioMode === 'single' && (
              <button
                type="button"
                data-testid="save-certificate-btn"
                onClick={handleSaveCertificate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#064E3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053d2e]"
              >
                <Save className="w-4 h-4" />
                <span>اعتماد وحفظ الشهادة</span>
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Editor Controls & Template / Batch Management */}
        {canIssue && (
          <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 no-print">
            {/* Mode Switcher + Sub-tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setStudioMode('single');
                    if (editorTab === 'batch') setEditorTab('data');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
                    studioMode === 'single'
                      ? 'bg-[#064E3B] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>إصدار فردي</span>
                </button>
                <button
                  type="button"
                  data-testid="batch-mode-toggle-btn"
                  onClick={() => {
                    setStudioMode('batch');
                    setEditorTab('batch');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
                    studioMode === 'batch'
                      ? 'bg-[#064E3B] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>إصدار جماعي ({selectedBatchStudentIds.length})</span>
                </button>
              </div>

              {canManageTemplates && (
                <button
                  type="button"
                  onClick={() => openSettingsTab('center')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#064E3B] dark:text-emerald-400 hover:underline"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>إدارة شعار المركز</span>
                </button>
              )}
            </div>

            {/* Panel Tabs */}
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setEditorTab('data')}
                className={`rounded-xl py-2 font-semibold border ${
                  editorTab === 'data'
                    ? 'border-[#064E3B] bg-[#064E3B]/10 text-[#064E3B] dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                بيانات الشهادة
              </button>
              <button
                type="button"
                data-testid="templates-tab-btn"
                onClick={() => setEditorTab('templates')}
                className={`rounded-xl py-2 font-semibold border ${
                  editorTab === 'templates'
                    ? 'border-[#064E3B] bg-[#064E3B]/10 text-[#064E3B] dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                القوالب والتصميم
              </button>
              <button
                type="button"
                onClick={() => {
                  setStudioMode('batch');
                  setEditorTab('batch');
                }}
                className={`rounded-xl py-2 font-semibold border ${
                  editorTab === 'batch'
                    ? 'border-[#064E3B] bg-[#064E3B]/10 text-[#064E3B] dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                الإصدار الجماعي
              </button>
            </div>

            {/* TAB 1: Certificate Data */}
            {editorTab === 'data' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">نوع الشهادة</label>
                  <select
                    value={form.type}
                    onChange={(e) => handleTypeChange(e.target.value as CertificateType)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  >
                    {ALL_CERTIFICATE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">تعبئة تلقائية من طالب</label>
                  <select
                    value={form.student_id}
                    onChange={(e) => {
                      const st = bundle.students.find((s) => s.id === e.target.value);
                      if (st) {
                        const patch = buildDraftPatchFromStudent(st);
                        setForm((prev) => ({
                          ...prev,
                          ...patch,
                          course_or_competition: patch.course_or_competition || prev.course_or_competition,
                          score: patch.score || prev.score,
                          grade: patch.grade || prev.grade,
                        }));
                      }
                    }}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  >
                    <option value="">اختر طالبًا للتعبئة الفورية</option>
                    {bundle.students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">اسم الطالب رباعيًا</label>
                  <input
                    value={form.recipient_name}
                    onChange={(e) => setForm({ ...form, recipient_name: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm font-semibold"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">اسم المركز في الشهادة</label>
                  <input
                    value={form.center_name}
                    onChange={(e) => setForm({ ...form, center_name: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">عنوان الشهادة</label>
                  <input
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">نص التكريم أو الإنجاز</label>
                  <textarea
                    rows={3}
                    value={form.body_text}
                    onChange={(e) => setForm({ ...form, body_text: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs leading-relaxed"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">اسم الدورة أو المسابقة / المقرر</label>
                  <input
                    value={form.course_or_competition}
                    placeholder={CERTIFICATE_TYPE_DEFAULTS[form.type]?.course_placeholder}
                    onChange={(e) => setForm({ ...form, course_or_competition: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">سبب التكريم المختصر</label>
                  <input
                    value={form.reason}
                    onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>

                <div className="sm:col-span-2 flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={form.show_score}
                      onChange={(e) => setForm({ ...form, show_score: e.target.checked })}
                      className="rounded border-slate-300 text-[#064E3B]"
                    />
                    <span>إظهار التقدير والنتيجة في الشهادة</span>
                  </label>
                </div>

                {form.show_score && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold mb-1">النتيجة / الدرجة</label>
                      <input
                        value={form.score}
                        onChange={(e) => setForm({ ...form, score: e.target.value })}
                        placeholder="98%"
                        className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">التقدير</label>
                      <input
                        value={form.grade}
                        onChange={(e) => setForm({ ...form, grade: e.target.value })}
                        placeholder="ممتاز"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-semibold mb-1">اسم المحفظ / المشرف</label>
                  <input
                    value={form.teacher_name}
                    onChange={(e) => setForm({ ...form, teacher_name: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">رئيس لجنة التقييم</label>
                  <input
                    value={form.examiner_name}
                    onChange={(e) => setForm({ ...form, examiner_name: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">اسم المدير أو المسؤول</label>
                  <input
                    value={form.director_name}
                    onChange={(e) => setForm({ ...form, director_name: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">تاريخ الإصدار</label>
                  <input
                    type="date"
                    value={form.issue_date}
                    onChange={(e) => setForm({ ...form, issue_date: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-xs cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={form.include_stamp}
                      onChange={(e) => setForm({ ...form, include_stamp: e.target.checked })}
                      className="rounded border-slate-300 text-[#064E3B]"
                    />
                    <span>تضمين ختم المركز الرسمي</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, id: '', serial_number: generateSerialNumber() }))}
                    className="text-[11px] font-semibold text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    توليد رقم تسلسلي جديد
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: Template & Visual Management */}
            {editorTab === 'templates' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold mb-2 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-[#C5A059]" />
                    <span>قوالب الهوية الإسلامية (A4 أفقي)</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {CERTIFICATE_TEMPLATE_PRESETS.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleSelectTemplatePreset(tpl.id)}
                        className={`rounded-xl border p-2.5 text-right transition-colors ${
                          form.template_id === tpl.id
                            ? 'border-[#064E3B] bg-[#064E3B]/10'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{tpl.name}</span>
                          <span className="flex gap-1">
                            <span className="w-3 h-3 rounded-full border border-black/10" style={{ backgroundColor: tpl.primary_color }} />
                            <span className="w-3 h-3 rounded-full border border-black/10" style={{ backgroundColor: tpl.accent_color }} />
                            <span className="w-3 h-3 rounded-full border border-black/10" style={{ backgroundColor: tpl.bg_color }} />
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 mt-0.5">{tpl.subtitle}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Colors & Font */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <Palette className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
                    <span>تخصيص الألوان والخط العربي</span>
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-600 dark:text-slate-400">الأخضر / الأساسي</span>
                      <input
                        type="color"
                        value={effectiveStyle.primary_color}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            styleOverrides: { ...prev.styleOverrides, primary_color: e.target.value },
                          }))
                        }
                        className="w-full h-8 rounded-lg cursor-pointer"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-600 dark:text-slate-400">الذهبي / الزخرفة</span>
                      <input
                        type="color"
                        value={effectiveStyle.accent_color}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            styleOverrides: { ...prev.styleOverrides, accent_color: e.target.value },
                          }))
                        }
                        className="w-full h-8 rounded-lg cursor-pointer"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block font-semibold text-slate-600 dark:text-slate-400">الخلفية العاجية</span>
                      <input
                        type="color"
                        value={effectiveStyle.bg_color}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            styleOverrides: { ...prev.styleOverrides, bg_color: e.target.value },
                          }))
                        }
                        className="w-full h-8 rounded-lg cursor-pointer"
                      />
                    </label>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold mb-1">الخط العربي للشهادة</label>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {(
                        [
                          { id: 'Amiri', label: 'الخط النسخي الأميري (كلاسيكي)' },
                          { id: 'Cairo', label: 'خط القاهرة الحديث (واضح)' },
                        ] as Array<{ id: CertificateFontFamily; label: string }>
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              styleOverrides: { ...prev.styleOverrides, font_family: f.id },
                            }))
                          }
                          className={`rounded-xl border py-2 px-2 font-semibold ${
                            effectiveStyle.font_family === f.id
                              ? 'border-[#064E3B] bg-[#064E3B] text-white'
                              : 'border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Logo Position & Size inside Template Studio */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold">
                      موضع وحجم شعار المركز ({MIN_LOGO_SIZE_PX} - {MAX_LOGO_SIZE_PX} بكسل)
                    </span>
                    <span className="font-mono-num text-[11px] font-bold text-[#064E3B] dark:text-emerald-400">
                      {clampedLogoSize} px
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    {(
                      [
                        { id: 'top-right', label: 'أعلى اليمين' },
                        { id: 'top-center', label: 'أعلى المنتصف' },
                        { id: 'top-left', label: 'أعلى اليسار' },
                      ] as Array<{ id: CertificateLogoPosition; label: string }>
                    ).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            styleOverrides: { ...prev.styleOverrides, logo_position: pos.id },
                          }))
                        }
                        className={`rounded-lg py-1.5 font-semibold border ${
                          effectiveStyle.logo_position === pos.id
                            ? 'border-[#064E3B] bg-[#064E3B] text-white'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: 'صغير (100)', value: 100 },
                      { label: 'متوسط (200)', value: 200 },
                      { label: 'كبير (350)', value: 350 },
                      { label: 'أقصى (500)', value: 500 },
                    ].map((sz) => (
                      <button
                        key={sz.value}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            styleOverrides: { ...prev.styleOverrides, logo_size: sz.value },
                          }))
                        }
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold border ${
                          clampedLogoSize === sz.value
                            ? 'border-[#C5A059] bg-[#C5A059]/20 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="range"
                      min={MIN_LOGO_SIZE_PX}
                      max={MAX_LOGO_SIZE_PX}
                      step={5}
                      data-testid="studio-logo-size-slider"
                      value={clampedLogoSize}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          styleOverrides: {
                            ...prev.styleOverrides,
                            logo_size: clampLogoSizePx(Number(e.target.value)),
                          },
                        }))
                      }
                      className="flex-1 accent-[#064E3B]"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <input
                        type="number"
                        min={MIN_LOGO_SIZE_PX}
                        max={MAX_LOGO_SIZE_PX}
                        step={5}
                        data-testid="studio-logo-size-input"
                        value={studioLogoSizeInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStudioLogoSizeInput(val);
                          const raw = Number(val);
                          if (val !== '' && Number.isFinite(raw) && raw >= MIN_LOGO_SIZE_PX && raw <= MAX_LOGO_SIZE_PX) {
                            setForm((prev) => ({
                              ...prev,
                              styleOverrides: {
                                ...prev.styleOverrides,
                                logo_size: Math.round(raw),
                              },
                            }));
                          }
                        }}
                        onBlur={() => {
                          const clamped = clampLogoSizePx(Number(studioLogoSizeInput));
                          setStudioLogoSizeInput(String(clamped));
                          setForm((prev) => ({
                            ...prev,
                            styleOverrides: {
                              ...prev.styleOverrides,
                              logo_size: clamped,
                            },
                          }));
                        }}
                        className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-center font-mono-num text-xs font-bold"
                      />
                      <span className="text-[11px] text-slate-500">px</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">نص ختم المركز</label>
                    <input
                      value={effectiveStyle.stamp_label}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          styleOverrides: { ...prev.styleOverrides, stamp_label: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {/* Save Custom Template to Center Settings */}
                {canManageTemplates && (
                  <div className="rounded-xl border border-[#C5A059]/40 bg-[#FAF8F2] dark:bg-slate-800/60 p-3.5 space-y-2.5">
                    <p className="text-xs font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
                      <BookmarkPlus className="w-4 h-4 text-[#C5A059]" />
                      <span>حفظ القالب الحالي للاستخدام المستقبلي</span>
                    </p>
                    <div className="flex gap-2">
                      <input
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        placeholder="اسم القالب (مثال: تكريم المسابقة السنوية)"
                        className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        data-testid="save-custom-template-btn"
                        onClick={handleSaveCustomTemplate}
                        className="rounded-xl bg-[#064E3B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#053d2e] shrink-0"
                      >
                        حفظ القالب
                      </button>
                    </div>

                    {savedTemplates.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5">
                        <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>القوالب المحفوظة ({savedTemplates.length}):</span>
                        </p>
                        <div className="space-y-1.5 max-h-36 overflow-y-auto">
                          {savedTemplates.map((tpl) => (
                            <div
                              key={tpl.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700"
                            >
                              <button
                                type="button"
                                onClick={() => handleApplySavedTemplate(tpl)}
                                className="text-right flex-1 min-w-0"
                              >
                                <p className="font-bold truncate text-slate-900 dark:text-white">{tpl.name}</p>
                                <p className="text-[10px] text-slate-500 truncate">{tpl.type}</p>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSavedTemplate(tpl.id)}
                                title="حذف القالب"
                                className="text-rose-600 p-1 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: Batch Issuance & Individual PDF Export */}
            {editorTab === 'batch' && (
              <div className="space-y-3">
                <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-3 text-xs text-emerald-900 dark:text-emerald-200">
                  اختر مجموعة من الطلاب لإصدار شهاداتهم دفعة واحدة، مع إمكانية تنزيل <strong>ملف PDF مستقل لكل شهادة</strong> باسم الطالب.
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder="بحث باسم الطالب..."
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                  <select
                    value={batchCircleFilter}
                    onChange={(e) => setBatchCircleFilter(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  >
                    <option value="all">جميع الحلقات</option>
                    {bundle.circles
                      .filter((c) => selectedCenterFilter === 'all' || c.center_id === selectedCenterFilter)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={toggleSelectAllFilteredBatch}
                    className="font-bold text-[#064E3B] dark:text-emerald-400 hover:underline"
                  >
                    تحديد / إلغاء تحديد الكل ({batchFilteredStudents.length})
                  </button>
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    المحدد: {selectedBatchStudentIds.length} طالب
                  </span>
                </div>

                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                  {batchFilteredStudents.map((st) => {
                    const checked = selectedBatchStudentIds.includes(st.id);
                    const circleName = bundle.circles.find((c) => c.id === st.circle_id)?.name || 'بدون حلقة';
                    return (
                      <div
                        key={st.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer ${
                          checked ? 'bg-emerald-50/60 dark:bg-emerald-950/25' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                        onClick={() => toggleBatchStudent(st.id)}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-[#064E3B] dark:text-emerald-400 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-white truncate">{st.full_name}</p>
                            <p className="text-[10px] text-slate-500 truncate">{circleName}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewStudentId(st.id);
                          }}
                          className="text-[11px] font-semibold text-[#C5A059] hover:underline shrink-0"
                        >
                          معاينة
                        </button>
                      </div>
                    );
                  })}
                  {batchFilteredStudents.length === 0 && (
                    <p className="p-4 text-center text-xs text-slate-500">لا يوجد طلاب مطابقون للتصفية</p>
                  )}
                </div>

                {batchProgressText && (
                  <p className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400">{batchProgressText}</p>
                )}

                <div className="grid grid-cols-1 gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="batch-issue-save-btn"
                    disabled={isExportingBatch || selectedBatchStudentIds.length === 0}
                    onClick={() => handleBatchIssue(false)}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#064E3B] py-2.5 text-xs font-bold text-[#064E3B] dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-45"
                  >
                    <Save className="w-4 h-4" />
                    <span>حفظ وإصدار الشهادات المحددة ({selectedBatchStudentIds.length})</span>
                  </button>
                  <button
                    type="button"
                    data-testid="batch-issue-pdf-btn"
                    disabled={isExportingBatch || selectedBatchStudentIds.length === 0}
                    onClick={() => handleBatchIssue(true)}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#064E3B] py-2.5 text-xs font-bold text-white hover:bg-[#053d2e] disabled:opacity-45"
                  >
                    <Download className="w-4 h-4 text-[#C5A059]" />
                    <span>إصدار وتصدير ملف PDF مستقل لكل شهادة ({selectedBatchStudentIds.length})</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Live A4 Landscape (297 x 210 mm) Islamic Certificate Preview */}
        <div className={canIssue ? 'xl:col-span-7 space-y-5' : 'xl:col-span-12 space-y-5'}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 no-print">
            <span>
              المعاينة الحية — مقاس <strong>A4 أفقي (297 × 210 مم)</strong>
              {studioMode === 'batch' && previewStudent ? ` · معاينة: ${previewStudent.full_name}` : ''}
            </span>
            <span className="font-mono-num">
              {effectiveStyle.logo_deleted === 1
                ? 'الشعار محذوف من إعدادات المدير'
                : 'الشعار مدمج تلقائيًا من إعدادات المركز'}
            </span>
          </div>

          <div
            id="certificate-a4-print-sheet"
            data-testid="certificate-a4-preview"
            dir="rtl"
            className="w-full aspect-[297/210] rounded-2xl shadow-lg relative overflow-hidden select-none"
            style={{
              backgroundColor: effectiveStyle.bg_color,
              color: effectiveStyle.text_color,
              fontFamily:
                effectiveStyle.font_family === 'Cairo'
                  ? "'Cairo', sans-serif"
                  : "'Amiri', 'Cairo', serif",
              containerType: 'inline-size',
              padding: '2.2cqw',
            }}
          >
            {/* Outer Primary Border + Inner Gold Filigree */}
            <div
              className="w-full h-full relative flex flex-col justify-between"
              style={{
                border: `0.6cqw solid ${effectiveStyle.primary_color}`,
                padding: '0.85cqw',
              }}
            >
              <div
                className="w-full h-full relative flex flex-col justify-between"
                style={{
                  border: `0.2cqw solid ${effectiveStyle.accent_color}`,
                  padding: isLargePreviewLogo ? '1.35cqw 3cqw' : '2cqw 3.2cqw',
                }}
              >
                {/* Dashed subtle inner frame */}
                <div
                  className="pointer-events-none absolute inset-[0.65cqw]"
                  style={{ border: `0.1cqw dashed ${effectiveStyle.primary_color}45` }}
                />

                {/* 4 Islamic Corner Rosettes */}
                <CornerOrnamentSvg
                  primary={effectiveStyle.primary_color}
                  accent={effectiveStyle.accent_color}
                  className="pointer-events-none absolute top-[0.3cqw] right-[0.3cqw] w-[3.8cqw] h-[3.8cqw]"
                />
                <CornerOrnamentSvg
                  primary={effectiveStyle.primary_color}
                  accent={effectiveStyle.accent_color}
                  className="pointer-events-none absolute top-[0.3cqw] left-[0.3cqw] w-[3.8cqw] h-[3.8cqw]"
                />
                <CornerOrnamentSvg
                  primary={effectiveStyle.primary_color}
                  accent={effectiveStyle.accent_color}
                  className="pointer-events-none absolute bottom-[0.3cqw] right-[0.3cqw] w-[3.8cqw] h-[3.8cqw]"
                />
                <CornerOrnamentSvg
                  primary={effectiveStyle.primary_color}
                  accent={effectiveStyle.accent_color}
                  className="pointer-events-none absolute bottom-[0.3cqw] left-[0.3cqw] w-[3.8cqw] h-[3.8cqw]"
                />

                {/* Header Row with Automatic Center Logo */}
                <div className={`relative z-10 ${isLargePreviewLogo ? 'space-y-[0.3cqw]' : 'space-y-[0.55cqw]'}`}>
                  {effectiveStyle.logo_deleted !== 1 && effectiveStyle.logo_data_url && (
                    <div className={`w-full flex ${logoJustify}`}>
                      <img
                        src={effectiveStyle.logo_data_url}
                        alt="شعار المركز"
                        data-testid="certificate-preview-logo"
                        style={{ height: logoPreviewHeightCqw, width: 'auto', maxWidth: '24cqw' }}
                        className="object-contain"
                      />
                    </div>
                  )}

                  <div className="text-center space-y-[0.25cqw]">
                    <p
                      className="font-bold"
                      style={{ color: effectiveStyle.accent_color, fontSize: '1.25cqw' }}
                    >
                      بسم الله الرحمن الرحيم
                    </p>
                    <p
                      className="font-bold leading-snug"
                      style={{ color: effectiveStyle.primary_color, fontSize: '1.55cqw' }}
                    >
                      {previewDraft.center_name}
                    </p>
                  </div>

                  {/* Ornamental Divider */}
                  <div className="flex items-center justify-center gap-[1cqw] pt-[0.2cqw]">
                    <span
                      className="h-[0.12cqw] w-[16cqw]"
                      style={{ backgroundColor: `${effectiveStyle.accent_color}99` }}
                    />
                    <span
                      className="w-[0.75cqw] h-[0.75cqw] rotate-45 inline-block"
                      style={{ backgroundColor: effectiveStyle.accent_color }}
                    />
                    <span
                      className="h-[0.12cqw] w-[16cqw]"
                      style={{ backgroundColor: `${effectiveStyle.accent_color}99` }}
                    />
                  </div>
                </div>

                {/* Center Body: Title + Student Name + Honor Text */}
                <div className={`relative z-10 text-center my-auto ${isLargePreviewLogo ? 'space-y-[0.45cqw]' : 'space-y-[0.7cqw]'}`}>
                  <div>
                    <h2
                      className="font-bold leading-tight"
                      style={{
                        color: effectiveStyle.primary_color,
                        fontSize: isLargePreviewLogo ? '2.8cqw' : '3.2cqw',
                      }}
                    >
                      {previewDraft.title}
                    </h2>
                    <p
                      className="font-bold mt-[0.25cqw]"
                      style={{ color: effectiveStyle.accent_color, fontSize: '1.2cqw' }}
                    >
                      « {previewDraft.type} »
                    </p>
                  </div>

                  <div className="space-y-[0.35cqw]">
                    <p
                      className="opacity-85"
                      style={{ fontFamily: "'Cairo', sans-serif", fontSize: '1.25cqw' }}
                    >
                      تُمنح هذه الشهادة بكل فخر واعتزاز إلى الطالب / الطالبة:
                    </p>
                    <p
                      className="font-bold inline-block px-[2.5cqw] pb-[0.3cqw]"
                      style={{
                        color: effectiveStyle.primary_color,
                        fontSize: '2.85cqw',
                        borderBottom: `0.15cqw solid ${effectiveStyle.accent_color}99`,
                      }}
                    >
                      {previewDraft.recipient_name}
                    </p>
                  </div>

                  <p
                    className="max-w-[78cqw] mx-auto leading-relaxed opacity-95"
                    style={{ fontFamily: "'Cairo', sans-serif", fontSize: '1.25cqw' }}
                  >
                    {previewDraft.body_text}
                  </p>

                  <p
                    className="font-bold"
                    style={{
                      color: effectiveStyle.accent_color,
                      fontFamily: "'Cairo', sans-serif",
                      fontSize: '1.25cqw',
                    }}
                  >
                    {[
                      previewDraft.course_or_competition,
                      previewDraft.reason,
                      previewDraft.show_score && previewDraft.score ? `النتيجة: ${previewDraft.score}` : '',
                      previewDraft.show_score && previewDraft.grade ? `التقدير: ${previewDraft.grade}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>

                {/* Signatures, Stamp & Footer Serial + QR */}
                <div className="relative z-10 space-y-[0.9cqw]">
                  <div
                    className="grid grid-cols-3 gap-[2cqw] text-center items-end"
                    style={{ fontFamily: "'Cairo', sans-serif" }}
                  >
                    <div>
                      <p className="font-bold" style={{ color: effectiveStyle.primary_color, fontSize: '1.1cqw' }}>
                        المحفظ / المشرف
                      </p>
                      <div
                        className="mx-auto mt-[1.4cqw] mb-[0.35cqw] w-[14cqw]"
                        style={{ borderBottom: `0.12cqw solid ${effectiveStyle.accent_color}88` }}
                      />
                      <p className="font-semibold opacity-85 truncate" style={{ fontSize: '1.05cqw' }}>
                        {previewDraft.teacher_name || '—'}
                      </p>
                    </div>

                    <div>
                      <p className="font-bold" style={{ color: effectiveStyle.primary_color, fontSize: '1.1cqw' }}>
                        رئيس لجنة التقييم
                      </p>
                      <div
                        className="mx-auto mt-[1.4cqw] mb-[0.35cqw] w-[14cqw]"
                        style={{ borderBottom: `0.12cqw solid ${effectiveStyle.accent_color}88` }}
                      />
                      <p className="font-semibold opacity-85 truncate" style={{ fontSize: '1.05cqw' }}>
                        {previewDraft.examiner_name || '—'}
                      </p>
                    </div>

                    <div>
                      <p className="font-bold" style={{ color: effectiveStyle.primary_color, fontSize: '1.1cqw' }}>
                        مدير المركز / المسؤول
                      </p>
                      <div className="h-[2.4cqw] flex items-center justify-center">
                        {effectiveStyle.signature_data_url && (
                          <img
                            src={effectiveStyle.signature_data_url}
                            alt="توقيع المدير"
                            className="h-[2.3cqw] object-contain"
                          />
                        )}
                      </div>
                      <div
                        className="mx-auto mb-[0.35cqw] w-[14cqw]"
                        style={{ borderBottom: `0.12cqw solid ${effectiveStyle.accent_color}88` }}
                      />
                      <p className="font-semibold opacity-85 truncate" style={{ fontSize: '1.05cqw' }}>
                        {previewDraft.director_name || '—'}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-between pt-[0.55cqw]"
                    style={{
                      borderTop: `0.1cqw solid ${effectiveStyle.accent_color}45`,
                      fontFamily: "'Cairo', sans-serif",
                    }}
                  >
                    <div className="text-right font-mono-num opacity-80" style={{ fontSize: '0.95cqw' }}>
                      <span>الرقم التسلسلي: {previewDraft.serial_number}</span>
                      <span className="mx-[0.8cqw]">|</span>
                      <span>تاريخ الإصدار: {previewDraft.issue_date}</span>
                    </div>

                    <div className="flex items-center gap-[1.1cqw]">
                      {previewDraft.include_stamp && (
                        <div
                          className="rounded-full flex flex-col items-center justify-center text-center font-bold leading-tight"
                          style={{
                            width: '5.2cqw',
                            height: '5.2cqw',
                            border: `0.2cqw solid ${effectiveStyle.primary_color}`,
                            boxShadow: `inset 0 0 0 0.12cqw ${effectiveStyle.accent_color}`,
                            color: effectiveStyle.primary_color,
                            fontSize: '0.72cqw',
                            padding: '0.4cqw',
                          }}
                        >
                          <span>الختم الرسمي</span>
                          <span className="truncate max-w-full" style={{ fontSize: '0.62cqw' }}>
                            {effectiveStyle.stamp_label}
                          </span>
                        </div>
                      )}
                      {qrDataUrl && (
                        <img
                          src={qrDataUrl}
                          alt="QR التحقق من الشهادة"
                          className="bg-white rounded"
                          style={{
                            width: '5.2cqw',
                            height: '5.2cqw',
                            padding: '0.25cqw',
                            border: `0.1cqw solid ${effectiveStyle.accent_color}66`,
                          }}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Issued Certificates Registry */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 no-print">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
              <Award className="w-4 h-4 text-[#C5A059]" />
              <span>سجل الشهادات الصادرة ({certificates.length})</span>
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {certificates.map((cert) => (
                <div
                  key={cert.id}
                  className="py-2 px-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-lg"
                >
                  <button
                    type="button"
                    onClick={() => loadExistingCertificate(cert)}
                    className="flex-1 min-w-0 flex items-center justify-between text-right"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">{cert.recipient_name}</p>
                      <p className="text-slate-500 truncate">
                        {cert.title} · {cert.type} · {cert.center_name}
                      </p>
                    </div>
                    <span className="font-mono-num text-slate-500 shrink-0 mr-2">{cert.serial_number}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`delete-certificate-${cert.id}`}
                    onClick={() => setConfirmDeleteCert(cert)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0"
                    title="حذف الشهادة"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDeleteModal
        open={!!confirmDeleteCert}
        onClose={() => setConfirmDeleteCert(null)}
        onConfirm={async () => {
          if (!confirmDeleteCert) return;
          setDeletingCert(true);
          try {
            await mutateRecord('certificates', 'delete', confirmDeleteCert);
            notifyToast(`تم حذف الشهادة رقم ${confirmDeleteCert.serial_number}`, 'info');
            setConfirmDeleteCert(null);
          } finally {
            setDeletingCert(false);
          }
        }}
        title="تأكيد حذف الشهادة"
        itemName={confirmDeleteCert ? `${confirmDeleteCert.recipient_name} (${confirmDeleteCert.serial_number})` : undefined}
        description="سيتم حذف الشهادة من سجل الشهادات الصادرة."
        busy={deletingCert}
        confirmTestId="confirm-delete-certificate-btn"
      />
    </div>
  );
};
