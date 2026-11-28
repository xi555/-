import type { GradingScaleItem } from '../types/itqan.ts';

export function normalizeArabic(input: string): string {
  if (!input) return '';
  return input
    .replace(/[\u064B-\u065F\u0670]/g, '') // Strip tashkeel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function arabicIncludes(haystack: string | undefined | null, needle: string): boolean {
  if (!needle.trim()) return true;
  if (!haystack) return false;
  return normalizeArabic(haystack).includes(normalizeArabic(needle));
}

export function formatHijriDate(dateStr: string | Date, hijriOffset = 0): string {
  try {
    const base = typeof dateStr === 'string' ? new Date(`${dateStr.slice(0, 10)}T12:00:00`) : new Date(dateStr);
    if (Number.isNaN(base.getTime())) return '';
    const adjusted = new Date(base.getTime() + hijriOffset * 86400000);
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(adjusted);
  } catch {
    return '';
  }
}

export function formatGregorianDate(dateStr: string | Date): string {
  try {
    const base = typeof dateStr === 'string' ? new Date(`${dateStr.slice(0, 10)}T12:00:00`) : new Date(dateStr);
    if (Number.isNaN(base.getTime())) return '';
    return new Intl.DateTimeFormat('ar-EG', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(base);
  } catch {
    return String(dateStr);
  }
}

export function computeGradeLabel(percentage: number, scale?: GradingScaleItem[]): string {
  const activeScale =
    scale && scale.length > 0
      ? scale
      : [
          { min: 90, max: 100, label: 'ممتاز' },
          { min: 85, max: 89.99, label: 'جيد جدًا مرتفع' },
          { min: 80, max: 84.99, label: 'جيد جدًا' },
          { min: 70, max: 79.99, label: 'جيد' },
          { min: 60, max: 69.99, label: 'مقبول' },
          { min: 0, max: 59.99, label: 'راسب' },
        ];
  for (const item of activeScale) {
    if (percentage >= item.min && percentage <= item.max + 0.01) {
      return item.label;
    }
  }
  return percentage >= 90 ? 'ممتاز' : percentage >= 60 ? 'مقبول' : 'راسب';
}

export function maskNationalId(nid: string): string {
  if (!nid || nid.length < 6) return '••••••';
  return `${nid.slice(0, 3)}••••••${nid.slice(-3)}`;
}

export function maskPhone(phone: string): string {
  if (!phone || phone.length < 6) return '••••••';
  return `${phone.slice(0, 3)}••••${phone.slice(-3)}`;
}
