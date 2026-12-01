/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useState } from 'react';
import { AuthPortal } from './components/auth/AuthPortal.tsx';
import { SplashAndOnboarding } from './components/auth/SplashAndOnboarding.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { AdminAffairsModule } from './components/modules/AdminAffairsModule.tsx';
import { AttendanceModule } from './components/modules/AttendanceModule.tsx';
import { AdminsModule, CentersModule } from './components/modules/CentersAndAdminsModule.tsx';
import { CertificateStudioModule } from './components/modules/CertificateStudioModule.tsx';
import { CommunicationModule } from './components/modules/CommunicationModule.tsx';
import { ActivitiesModule, CoursesModule } from './components/modules/CoursesAndActivitiesModule.tsx';
import { DashboardModule } from './components/modules/DashboardModule.tsx';
import { ExamsModule } from './components/modules/ExamsModule.tsx';
import { CalendarModule, NotificationsModule } from './components/modules/NotificationsAndCalendarModule.tsx';
import { QuranProgressAndPlansModule, RecitationsModule } from './components/modules/RecitationsAndProgressModule.tsx';
import { BulkImportModule, ReportsModule } from './components/modules/ReportsAndImportModule.tsx';
import { StudentsModule } from './components/modules/StudentsModule.tsx';
import { AuditLogsModule, SettingsModule, SyncAndBackupModule } from './components/modules/SyncBackupAuditSettingsModule.tsx';
import { CirclesModule, TeachersModule } from './components/modules/TeachersAndCirclesModule.tsx';
import { SkeletonRows } from './components/ui/CommonUI.tsx';
import { ItqanProvider, useItqan } from './context/ItqanContext.tsx';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع في واجهة النظام.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('AppErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-6"
        >
          <div className="max-w-md w-full rounded-3xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-7 shadow-sm space-y-4 text-center">
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">
              تعذر تحميل الشاشة الحالية
            </h1>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full rounded-xl bg-[#064E3B] py-2.5 text-sm font-semibold text-white hover:bg-[#053d2e] transition-colors"
            >
              إعادة تحميل الصفحة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const ItqanRouter: React.FC = () => {
  const { user, bundle, activeSection, isRestoringSession } = useItqan();
  const [splashDone, setSplashDone] = useState(false);

  const handleSplashComplete = useCallback(() => {
    setSplashDone(true);
  }, []);

  if (!splashDone) {
    return <SplashAndOnboarding onComplete={handleSplashComplete} />;
  }

  if (isRestoringSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-6">
        <div className="w-full max-w-lg">
          <SkeletonRows rows={4} />
        </div>
      </div>
    );
  }

  if (!user || user.must_change_password === 1) {
    return <AuthPortal />;
  }

  const renderSection = () => {
    if (!bundle) {
      return (
        <div className="py-6">
          <SkeletonRows rows={6} />
        </div>
      );
    }

    switch (activeSection) {
      case 'dashboard':
        return <DashboardModule />;
      case 'centers':
        return <CentersModule />;
      case 'admins':
        return <AdminsModule />;
      case 'students':
        return <StudentsModule />;
      case 'teachers':
        return <TeachersModule />;
      case 'circles':
        return <CirclesModule />;
      case 'attendance':
        return <AttendanceModule />;
      case 'recitations':
        return <RecitationsModule />;
      case 'progress':
        return <QuranProgressAndPlansModule />;
      case 'exams':
        return <ExamsModule />;
      case 'certificates':
        return <CertificateStudioModule />;
      case 'admin_affairs':
        return <AdminAffairsModule />;
      case 'courses':
        return <CoursesModule />;
      case 'activities':
        return <ActivitiesModule />;
      case 'notifications':
        return <NotificationsModule />;
      case 'calendar':
        return <CalendarModule />;
      case 'reports':
        return <ReportsModule />;
      case 'import':
        return <BulkImportModule />;
      case 'communication':
        return <CommunicationModule />;
      case 'sync_backup':
        return <SyncAndBackupModule />;
      case 'audit_logs':
        return <AuditLogsModule />;
      case 'settings':
        return <SettingsModule />;
      default:
        return <DashboardModule />;
    }
  };

  return <AppShell>{renderSection()}</AppShell>;
};

export default function App() {
  return (
    <AppErrorBoundary>
      <ItqanProvider>
        <ItqanRouter />
      </ItqanProvider>
    </AppErrorBoundary>
  );
}
