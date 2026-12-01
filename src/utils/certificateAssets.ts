import type {
  Center,
  CenterSettings,
  CertificateFontFamily,
  CertificateLogoPosition,
  CertificateStyleConfig,
  CertificateTemplateId,
  CertificateType,
} from '../types/itqan.ts';

export const DEFAULT_CENTER_LOGO_URL = '/assets/aistudio/itqan-logo_9abd577f.jpg';
export const AJAMI_FULL_CENTER_NAME =
  'مركز العجمي القديم لتعليم وتحفيظ القرآن الكريم والسنة النبوية';
export const MIN_LOGO_SIZE_PX = 100;
export const MAX_LOGO_SIZE_PX = 500;
export const DEFAULT_LOGO_SIZE_PX = 160;

export function clampLogoSizePx(value?: number | null): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_LOGO_SIZE_PX;
  return Math.min(MAX_LOGO_SIZE_PX, Math.max(MIN_LOGO_SIZE_PX, Math.round(num)));
}

/**
 * Maps the user-selected 100px..500px logo size onto the 2970x2100 A4 landscape canvas
 * and matching cqw live preview percentage so preview and PDF stay proportionally identical.
 */
export function logoSizeToCanvasPx(sizePx?: number | null): number {
  const clamped = clampLogoSizePx(sizePx);
  return Math.round(140 + ((clamped - MIN_LOGO_SIZE_PX) / (MAX_LOGO_SIZE_PX - MIN_LOGO_SIZE_PX)) * 360);
}

export function logoSizeToPreviewCqw(sizePx?: number | null): string {
  const canvasPx = logoSizeToCanvasPx(sizePx);
  return `${((canvasPx / 2970) * 100).toFixed(2)}cqw`;
}

export const CERTIFICATE_TYPES_PRIMARY: CertificateType[] = [
  'شهادة حفظ القرآن الكريم',
  'شهادة إتمام دورة',
  'شهادة مشاركة',
  'شهادة تفوق وتميز',
  'شهادة تقدير',
  'شهادة اجتياز مسابقة',
];

export const CERTIFICATE_TYPES_LEGACY: CertificateType[] = [
  'شهادة إتمام حفظ',
  'شهادة تميز',
  'شهادة نجاح',
  'شهادة إتقان الفاتحة',
  'شهادة القراءات',
  'شهادة تأهيل المحفظين',
  'شهادة شكر وتقدير',
];

export const ALL_CERTIFICATE_TYPES: CertificateType[] = [
  ...CERTIFICATE_TYPES_PRIMARY,
  ...CERTIFICATE_TYPES_LEGACY,
];

export interface CertificateTemplatePreset {
  id: CertificateTemplateId;
  name: string;
  subtitle: string;
  bg_color: string;
  primary_color: string;
  accent_color: string;
  text_color: string;
  font_family: CertificateFontFamily;
}

export const CERTIFICATE_TEMPLATE_PRESETS: CertificateTemplatePreset[] = [
  {
    id: 'emerald_royal',
    name: 'الزمردي العاجي الملكي',
    subtitle: 'الهوية الرسمية — أخضر داكن وذهبي وعاجي',
    bg_color: '#FAF8F2',
    primary_color: '#064E3B',
    accent_color: '#C5A059',
    text_color: '#102A20',
    font_family: 'Amiri',
  },
  {
    id: 'classic_gold',
    name: 'المخطوط الذهبي العاجي',
    subtitle: 'إطار ذهبي دافئ على خلفية عاجية',
    bg_color: '#FCFBF7',
    primary_color: '#78561A',
    accent_color: '#C5A059',
    text_color: '#1E293B',
    font_family: 'Amiri',
  },
  {
    id: 'heritage_geometric',
    name: 'الهندسي التراثي الإسلامي',
    subtitle: 'زخرفة زمردية هادئة وتصميم كلاسيكي',
    bg_color: '#F5F7F4',
    primary_color: '#064E3B',
    accent_color: '#A67C37',
    text_color: '#0F291E',
    font_family: 'Amiri',
  },
  {
    id: 'minimal_modern',
    name: 'العصري الهادئ',
    subtitle: 'خط عربي عصري واضح وتفاصيل متوازنة',
    bg_color: '#FFFFFF',
    primary_color: '#064E3B',
    accent_color: '#C5A059',
    text_color: '#0F172A',
    font_family: 'Cairo',
  },
  {
    id: 'executive_dark',
    name: 'الداكن التنفيذي المذهب',
    subtitle: 'خلفية داكنة فاخرة مع نقوش ذهبية',
    bg_color: '#0B231C',
    primary_color: '#C5A059',
    accent_color: '#E5C785',
    text_color: '#FAF8F2',
    font_family: 'Amiri',
  },
];

