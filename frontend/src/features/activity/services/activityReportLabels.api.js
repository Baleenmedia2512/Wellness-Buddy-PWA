/**
 * Activity Report Labels API (coach/co-coach member groups).
 */
import { getApiBaseUrl } from '../../../config/api.config.js';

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
  return readJson(res);
}

export async function updateActivityReportLabel(userId, labelId, { name, memberIds }) {
  const res = await fetch(`${base()}/api/activity/report/labels/${labelId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, name, memberIds }),
  });
  return readJson(res);
}

export async function deleteActivityReportLabel(userId, labelId) {
  const params = new URLSearchParams({ userId: String(userId) });
  const res = await fetch(`${base()}/api/activity/report/labels/${labelId}?${params}`, {
    method: 'DELETE',
  });
  return readJson(res);
}
