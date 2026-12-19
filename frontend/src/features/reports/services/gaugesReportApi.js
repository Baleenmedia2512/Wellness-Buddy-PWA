import { apiFetch } from '../../../shared/services/apiFetch';

/**
 * A page of downline member cards (each member's own numbers per day of the week).
 * `search` narrows the list by name.
 * @param {{ coachId: number|string, weekStart?: string|null, scope?: 'direct'|'full', search?: string, page?: number }} args
 */
export async function fetchGaugesTeamReport({
  coachId,
  weekStart = null,
  scope = 'direct',
  search = '',
  page = 1,
}) {
  const params = new URLSearchParams();
  params.set('coachId', String(coachId));
  params.set('scope', scope);
  params.set('page', String(page));
  if (weekStart) params.set('weekStart', weekStart);
  if (search) params.set('search', search);
  params.set('_t', String(Date.now()));
  const response = await apiFetch(`/api/reports/gauges-report?${params.toString()}`, { cache: 'no-store' });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const err = new Error(data?.message || `Request failed (${response.status})`);
    err.status = response.status;
    throw err;
  }
  return data?.data || null;
}
