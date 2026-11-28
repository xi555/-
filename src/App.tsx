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

const ItqanRouter: React.FC = () => {
  const { user, bundle, activeSection } = useItqan();
  const [splashDone, setSplashDone] = useState(false);

  const handleSplashComplete = useCallback(() => {
    setSplashDone(true);
  }, []);

  if (!splashDone) {
    return <SplashAndOnboarding onComplete={handleSplashComplete} />;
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
    <ItqanProvider>
      <ItqanRouter />
    </ItqanProvider>
  );
}
