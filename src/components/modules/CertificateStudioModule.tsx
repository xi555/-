import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { Award, Download, FileImage, Printer, Save, Share2 } from 'lucide-react';
import { useItqan } from '../../context/ItqanContext.tsx';
import type { Certificate, CertificateTemplateId, CertificateType } from '../../types/itqan.ts';
import { triggerBlobDownload } from '../../utils/exportTools.ts';
import { PageHeader } from '../ui/CommonUI.tsx';

const CERT_TYPES: CertificateType[] = [
  'شهادة نجاح',
  'شهادة تقدير',
  'شهادة تميز',
  'شهادة إتمام حفظ',
  'شهادة مشاركة',
  'شهادة إتقان الفاتحة',
  'شهادة القراءات',
  'شهادة تأهيل المحفظين',
  'شهادة شكر وتقدير',
];

const TEMPLATES: Array<{
  id: CertificateTemplateId;
  name: string;
  bg: string;
  border: string;
  accent: string;
  text: string;
}> = [
  { id: 'emerald_royal', name: 'الزمرد الملكي', bg: '#FFFFFF', border: '#064E3B', accent: '#C5A059', text: '#0F172A' },
  { id: 'classic_gold', name: 'المخطوط الذهبي', bg: '#FCFBF7', border: '#C5A059', accent: '#064E3B', text: '#1E293B' },
  { id: 'minimal_modern', name: 'العصري الهادئ', bg: '#F8FAFC', border: '#0F172A', accent: '#10B981', text: '#0F172A' },
  { id: 'executive_dark', name: 'الداكن التنفيذي', bg: '#0F172A', border: '#C5A059', accent: '#10B981', text: '#F8FAFC' },
  { id: 'heritage_geometric', name: 'الهندسي التراثي', bg: '#F4F7F5', border: '#064E3B', accent: '#064E3B', text: '#0F172A' },
];

