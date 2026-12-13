import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { shouldClearUnapprovedPhotosOnCancel } from '../domain/cancelApprovalPhotos.rules.js';

describe('shouldClearUnapprovedPhotosOnCancel', () => {
  it('clears a first upload that is still pending', () => {
    assert.equal(shouldClearUnapprovedPhotosOnCancel({
      snapshot: { status: 'incomplete', before_image_path: null, after_image_path: null },
      row: { status: 'pending', before_image_path: '9/before_1.jpg', after_image_path: '9/after_1.jpg' },
    }), true);
  });

  it('clears a pending upload when no baseline was saved', () => {
    assert.equal(shouldClearUnapprovedPhotosOnCancel({
      snapshot: null,
      row: { status: 'pending', otp_hash: 'x', before_image_path: '9/before_1.jpg' },
    }), true);
  });

  it('keeps a previously verified photo', () => {
    assert.equal(shouldClearUnapprovedPhotosOnCancel({
      snapshot: {
        status: 'verified',
        verified_at: '2026-01-01',
        before_image_path: '9/before_old.jpg',
        after_image_path: '9/after_old.jpg',
      },
      row: { status: 'pending', before_image_path: '9/before_new.jpg', after_image_path: '9/after_new.jpg' },
    }), false);
  });

  it('keeps the photo when cancel only undoes a non-photo edit', () => {
    assert.equal(shouldClearUnapprovedPhotosOnCancel({
      snapshot: {
        status: 'incomplete',
        before_image_path: '9/before_1.jpg',
        after_image_path: '9/after_1.jpg',
      },
      row: {
        status: 'pending',
        before_image_path: '9/before_1.jpg',
        after_image_path: '9/after_1.jpg',
      },
    }), false);
  });
});
