import { apiFetch } from '../../../shared/services/apiFetch';

async function readJson(response) {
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
  return data;
}

/**
 * @param {number|string} userId
 * @param {string|null} [weekStart] YYYY-MM-DD; omitted → current week
 */
export async function fetchGaugesWeek(userId, weekStart = null) {
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  if (weekStart) params.set('weekStart', weekStart);
  params.set('_t', String(Date.now()));
  const response = await apiFetch(`/api/gauges/week?${params.toString()}`, { cache: 'no-store' });
  const data = await readJson(response);
  return data?.data || null;
}

/**
 * Save today's counts (server rejects any other date).
 * @param {{ userId: number|string, date: string, values: Record<string, number|null> }} args
 */
export async function saveGaugesDay({ userId, date, values }) {
  const response = await apiFetch('/api/gauges/day', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, date, ...values }),
  });
  const data = await readJson(response);
  return data?.data || null;
}
