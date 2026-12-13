/**
 * Cross-device WhatsApp share baseline state for wellness_score_daily_table.
 * Mirrors frontend advanceWellnessScoreBaseline so DB & device stay aligned.
 */

export function normalizeShareEarned(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.round(n));
}

export function formatShareBaselineState({
  ymd,
  lastSharedEarned,
  prevSharedEarned,
  sharedAt = null,
}) {
  const last = normalizeShareEarned(lastSharedEarned);
  if (!ymd || last == null) return null;
  const prev = normalizeShareEarned(prevSharedEarned);
  let sharedAtMs = null;
  if (sharedAt instanceof Date) {
    sharedAtMs = Number.isNaN(sharedAt.getTime()) ? null : sharedAt.getTime();
  } else if (sharedAt != null && sharedAt !== '') {
    const parsed = typeof sharedAt === 'number'
      ? sharedAt
      : Date.parse(String(sharedAt));
    sharedAtMs = Number.isFinite(parsed) ? parsed : null;
  }
  return {
    ymd: String(ymd),
    last,
    prev,
    ...(sharedAtMs != null ? { sharedAt: sharedAtMs } : {}),
  };
}

export function computeNextShareBaseline({
  existingLast = null,
  existingPrev = null,
  earned,
}) {
  const current = normalizeShareEarned(earned);
  const last = normalizeShareEarned(existingLast);
  const prev = normalizeShareEarned(existingPrev);
  if (current == null) {
    return { last, prev, changed: false };
  }
  if (last == null) {
    return { last: current, prev: null, changed: true };
  }
  if (last === current) {
    if (prev === current) {
      return { last, prev, changed: false };
    }
    return { last, prev: current, changed: true };
  }
  return { last: current, prev: last, changed: true };
}
