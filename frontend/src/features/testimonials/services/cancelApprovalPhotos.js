/**
 * What the Transformation card should show after the member cancels approval.
 * An approved photo stays. A photo that was never approved is cleared.
 */

export function approvalCancelKeepsPhotos(record) {
  if (!record || typeof record !== 'object') return false;
  return record.status === 'verified' || Boolean(record.verifiedAt);
}

const HIDE_SEED_PREFIX = 'transformation_hide_seed_';

export function hideProfileSeedKey(userId) {
  return `${HIDE_SEED_PREFIX}${userId}`;
}

/** After cancel, do not put the Profile photo back into the empty Transformation card. */
export function markCancelledPhotoHidden(userId) {
  if (!userId) return;
  try { localStorage.setItem(hideProfileSeedKey(userId), '1'); } catch { /* ignore */ }
}

export function clearCancelledPhotoHidden(userId) {
  if (!userId) return;
  try { localStorage.removeItem(hideProfileSeedKey(userId)); } catch { /* ignore */ }
}

export function isCancelledPhotoHidden(userId) {
  if (!userId) return false;
  try { return localStorage.getItem(hideProfileSeedKey(userId)) === '1'; } catch { return false; }
}

/**
 * @param {object|null|undefined} testimonial current card
 * @param {object|null|undefined} baseline state from before Submit for Approval
 * @param {object|null|undefined} reverted server row after cancel, if any
 */
export function testimonialAfterApprovalCancel(testimonial, baseline, reverted = null) {
  const source = reverted || baseline || null;
  // Keep the photo only when it was already approved before this submit.
  // A cancel response that marks the new upload verified must not put it back.
  const keep = approvalCancelKeepsPhotos(baseline)
    || (!baseline && approvalCancelKeepsPhotos(reverted));
  return {
    ...(testimonial || {}),
    ...(source || {}),
    ...(keep ? {} : {
      beforeImageUrl: null,
      afterImageUrl: null,
      beforeImagePath: null,
      afterImagePath: null,
      photosFromProfileSeed: false,
    }),
    status: keep ? (source?.status || baseline?.status || 'verified') : 'incomplete',
    hasPendingOtp: false,
    otpPending: false,
    otpExpired: false,
    otpExpiresAt: null,
  };
}