export const CERTIFICATE_TYPE_DEFAULTS: Record<
  CertificateType,
  { title: string; body_text: string; course_placeholder: string; showScoreByDefault: boolean }
> = {
  'شهادة حفظ القرآن الكريم': {
    title: 'شهادة حفظ وإتقان كتاب الله الكريم',
    body_text:
      'تشهد إدارة المركز بأن الطالب المذكور قد أتم حفظ المقرر القرآني المعتمد بإتقانٍ وتدبرٍ وضبطٍ لأحكام التلاوة والتجويد، نسأل الله أن يجعل القرآن ربيع قلبه ونور صدره.',
    course_placeholder: 'مثال: حفظ القرآن الكريم كاملًا / حفظ خمسة عشر جزءًا',
    showScoreByDefault: true,
  },
  'شهادة إتمام دورة': {
    title: 'شهادة إتمام دورة علمية وتدريبية',
    body_text:
      'تُمنح هذه الشهادة تقديرًا للالتزام والحضور الفاعل وإتمام جميع متطلبات الدورة بنجاح وتميز، سائلين الله له دوام التوفيق والسداد.',
    course_placeholder: 'مثال: دورة إتقان أحكام التجويد ومخارج الحروف',
    showScoreByDefault: true,
  },
  'شهادة مشاركة': {
    title: 'شهادة شكر ومشاركة فاعلة',
    body_text:
      'تتقدم إدارة المركز بخالص الشكر والتقدير للمشارك الكريم نظير تفاعله الإيجابي وحضوره المتميز ومساهمته الطيبة في إنجاح أنشطة المركز وبرامجه.',
    course_placeholder: 'مثال: الملتقى القرآني السنوي / المخيم الرمضاني',
    showScoreByDefault: false,
  },
  'شهادة تفوق وتميز': {
    title: 'شهادة تفوق وتميز قرآني',
    body_text:
      'تُمنح هذه الشهادة تكريمًا للتفوق العلمي والانضباط السلوكي والتميز المشهود في الحفظ والمراجعة والأداء، سائلين المولى عز وجل له مزيدًا من الرفعة والتمكين.',
    course_placeholder: 'مثال: برنامج التميز القرآني للمتفوقين',
    showScoreByDefault: true,
  },
  'شهادة تقدير': {
    title: 'شهادة شكر وتقدير',
    body_text:
      'تتقدم إدارة المركز بجزيل الشكر ووافر التقدير عرفانًا بالجهود المباركة والعطاء المخلص في خدمة كتاب الله تعالى وطلابه.',
    course_placeholder: 'مثال: الجهود المتميزة في حلقات التحفيظ',
    showScoreByDefault: false,
  },
  'شهادة اجتياز مسابقة': {
    title: 'شهادة اجتياز وتكريم في المسابقة القرآنية',
    body_text:
      'تشهد اللجنة المنظمة بأن المتسابق الكريم قد اجتاز مراحل المسابقة القرآنية بنجاح وتنافسٍ شريف وأداءٍ رفيع، سائلين الله له دوام التوفيق.',
    course_placeholder: 'مثال: مسابقة مركز العجمي القديم القرآنية الكبرى',
    showScoreByDefault: true,
  },
  'شهادة نجاح': {
    title: 'شهادة نجاح واجتياز',
    body_text:
      'تشهد إدارة المركز بنجاح الطالب واجتيازه المقرر المحدد وفق معايير الحفظ والأداء المعتمدة.',
    course_placeholder: 'اسم الاختبار أو المقرر',
    showScoreByDefault: true,
  },
  'شهادة تميز': {
    title: 'شهادة تفوق وإتقان قرآني',
    body_text:
      'تُمنح هذه الشهادة تقديرًا للالتزام المتميز والإتقان في حفظ كتاب الله تعالى وضبط أحكام التجويد.',
    course_placeholder: 'الاختبار أو البرنامج',
    showScoreByDefault: true,
  },
  'شهادة إتمام حفظ': {
    title: 'شهادة إتمام حفظ كتاب الله',
    body_text:
      'تشهد إدارة المركز بإتمام حفظ المقرر القرآني المحدد بإتقان واستحضارٍ كامل وتلاوة منضبطة.',
    course_placeholder: 'المقدار المحفوظ',
    showScoreByDefault: true,
  },
  'شهادة إتقان الفاتحة': {
    title: 'شهادة إتقان سورة الفاتحة',
    body_text:
      'تشهد إدارة المركز بإتقان قراءة سورة الفاتحة وضبط مخارج الحروف وصفاتها على الوجه الصحيح.',
    course_placeholder: 'دورة إتقان الفاتحة',
    showScoreByDefault: true,
  },
  'شهادة القراءات': {
    title: 'شهادة إتقان في القراءات',
    body_text:
      'تُمنح هذه الشهادة تقديرًا لإتقان الأوجه والروايات القرآنية المعتمدة وضبط الأصول والفرش.',
    course_placeholder: 'الرواية أو القراءة',
    showScoreByDefault: true,
  },
  'شهادة تأهيل المحفظين': {
    title: 'شهادة اجتياز برنامج تأهيل المحفظين',
    body_text:
      'تشهد إدارة المركز باجتياز البرنامج التأهيلي التربوي والمنهجي لإدارة حلقات تحفيظ القرآن الكريم.',
    course_placeholder: 'برنامج تأهيل المحفظين',
    showScoreByDefault: true,
  },
  'شهادة شكر وتقدير': {
    title: 'شهادة شكر وتقدير',
    body_text:
      'تتقدم إدارة المركز بجزيل الشكر والتقدير نظير العطاء المثمر والجهود المخلصة في خدمة القرآن وأهله.',
    course_placeholder: 'المناسبة أو المبادرة',
    showScoreByDefault: false,
  },
};

