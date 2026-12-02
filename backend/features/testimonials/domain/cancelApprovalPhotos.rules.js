/**
 * Cancel of Submit for Approval.
 * A verified Transformation photo is restored.
 * A photo that was never approved is removed so the card does not keep
 * the upload the member just cancelled.
 */

function isVerifiedSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  return snapshot.status === 'verified'
    || Boolean(snapshot.verifiedAt || snapshot.verified_at);
}

function pathOf(record, camel, snake) {
  if (!record || typeof record !== 'object') return null;
  const value = record[camel] ?? record[snake];
  return value == null || value === '' ? null : String(value);
}

/**
 * @param {{ snapshot?: object|null, row?: object|null }} input
 * @returns {boolean}
 */
export function shouldClearUnapprovedPhotosOnCancel({ snapshot = null, row = null } = {}) {
  if (isVerifiedSnapshot(snapshot) || isVerifiedSnapshot(row) || row?.verified_at) {
    return false;
  }
  if (!row) return false;
  if (!snapshot) {
    return row.status === 'pending' || Boolean(row.otp_hash);
  }
  const snapBefore = pathOf(snapshot, 'beforeImagePath', 'before_image_path');
  const snapAfter = pathOf(snapshot, 'afterImagePath', 'after_image_path');
  const rowBefore = pathOf(row, 'beforeImagePath', 'before_image_path');
  const rowAfter = pathOf(row, 'afterImagePath', 'after_image_path');
  return snapBefore !== rowBefore || snapAfter !== rowAfter;
}
