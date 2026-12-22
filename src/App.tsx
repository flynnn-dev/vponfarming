import React from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from '@/context/AppContext';
import { MainLayout } from '@/layouts/MainLayout';
import { OverviewPage } from '@/pages/OverviewPage';
import { DevicesPage } from '@/pages/DevicesPage';
import { GroupsPage } from '@/pages/GroupsPage';
import { EmulatorManagerPage } from '@/pages/EmulatorManagerPage';
import { ResourceMonitorPage } from '@/pages/ResourceMonitorPage';
import { ApplicationsPage } from '@/pages/ApplicationsPage';
import { ContentWorkspacePage } from '@/pages/ContentWorkspacePage';
import { ActivityLogsPage } from '@/pages/ActivityLogsPage';
import { SettingsPage } from '@/pages/SettingsPage';

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen items-center justify-center bg-app p-8 text-primary">
          <div className="panel max-w-lg space-y-3 p-6">
            <h1 className="text-base font-semibold text-red-400">Unexpected UI Error</h1>
            <p className="font-mono text-xs text-secondary">{this.state.error.message}</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => this.setState({ error: null })}
            >
              Recover View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => (
  <ErrorBoundary>
    <AppProvider>
      <HashRouter>
        <Routes>
          <Route element={<MainLayout />}>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/devices" element={<DevicesPage />} />
            <Route path="/groups" element={<GroupsPage />} />
            <Route path="/emulators" element={<EmulatorManagerPage />} />
            <Route path="/resources" element={<ResourceMonitorPage />} />
            <Route path="/apps" element={<ApplicationsPage />} />
            <Route path="/content" element={<ContentWorkspacePage />} />
            <Route path="/logs" element={<ActivityLogsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </AppProvider>
  </ErrorBoundary>
);

export default App;
