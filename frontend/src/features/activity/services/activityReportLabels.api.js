/**
 * Activity Report Labels API (coach/co-coach member groups).
 */
import { getApiBaseUrl } from '../../../config/api.config.js';

/** Home Top-N / other keep-alive screens refetch when labels change. */
export const ACTIVITY_REPORT_LABELS_UPDATED_EVENT = 'wellness-activity-report-labels-updated';

export function notifyActivityReportLabelsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ACTIVITY_REPORT_LABELS_UPDATED_EVENT));
  }
}

function base() {
  return getApiBaseUrl();
}

async function readJson(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(data?.message || `Request failed (${res.status})`);
  }
  return data;
}

export async function listActivityReportLabels(userId) {
  const params = new URLSearchParams({ userId: String(userId) });
  const res = await fetch(`${base()}/api/activity/report/labels?${params}`, {
    cache: 'no-store',
  });
  return readJson(res);
}

export async function listEligibleActivityReportLabelMembers(userId) {
  const params = new URLSearchParams({ userId: String(userId), eligible: '1' });
  const res = await fetch(`${base()}/api/activity/report/labels?${params}`, {
    cache: 'no-store',
  });
  return readJson(res);
}

export async function getActivityReportLabel(userId, labelId) {
  const params = new URLSearchParams({ userId: String(userId) });
  const res = await fetch(`${base()}/api/activity/report/labels/${labelId}?${params}`, {
    cache: 'no-store',
  });
  return readJson(res);
}

export async function createActivityReportLabel(userId, { name, memberIds }) {
  const res = await fetch(`${base()}/api/activity/report/labels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, name, memberIds }),
  });
  const data = await readJson(res);
  notifyActivityReportLabelsUpdated();
  return data;
}

export async function updateActivityReportLabel(userId, labelId, { name, memberIds }) {
  const res = await fetch(`${base()}/api/activity/report/labels/${labelId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, name, memberIds }),
  });
  const data = await readJson(res);
  notifyActivityReportLabelsUpdated();
  return data;
}

export async function deleteActivityReportLabel(userId, labelId) {
  const params = new URLSearchParams({ userId: String(userId) });
  const res = await fetch(`${base()}/api/activity/report/labels/${labelId}?${params}`, {
    method: 'DELETE',
  });
  const data = await readJson(res);
  notifyActivityReportLabelsUpdated();
  return data;
}
