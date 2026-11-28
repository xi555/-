import React, { useMemo, useState } from 'react';
import { Copy, ExternalLink, MessageSquare, Phone, Search } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import { arabicIncludes } from '../../utils/arabic.ts';
import { EmptyState, PageHeader } from '../ui/CommonUI.tsx';

interface MessageTemplate {
  id: string;
  category: 'الغياب' | 'النجاح' | 'التهنئة' | 'مواعيد الاختبارات' | 'التعاميم' | 'متابعة الحفظ';
  title: string;
  body: string;
}

const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: 'tpl-absence',
    category: 'الغياب',
    title: 'إشعار غياب طالب',
    body: 'السلام عليكم ورحمة الله وبركاته، ولي أمر الطالب {name} المحترم، نود إشعاركم بتغيب الطالب عن حلقة ({circle}) في {center} بتاريخ {date}. نأمل متابعته والتواصل معنا عند وجود عذر. إدارة مركز التحفيظ.',
  },
  {
    id: 'tpl-success',
    category: 'النجاح',
    title: 'تبشير بنجاح اختبار',
    body: 'السلام عليكم ورحمة الله وبركاته، نبارك لولي أمر الطالب المتميز {name} اجتيازه اختبار المركز بنجاح وتفوق في {center}. سائلين الله أن يبارك فيه ويجعله من أهل القرآن وخاصته.',
  },
  {
    id: 'tpl-congrats',
    category: 'التهنئة',
    title: 'تهنئة بإنجاز قرآني',
    body: 'السلام عليكم ورحمة الله وبركاته، يتقدم {center} بخالص التهنئة للطالب {name} ولأسرته الكريمة بمناسبة تقدمه المبارك في حفظ كتاب الله ضمن حلقة ({circle}). وفقكم الله وسدد خطاكم.',
  },
  {
    id: 'tpl-exam',
    category: 'مواعيد الاختبارات',
    title: 'تذكير بموعد الاختبار',
    body: 'السلام عليكم ورحمة الله وبركاته، نذكّر الطالب {name} بموعد الاختبار القادم في {center} بتاريخ {date}. نرجو المراجعة والاستعداد المبكر والحضور في الموعد المحدد.',
  },
  {
    id: 'tpl-circular',
    category: 'التعاميم',
    title: 'تعميم إداري هام',
    body: 'السلام عليكم ورحمة الله وبركاته، تعميم من {center} إلى {name}: نرجو الالتزام بمواعيد الحضور الرسمية للحلقة وتفعيل المتابعة اليومية عبر منصة إتقان.',
  },
  {
    id: 'tpl-mem',
    category: 'متابعة الحفظ',
    title: 'متابعة الورد اليومي',
    body: 'السلام عليكم ورحمة الله وبركاته، تحية طيبة لولي أمر الطالب {name}، نأمل متابعة ورد الحفظ والمراجعة اليومي للطالب قبل موعد حلقة ({circle}) في {center} لضمان التثبيت والإتقان.',
  },
];

function normalizeWhatsAppPhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.startsWith('05') && digits.length === 10) return `966${digits.slice(1)}`;
  return digits;
}

