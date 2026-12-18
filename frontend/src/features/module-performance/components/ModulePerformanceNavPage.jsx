import React from 'react';
import { isFlagEnabled } from '../../../config/featureFlags';
import { MODULE_PERFORMANCE_FLAG } from '../domain/modulePerformance.rules';
import ModulePerformanceMonitorPage from './ModulePerformanceMonitorPage';

export default function ModulePerformanceNavPage({
  user,
  userRole,
  teamSearchRefreshKey = 0,
}) {
  if (!isFlagEnabled(MODULE_PERFORMANCE_FLAG)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Module Performance Monitor is not available right now.
        </p>
      </div>
    );
  }

  return (
    <ModulePerformanceMonitorPage
      user={user}
      userRole={userRole}
      teamSearchRefreshKey={teamSearchRefreshKey}
    />
  );
}
