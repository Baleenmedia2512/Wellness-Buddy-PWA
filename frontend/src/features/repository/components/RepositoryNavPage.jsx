import React from 'react';
import { isFlagEnabled } from '../../../config/featureFlags';
import { REPOSITORY_FLAG } from '../domain/repository.rules';
import RepositoryPage from './RepositoryPage';

export default function RepositoryNavPage({ userId, allowedPages = null }) {
  if (!isFlagEnabled(REPOSITORY_FLAG)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Library is not available right now.
        </p>
      </div>
    );
  }

  return (
    <RepositoryPage
      userId={userId}
      allowedPages={allowedPages}
    />
  );
}