export const CertificateStudioModule: React.FC = () => {
  const { bundle, selectedCenterFilter, mutateRecord, hasPermission, notifyToast } = useItqan();
  const canIssue = hasPermission('issue_certificates');

  const [form, setForm] = useState({
    id: '',
    center_id: '',
    student_id: '',
    type: 'شهادة تميز' as CertificateType,
    template_id: 'emerald_royal' as CertificateTemplateId,
    recipient_name: 'ياسين أحمد محمد السيد',
    center_name: 'مركز العجمي القديم',
    title: 'شهادة تفوق وإتقان قرآني',
    body_text: 'تُمنح هذه الشهادة تقديرًا للالتزام المتميز والإتقان في حفظ كتاب الله تعالى وضبط أحكام التجويد.',
    reason: 'إتمام حفظ المقرر بتقدير ممتاز',
    score: '98%',
    grade: 'ممتاز',
    issue_date: new Date().toISOString().slice(0, 10),
    teacher_name: 'الشيخ أحمد محمود النجار',
    examiner_name: 'الشيخ طارق عادل الشاذلي',
    director_name: 'أ. عبد الرحمن محمد السعيد',
    include_stamp: true,
    serial_number: `ITQ-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
  });

  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  // IMPORTANT SECURITY RULE: Never include National ID inside QR code!
  useEffect(() => {
    const qrPayload = JSON.stringify({
      platform: 'ITQAN',
      serial: form.serial_number,
      recipient: form.recipient_name,
      center: form.center_name,
      title: form.title,
      date: form.issue_date,
    });
    QRCode.toDataURL(qrPayload, { width: 160, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(''));
  }, [form.serial_number, form.recipient_name, form.center_name, form.title, form.issue_date]);

  const certificates = useMemo(() => {
    if (!bundle) return [];
    return bundle.certificates.filter((c) => selectedCenterFilter === 'all' || c.center_id === selectedCenterFilter);
  }, [bundle, selectedCenterFilter]);

  if (!bundle) return null;

  const activeTemplate = TEMPLATES.find((t) => t.id === form.template_id) || TEMPLATES[0];

  const loadExistingCertificate = (cert: Certificate) => {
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
      reason: cert.reason,
      score: cert.score || '',
      grade: cert.grade || '',
      issue_date: cert.issue_date,
      teacher_name: cert.teacher_name,
      examiner_name: cert.examiner_name,
      director_name: cert.director_name,
      include_stamp: Boolean(cert.include_stamp),
      serial_number: cert.serial_number,
    });
  };

  const renderCertificateCanvas = async (): Promise<HTMLCanvasElement> => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1130;
    const ctx = canvas.getContext('2d')!;

    // Background
    ctx.fillStyle = activeTemplate.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Architectural outer & inner borders
    ctx.strokeStyle = activeTemplate.border;
    ctx.lineWidth = 14;
    ctx.strokeRect(34, 34, canvas.width - 68, canvas.height - 68);

    ctx.strokeStyle = activeTemplate.accent;
    ctx.lineWidth = 3;
    ctx.strokeRect(54, 54, canvas.width - 108, canvas.height - 108);

    // Top Center Header
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.fillStyle = activeTemplate.accent;
    ctx.font = '700 24px Cairo, sans-serif';
    ctx.fillText('منصة إتقان · ITQAN', canvas.width / 2, 130);

    ctx.fillStyle = activeTemplate.text;
    ctx.font = '700 28px Cairo, sans-serif';
    ctx.fillText(form.center_name, canvas.width / 2, 178);

    // Certificate Title
    ctx.fillStyle = activeTemplate.border === '#0F172A' ? '#064E3B' : activeTemplate.accent;
    if (form.template_id === 'executive_dark') ctx.fillStyle = '#C5A059';
    ctx.font = '700 54px Cairo, sans-serif';
    ctx.fillText(form.title, canvas.width / 2, 285);

    ctx.fillStyle = activeTemplate.text;
    ctx.font = '600 22px Cairo, sans-serif';
    ctx.fillText(`(${form.type})`, canvas.width / 2, 335);

    // Beneficiary
    ctx.font = '500 24px Cairo, sans-serif';
    ctx.fillText('تُمنح هذه الشهادة إلى المكرم / المكرمة:', canvas.width / 2, 415);

    ctx.fillStyle = form.template_id === 'executive_dark' ? '#10B981' : '#064E3B';
    ctx.font = '700 48px Cairo, sans-serif';
    ctx.fillText(form.recipient_name, canvas.width / 2, 485);

    // Body text wrapped
    ctx.fillStyle = activeTemplate.text;
    ctx.font = '500 25px Cairo, sans-serif';
    const words = form.body_text.split(' ');
    let line = '';
    let y = 570;
    for (const word of words) {
      const test = `${line} ${word}`.trim();
      if (ctx.measureText(test).width > 1180) {
        ctx.fillText(line, canvas.width / 2, y);
        line = word;
        y += 42;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, canvas.width / 2, y);

    // Reason + Score + Grade
    ctx.fillStyle = activeTemplate.accent;
    ctx.font = '700 24px Cairo, sans-serif';
    ctx.fillText(
      `${form.reason}${form.score ? ` · الدرجة: ${form.score}` : ''}${form.grade ? ` · التقدير: ${form.grade}` : ''}`,
      canvas.width / 2,
      710
    );

    // Signatures
    const sigY = 890;
    ctx.fillStyle = activeTemplate.text;
    ctx.font = '700 21px Cairo, sans-serif';
    ctx.fillText('المحفظ', 1280, sigY);
    ctx.fillText('الممتحن', 800, sigY);
    ctx.fillText('مدير المركز', 320, sigY);

    ctx.font = '500 20px Cairo, sans-serif';
    ctx.fillText(form.teacher_name || '—', 1280, sigY + 40);
    ctx.fillText(form.examiner_name || '—', 800, sigY + 40);
    ctx.fillText(form.director_name || '—', 320, sigY + 40);

    // Optional Center Stamp
    if (form.include_stamp) {
      ctx.save();
      ctx.strokeStyle = '#064E3B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(320, 770, 56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#064E3B';
      if (form.template_id === 'executive_dark') {
        ctx.strokeStyle = '#10B981';
        ctx.fillStyle = '#10B981';
      }
      ctx.font = '700 15px Cairo, sans-serif';
      ctx.fillText('ختم المركز', 320, 765);
      ctx.font = '600 13px Cairo, sans-serif';
      ctx.fillText('إتقان المعتمدة', 320, 788);
      ctx.restore();
    }

    // QR Code & Serial
    if (qrDataUrl) {
      const img = new Image();
      img.src = qrDataUrl;
      await new Promise((res) => {
        img.onload = res;
        img.onerror = res;
      });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(100, 910, 130, 130);
      ctx.drawImage(img, 105, 915, 120, 120);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = activeTemplate.text;
    ctx.font = '500 17px Cairo, sans-serif';
    ctx.fillText(`الرقم التسلسلي: ${form.serial_number}  ·  تاريخ الإصدار: ${form.issue_date}`, 1490, 1030);

    return canvas;
  };

  const handleDownloadPng = async () => {
    const canvas = await renderCertificateCanvas();
    canvas.toBlob((blob) => {
      if (blob) triggerBlobDownload(blob, `شهادة_${form.recipient_name}_${form.serial_number}.png`);
    }, 'image/png');
  };

  const handleDownloadPdf = async () => {
    const canvas = await renderCertificateCanvas();
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const w = pdf.internal.pageSize.getWidth();
    const h = pdf.internal.pageSize.getHeight();
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, w, h, undefined, 'FAST');
    pdf.save(`شهادة_${form.recipient_name}_${form.serial_number}.pdf`);
  };

  const handleSaveCertificate = async () => {
    const centerId =
      form.center_id || (selectedCenterFilter !== 'all' ? selectedCenterFilter : bundle.centers[0]?.id || 'ctr-ajami');
    await mutateRecord('certificates', 'upsert', {
      id: form.id || `crt-${crypto.randomUUID().slice(0, 8)}`,
      center_id: centerId,
      student_id: form.student_id || null,
      serial_number: form.serial_number,
      type: form.type,
      template_id: form.template_id,
      recipient_name: form.recipient_name,
      center_name: form.center_name,
      title: form.title,
      body_text: form.body_text,
      reason: form.reason,
      score: form.score,
      grade: form.grade,
      issue_date: form.issue_date,
      teacher_name: form.teacher_name,
      examiner_name: form.examiner_name,
      director_name: form.director_name,
      include_stamp: form.include_stamp ? 1 : 0,
    });
    notifyToast('تم حفظ وإصدار الشهادة بنجاح');
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: form.title,
          text: `${form.title} — ${form.recipient_name} (${form.center_name}) · الرقم التسلسلي: ${form.serial_number}`,
        });
      } catch {
        // user cancelled
      }
    } else {
      await navigator.clipboard?.writeText(
        `${form.title} — ${form.recipient_name} · الرقم التسلسلي: ${form.serial_number}`
      );
      notifyToast('تم نسخ بيانات الشهادة للمشاركة', 'info');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="استوديو الشهادات الإلكترونية"
        subtitle="5 قوالب عصرية · رمز QR خالٍ من رقم الهوية · تصدير PDF وPNG والطباعة الفورية"
        actions={
          <div className="flex flex-wrap gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              <FileImage className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
              <span>تصدير PNG</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              <Download className="w-4 h-4 text-[#C5A059]" />
              <span>تصدير PDF</span>
            </button>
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
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
            >
              <Share2 className="w-4 h-4" />
              <span>مشاركة</span>
            </button>
            {canIssue && (
              <button
                type="button"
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Editor Controls */}
        {canIssue && (
          <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 no-print">
            <div>
              <label className="block text-xs font-semibold mb-1.5">اختر القالب</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setForm({ ...form, template_id: tpl.id })}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      form.template_id === tpl.id
                        ? 'border-[#064E3B] bg-[#064E3B]/10 text-[#064E3B] dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">نوع الشهادة</label>
                <select
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as CertificateType })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  {CERT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">اختيار سريع من الطلاب</label>
                <select
                  value={form.student_id}
                  onChange={(e) => {
                    const st = bundle.students.find((s) => s.id === e.target.value);
                    if (st) {
                      const ctr = bundle.centers.find((c) => c.id === st.center_id);
                      const tch = bundle.teachers.find((t) => t.id === st.teacher_id);
                      setForm({
                        ...form,
                        student_id: st.id,
                        center_id: st.center_id,
                        recipient_name: st.full_name,
                        center_name: ctr?.name || form.center_name,
                        director_name: ctr?.director_name || form.director_name,
                        teacher_name: tch?.full_name || form.teacher_name,
                      });
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  <option value="">اختر طالبًا للتعبئة التلقائية</option>
                  {bundle.students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">اسم المستفيد</label>
                <input
                  value={form.recipient_name}
                  onChange={(e) => setForm({ ...form, recipient_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">عنوان الشهادة</label>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">اسم المركز</label>
                <input
                  value={form.center_name}
                  onChange={(e) => setForm({ ...form, center_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">نص الشهادة</label>
                <textarea
                  rows={2}
                  value={form.body_text}
                  onChange={(e) => setForm({ ...form, body_text: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">سبب التكريم</label>
                <input
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">الدرجة</label>
                  <input
                    value={form.score}
                    onChange={(e) => setForm({ ...form, score: e.target.value })}
                    className="w-full font-mono-num rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">التقدير</label>
                  <input
                    value={form.grade}
                    onChange={(e) => setForm({ ...form, grade: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">اسم المحفظ</label>
                <input
                  value={form.teacher_name}
                  onChange={(e) => setForm({ ...form, teacher_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">اسم الممتحن</label>
                <input
                  value={form.examiner_name}
                  onChange={(e) => setForm({ ...form, examiner_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">اسم المسؤول</label>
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
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={form.include_stamp}
                onChange={(e) => setForm({ ...form, include_stamp: e.target.checked })}
                className="rounded border-slate-300 text-[#064E3B]"
              />
              <span>تضمين ختم المركز الإلكتروني</span>
            </label>
          </div>
        )}

        {/* Live Certificate Preview */}
        <div className={canIssue ? 'xl:col-span-7 space-y-5' : 'xl:col-span-12 space-y-5'}>
          <div
            className="rounded-2xl p-6 sm:p-10 shadow-sm relative overflow-hidden"
            style={{
              backgroundColor: activeTemplate.bg,
              color: activeTemplate.text,
              border: `6px solid ${activeTemplate.border}`,
            }}
          >
            <div
              className="border-2 rounded-xl p-6 sm:p-8 text-center space-y-4"
              style={{ borderColor: activeTemplate.accent }}
            >
              <p className="text-xs font-bold tracking-widest" style={{ color: activeTemplate.accent }}>
                منصة إتقان · ITQAN
              </p>
              <p className="text-sm sm:text-base font-bold">{form.center_name}</p>

              <div className="pt-2">
                <h2
                  className="text-2xl sm:text-4xl font-bold"
                  style={{ color: form.template_id === 'executive_dark' ? '#C5A059' : activeTemplate.border }}
                >
                  {form.title}
                </h2>
                <p className="text-xs opacity-75 mt-1">({form.type})</p>
              </div>

              <div className="py-2">
                <p className="text-xs opacity-80">تُمنح هذه الشهادة إلى المكرم / المكرمة</p>
                <p
                  className="text-xl sm:text-3xl font-bold mt-2"
                  style={{ color: form.template_id === 'executive_dark' ? '#10B981' : '#064E3B' }}
                >
                  {form.recipient_name}
                </p>
              </div>

              <p className="text-xs sm:text-sm max-w-xl mx-auto leading-relaxed opacity-90">{form.body_text}</p>
              <p className="text-xs sm:text-sm font-bold" style={{ color: activeTemplate.accent }}>
                {form.reason}
                {form.score ? ` · الدرجة: ${form.score}` : ''}
                {form.grade ? ` · التقدير: ${form.grade}` : ''}
              </p>

              <div className="pt-6 grid grid-cols-3 gap-3 text-[11px] sm:text-xs">
                <div>
                  <p className="font-bold">المحفظ</p>
                  <p className="opacity-80 mt-1">{form.teacher_name || '—'}</p>
                </div>
                <div>
                  <p className="font-bold">الممتحن</p>
                  <p className="opacity-80 mt-1">{form.examiner_name || '—'}</p>
                </div>
                <div>
                  <p className="font-bold">مدير المركز</p>
                  <p className="opacity-80 mt-1">{form.director_name || '—'}</p>
                </div>
              </div>

              <div className="pt-4 flex flex-wrap items-end justify-between gap-4 border-t border-current/10">
                <div className="text-right text-[11px] opacity-75 font-mono-num">
                  <p>الرقم التسلسلي: {form.serial_number}</p>
                  <p>تاريخ الإصدار: {form.issue_date}</p>
                </div>

                <div className="flex items-center gap-4">
                  {form.include_stamp && (
                    <div
                      className="w-16 h-16 rounded-full border-2 flex flex-col items-center justify-center text-[9px] font-bold"
                      style={{ borderColor: activeTemplate.accent, color: activeTemplate.accent }}
                    >
                      <span>ختم المركز</span>
                      <span>إتقان</span>
                    </div>
                  )}
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="QR التحقق من الشهادة"
                      className="w-16 h-16 rounded-lg bg-white p-1"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Issued Certificates Registry */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 no-print">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
              <Award className="w-4 h-4 text-[#C5A059]" />
              <span>الشهادات الصادرة ({certificates.length})</span>
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {certificates.map((cert) => (
                <button
                  key={cert.id}
                  type="button"
                  onClick={() => loadExistingCertificate(cert)}
                  className="w-full py-2.5 px-2 flex items-center justify-between text-right text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-lg"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{cert.recipient_name}</p>
                    <p className="text-slate-500">
                      {cert.title} · {cert.center_name}
                    </p>
                  </div>
                  <span className="font-mono-num text-slate-500">{cert.serial_number}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
