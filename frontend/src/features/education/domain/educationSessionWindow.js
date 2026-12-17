/**
 * Education capture-time helpers.
 * HALA uses a separate wellness-score window from other education sessions.
 */

function normalizeTime(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return raw.length === 5 ? `${raw}:00` : raw.slice(0, 8);
}

export function isTimeInsideWindow(timeHhMmSs, window) {
  if (!window?.start || !window?.end) return false;
  const t = normalizeTime(timeHhMmSs);
  if (!t) return false;
  return t >= normalizeTime(window.start) && t <= normalizeTime(window.end);
}

/** Allow a photo taken during Education hours or HALA hours (session is chosen after the photo). */
export function isEducationCaptureTimeAllowed(timeHhMmSs, educationWindow, halaWindow) {
  return (
    isTimeInsideWindow(timeHhMmSs, educationWindow)
    || isTimeInsideWindow(timeHhMmSs, halaWindow)
  );
}