export function resolveCenterDisplayName(center?: Center, settings?: CenterSettings): string {
  if (settings?.center_display_name?.trim()) return settings.center_display_name.trim();
  if (!center) return AJAMI_FULL_CENTER_NAME;
  if (center.id === 'ctr-ajami' || center.name.includes('العجمي القديم')) {
    return AJAMI_FULL_CENTER_NAME;
  }
  return `${center.name} لتعليم وتحفيظ القرآن الكريم والسنة النبوية`;
}

export function resolveCenterLogoUrl(settings?: CenterSettings): string {
  if (settings?.logo_deleted === 1) return '';
  if (settings?.logo_data_url?.trim()) return settings.logo_data_url.trim();
  return DEFAULT_CENTER_LOGO_URL;
}

export function resolveEffectiveStyleConfig(
  templateId: CertificateTemplateId,
  settings?: CenterSettings,
  overrides?: Partial<CertificateStyleConfig>
): CertificateStyleConfig {
  const preset =
    CERTIFICATE_TEMPLATE_PRESETS.find((p) => p.id === templateId) || CERTIFICATE_TEMPLATE_PRESETS[0];

  const logoDeleted =
    typeof overrides?.logo_deleted === 'number'
      ? overrides.logo_deleted
      : settings?.logo_deleted || 0;

  const logoUrl =
    logoDeleted === 1
      ? ''
      : overrides?.logo_data_url !== undefined
      ? overrides.logo_data_url
      : resolveCenterLogoUrl(settings);

  return {
    primary_color: overrides?.primary_color || preset.primary_color,
    accent_color: overrides?.accent_color || preset.accent_color,
    bg_color: overrides?.bg_color || preset.bg_color,
    text_color: overrides?.text_color || preset.text_color,
    font_family: overrides?.font_family || preset.font_family,
    logo_data_url: logoUrl,
    logo_deleted: logoDeleted,
    logo_position: (overrides?.logo_position ||
      settings?.logo_position ||
      'top-center') as CertificateLogoPosition,
    logo_size: clampLogoSizePx(overrides?.logo_size ?? settings?.logo_size),
    stamp_label:
      overrides?.stamp_label ||
      settings?.stamp_label ||
      'ختم مركز العجمي القديم',
    signature_data_url:
      overrides?.signature_data_url !== undefined
        ? overrides.signature_data_url
        : settings?.signature_data_url || '',
  };
}

/**
 * Resizes and converts a user-selected image file (PNG/JPG/WebP/SVG) into a clean
 * data URL suitable for permanent storage in SQLite + IndexedDB and crisp A4 printing.
 */
export async function processCertificateImageFile(
  file: File,
  options: { maxDim?: number; maxFileBytes?: number } = {}
): Promise<string> {
  const maxDim = options.maxDim ?? 640;
  const maxFileBytes = options.maxFileBytes ?? 5 * 1024 * 1024;

  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (PNG أو JPG أو SVG أو WebP)');
  }
  if (file.size > maxFileBytes) {
    throw new Error('حجم الصورة كبير جدًا (الحد الأقصى 5 ميجابايت)');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });

  if (file.type === 'image/svg+xml' && rawDataUrl.length < 350_000) {
    return rawDataUrl;
  }

  const img = new Image();
  img.src = rawDataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('تعذر تحميل الصورة للمعاينة'));
  });

  const naturalW = img.naturalWidth || 400;
  const naturalH = img.naturalHeight || 400;
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawDataUrl;

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/png', 0.92);
}
