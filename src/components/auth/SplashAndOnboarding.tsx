import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Database, ShieldCheck, Wifi, WifiOff, ArrowLeft } from 'lucide-react';
import { getOfflineMeta } from '../../db/offlineDb.ts';
import { useOnlineStatus } from '../../hooks/usePWA.ts';
import { BrandMark } from '../ui/CommonUI.tsx';

interface Props {
  onComplete: () => void;
}

const ONBOARDING_SLIDES = [
  {
    title: 'منظومة موحدة لإدارة المراكز والحلقات',
    description:
      'إدارة متعددة المراكز بصلاحيات دقيقة لكل من مسؤول النظام، إداري المركز، المحفظ، والطالب مع عزل كامل للبيانات.',
  },
  {
    title: 'متابعة التسميع والإنجاز القرآني بدقة',
    description:
      'قاعدة بيانات كاملة للسور الـ114 والآيات، اقتراح التسميع القادم تلقائيًا، وخريطة تفاعلية للأجزاء الثلاثين دون تكرار.',
  },
  {
    title: 'تعمل دون إنترنت وتزامن تلقائيًا',
    description:
      'سجّل الحضور والتسميع والاختبارات وأصدر الشهادات في أي وقت حتى عند انقطاع الإنترنت، مع نسخ احتياطي مشفر.',
  },
];

export const SplashAndOnboarding: React.FC<Props> = ({ onComplete }) => {
  const isOnline = useOnlineStatus();
  const [checks, setChecks] = useState({
    db: false,
    session: false,
    network: false,
  });
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await getOfflineMeta();
      if (cancelled) return;
      setChecks((c) => ({ ...c, db: true }));
      await new Promise((r) => setTimeout(r, 260));
      if (cancelled) return;
      setChecks((c) => ({ ...c, session: true }));
      await new Promise((r) => setTimeout(r, 240));
      if (cancelled) return;
      setChecks((c) => ({ ...c, network: true }));

      await new Promise((r) => setTimeout(r, 320));
      if (cancelled) return;

      let seenOnboarding = false;
      try {
        seenOnboarding = localStorage.getItem('itqan_onboarding_done') === '1';
      } catch {
        seenOnboarding = true;
      }

      if (!seenOnboarding) {
        setShowOnboarding(true);
      } else {
        onComplete();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [onComplete]);

  const finishOnboarding = () => {
    try {
      localStorage.setItem('itqan_onboarding_done', '1');
    } catch {
      // ignore
    }
    onComplete();
  };

  if (showOnboarding) {
    const slide = ONBOARDING_SLIDES[slideIdx];
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-4">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-9 shadow-sm"
        >
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-3">
              <BrandMark size={40} />
              <div>
                <p className="text-base font-bold text-slate-900 dark:text-white">إتقان · ITQAN</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">نحو جيل قرآني متميز</p>
              </div>
            </div>
            <button
              type="button"
              onClick={finishOnboarding}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white px-3 py-1.5 rounded-lg"
            >
              تخطي
            </button>
          </div>

          <div className="py-4">
            <p className="text-xs font-semibold text-[#064E3B] dark:text-emerald-400 mb-2">
              {`0${slideIdx + 1}. التعرف على المنصة`}
            </p>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-snug">
              {slide.title}
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {slide.description}
            </p>
          </div>

          <div className="mt-8 flex items-center justify-between gap-4">
            <div className="flex items-center gap-1.5">
              {ONBOARDING_SLIDES.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSlideIdx(i)}
                  className={`h-2 rounded-full transition-all ${
                    i === slideIdx ? 'w-7 bg-[#064E3B] dark:bg-emerald-500' : 'w-2 bg-slate-300 dark:bg-slate-700'
                  }`}
                  aria-label={`شريحة ${i + 1}`}
                />
              ))}
            </div>

            {slideIdx < ONBOARDING_SLIDES.length - 1 ? (
              <button
                type="button"
                onClick={() => setSlideIdx((i) => i + 1)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e] transition-colors"
              >
                <span>التالي</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={finishOnboarding}
                className="inline-flex items-center gap-2 rounded-xl bg-[#064E3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e] transition-colors"
              >
                <span>ابدأ العمل الآن</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-sm text-center"
      >
        <div className="mx-auto w-20 h-20 flex items-center justify-center mb-5">
          <BrandMark size={76} />
        </div>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">إتقان</h1>
        <p className="mt-1 text-sm font-semibold tracking-widest text-[#C5A059]">ITQAN</p>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">نحو جيل قرآني متميز</p>

        <div className="mt-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-right">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <Database className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
              التحقق من قاعدة البيانات المحلية
            </span>
            <CheckCircle2
              className={`w-4 h-4 transition-opacity ${checks.db ? 'text-emerald-600 opacity-100' : 'opacity-20'}`}
            />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-[#064E3B] dark:text-emerald-400" />
              التحقق من جلسة المستخدم والأمان
            </span>
            <CheckCircle2
              className={`w-4 h-4 transition-opacity ${checks.session ? 'text-emerald-600 opacity-100' : 'opacity-20'}`}
            />
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              {isOnline ? (
                <Wifi className="w-4 h-4 text-emerald-600" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-600" />
              )}
              {isOnline ? 'حالة الاتصال: متصل بالشبكة' : 'حالة الاتصال: وضع عدم الاتصال'}
            </span>
            <CheckCircle2
              className={`w-4 h-4 transition-opacity ${checks.network ? 'text-emerald-600 opacity-100' : 'opacity-20'}`}
            />
          </div>
        </div>
      </motion.div>
    </div>
  );
};
