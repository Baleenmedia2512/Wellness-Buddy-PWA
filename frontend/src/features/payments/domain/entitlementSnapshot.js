/**
 * Trial / report entitlement snapshot per member.
 * Access is none | trial | ended. A failed check does not write.
 */

export function blankEntitlement() {
  return {
    access: 'none',
    trialDaysLeft: null,
    trialExpiresAtDisplay: null,
    canSeeReportDetails: false,
    canUseHostTools: false,
    reportLoaded: false,
    confirmedAt: null,
  };
}

/**
 * @param {unknown} raw
 * @returns {'none'|'trial'|'ended'}
 */
export function normalizeAccess(raw) {
  const access = typeof raw === 'string' ? raw : 'none';
  if (access === 'trial' || access === 'ended' || access === 'none') return access;
  return 'none';
}

/**
 * @param {unknown} raw
 */
export function snapshotFromStored(raw) {
  const stored = raw && typeof raw === 'object' ? raw : {};
  const access = normalizeAccess(stored.access);
  const open = access === 'trial'
    || stored.canSeeReportDetails === true
    || stored.canUseHostTools === true;
  return {
    access,
    trialDaysLeft: Number.isFinite(Number(stored.trialDaysLeft)) ? Number(stored.trialDaysLeft) : null,
    trialExpiresAtDisplay: typeof stored.trialExpiresAtDisplay === 'string' && stored.trialExpiresAtDisplay.trim()
      ? stored.trialExpiresAtDisplay.trim()
      : null,
    canSeeReportDetails: open || access === 'trial',
    canUseHostTools: open || access === 'trial',
    reportLoaded: stored.reportLoaded === true,
    confirmedAt: Number.isFinite(Number(stored.confirmedAt)) ? Number(stored.confirmedAt) : null,
  };
}

/**
 * Display freshness. Trial rows are not auto-expired here — the server is source of truth.
 * @param {object|null|undefined} snapshot
 * @param {number} [_nowMs]
 */
export function applyEntitlementFreshness(snapshot, _nowMs) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : blankEntitlement();
  return snap;
}

function applyReport(snapshot, report) {
  const access = normalizeAccess(report?.access);
  const open = access === 'trial'
    || report?.canSeeDetails === true
    || report?.canUseHostTools === true;
  const daysLeft = Number.isFinite(Number(report?.daysLeft)) ? Number(report.daysLeft) : null;
  const expiresAtDisplay = typeof report?.expiresAtDisplay === 'string' && report.expiresAtDisplay.trim()
    ? report.expiresAtDisplay.trim()
    : null;
  return {
    ...snapshot,
    access,
    trialDaysLeft: access === 'trial' || access === 'ended' ? daysLeft : null,
    trialExpiresAtDisplay: access === 'trial'
      ? (expiresAtDisplay || snapshot.trialExpiresAtDisplay)
      : null,
    canSeeReportDetails: open || access === 'trial',
    canUseHostTools: open || access === 'trial',
    reportLoaded: true,
  };
}

/**
 * @param {object|null|undefined} previous
 * @param {unknown} answer null, or an entitlement packet with report
 * @returns {{ status: object, write: boolean }}
 */
export function reduceEntitlement(previous, answer) {
  const prev = snapshotFromStored(previous);
  if (answer == null) return { status: prev, write: false };

  if (answer && answer.entitlementPacket === true) {
    if (answer.reportConfirmed !== true) {
      return { status: prev, write: false };
    }
    let next = { ...prev };
    if (answer.report) {
      next = applyReport(next, answer.report);
    }
    return { status: next, write: true };
  }

  // Direct report payload (no packet wrapper)
  if (answer && typeof answer === 'object' && typeof answer.access === 'string') {
    return { status: applyReport(prev, answer), write: true };
  }

  return { status: prev, write: false };
}