export const CommunicationModule: React.FC = () => {
  const { bundle, selectedCenterFilter, notifyToast } = useItqan();
  const [recipientGroup, setRecipientGroup] = useState<'students' | 'teachers'>('students');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(DEFAULT_TEMPLATES[0].id);
  const [editableMessage, setEditableMessage] = useState<string>(DEFAULT_TEMPLATES[0].body);
  const [customDate, setCustomDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const centerMap = useMemo(() => new Map((bundle?.centers || []).map((c) => [c.id, c.name])), [bundle?.centers]);
  const circleMap = useMemo(() => new Map((bundle?.circles || []).map((c) => [c.id, c.name])), [bundle?.circles]);

  const contacts = useMemo(() => {
    if (!bundle) return [];
    if (recipientGroup === 'students') {
      return bundle.students
        .filter((s) => selectedCenterFilter === 'all' || s.center_id === selectedCenterFilter)
        .filter((s) => arabicIncludes(s.full_name, search) || arabicIncludes(s.guardian_name, search) || arabicIncludes(s.guardian_phone || s.phone, search))
        .map((s) => ({
          id: s.id,
          name: s.full_name,
          subtitle: s.guardian_name ? `ولي الأمر: ${s.guardian_name}` : 'طالب',
          phone: s.guardian_phone || s.phone,
          centerName: centerMap.get(s.center_id) || 'المركز',
          circleName: s.circle_id ? circleMap.get(s.circle_id) || 'الحلقة' : 'الحلقة',
        }));
    }
    return bundle.teachers
      .filter((t) => selectedCenterFilter === 'all' || t.center_id === selectedCenterFilter)
      .filter((t) => arabicIncludes(t.full_name, search) || arabicIncludes(t.phone, search))
      .map((t) => ({
        id: t.id,
        name: t.full_name,
        subtitle: t.academic_qualification || 'محفظ',
        phone: t.phone,
        centerName: centerMap.get(t.center_id) || 'المركز',
        circleName: 'إدارة الحلقات',
      }));
  }, [bundle, recipientGroup, selectedCenterFilter, search, centerMap, circleMap]);

  const activeContact = contacts.find((c) => c.id === selectedId) || contacts[0] || null;

  const renderedMessage = useMemo(() => {
    if (!activeContact) return editableMessage;
    return editableMessage
      .replaceAll('{name}', activeContact.name)
      .replaceAll('{center}', activeContact.centerName)
      .replaceAll('{circle}', activeContact.circleName)
      .replaceAll('{date}', customDate);
  }, [editableMessage, activeContact, customDate]);

  const waPhone = activeContact ? normalizeWhatsAppPhone(activeContact.phone) : '';
  const waHref = waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(renderedMessage)}` : '#';

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notifyToast(`تم نسخ ${label}`);
    } catch {
      notifyToast('تعذر النسخ التلقائي للحافظة', 'warning');
    }
  };

  if (!bundle) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="التواصل وقوالب الرسائل"
        subtitle="اتصال مباشر، نسخ الأرقام، ومعاينة وتحرير قوالب الرسائل قبل فتح واتساب بموافقة المستخدم"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recipient Selector */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setRecipientGroup('students')}
              className={`rounded-xl py-2 text-xs font-semibold ${
                recipientGroup === 'students' ? 'bg-[#064E3B] text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              الطلاب وأولياء الأمور
            </button>
            <button
              type="button"
              onClick={() => setRecipientGroup('teachers')}
              className={`rounded-xl py-2 text-xs font-semibold ${
                recipientGroup === 'teachers' ? 'bg-[#064E3B] text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              المحفظون
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الجوال..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-9 pl-3 py-2 text-xs"
            />
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {contacts.length === 0 ? (
              <EmptyState icon={<Phone className="w-5 h-5" />} title="لا توجد جهات اتصال" description="لا توجد نتائج مطابقة للبحث." />
            ) : (
              contacts.map((c) => {
                const selected = activeContact?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full text-right p-3 rounded-xl transition-colors ${
                      selected ? 'bg-[#064E3B]/10 dark:bg-emerald-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{c.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{c.subtitle} · {c.centerName}</p>
                    <p className="text-xs font-mono-num text-[#064E3B] dark:text-emerald-400 mt-0.5">{c.phone || 'بدون رقم'}</p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Templates + Message Preview */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">1. اختر قالب الرسالة</h3>
            <div className="flex flex-wrap gap-2">
              {DEFAULT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setSelectedTemplateId(tpl.id);
                    setEditableMessage(tpl.body);
                  }}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors ${
                    selectedTemplateId === tpl.id
                      ? 'border-[#064E3B] bg-[#064E3B] text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {tpl.category}: {tpl.title}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">التاريخ المستخدم في القالب</label>
                <input
                  type="date"
                  value={customDate}
                  onChange={(e) => setCustomDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div className="flex items-end text-[11px] text-slate-500">
                المتغيرات المتاحة: {'{name}'} · {'{center}'} · {'{circle}'} · {'{date}'}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">نص القالب (قابل للتعديل)</label>
              <textarea
                rows={4}
                value={editableMessage}
                onChange={(e) => setEditableMessage(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-sm leading-relaxed"
              />
            </div>
          </div>

          {/* Preview & Explicit Action Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">2. معاينة الرسالة النهائية قبل الإرسال</h3>
              {activeContact && (
                <span className="text-xs text-slate-500 font-mono-num">{activeContact.phone || 'بدون رقم'}</span>
              )}
            </div>

            <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 p-4 text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
              {renderedMessage}
            </div>

            {activeContact && (
              <div className="flex flex-wrap items-center gap-2.5">
                {waPhone && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#053d2e]"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>فتح في واتساب (بموافقتك)</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                {activeContact.phone && (
                  <a
                    href={`tel:${activeContact.phone}`}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <Phone className="w-4 h-4" />
                    <span>اتصال هاتفي</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => copyText(renderedMessage, 'نص الرسالة')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Copy className="w-4 h-4" />
                  <span>نسخ الرسالة</span>
                </button>

                {activeContact.phone && (
                  <button
                    type="button"
                    onClick={() => copyText(activeContact.phone, 'رقم الهاتف')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <Copy className="w-4 h-4" />
                    <span>نسخ الرقم</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
