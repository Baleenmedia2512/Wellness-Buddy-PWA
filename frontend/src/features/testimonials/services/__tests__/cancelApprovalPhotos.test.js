import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { testimonialAfterApprovalCancel } from '../cancelApprovalPhotos.js';

describe('testimonialAfterApprovalCancel', () => {
  it('clears the uploaded photo when approval is cancelled before it was verified', () => {
    const next = testimonialAfterApprovalCancel(
      {
        status: 'pending',
        beforeImageUrl: 'https://cdn.example/new.jpg',
        afterImageUrl: 'https://cdn.example/new.jpg',
        hasPendingOtp: true,
      },
      { status: 'incomplete', beforeImageUrl: null, afterImageUrl: null },
    );
    assert.equal(next.beforeImageUrl, null);
    assert.equal(next.afterImageUrl, null);
    assert.equal(next.status, 'incomplete');
    assert.equal(next.hasPendingOtp, false);
  });

  it('clears the photo even if cancel response still says verified', () => {
    const next = testimonialAfterApprovalCancel(
      { status: 'pending', beforeImageUrl: 'https://cdn.example/new.jpg', afterImageUrl: 'https://cdn.example/new.jpg' },
      { status: 'incomplete', beforeImageUrl: null, afterImageUrl: null },
      { status: 'verified', beforeImageUrl: 'https://cdn.example/new.jpg', afterImageUrl: 'https://cdn.example/new.jpg' },
    );
    assert.equal(next.beforeImageUrl, null);
    assert.equal(next.afterImageUrl, null);
    assert.equal(next.status, 'incomplete');
  });

  it('restores the approved photo when a later edit is cancelled', () => {
    const next = testimonialAfterApprovalCancel(
      {
        status: 'pending',
        beforeImageUrl: 'https://cdn.example/new.jpg',
        afterImageUrl: 'https://cdn.example/new.jpg',
      },
      {
        status: 'verified',
        verifiedAt: '2026-01-01',
        beforeImageUrl: 'https://cdn.example/old.jpg',
        afterImageUrl: 'https://cdn.example/old-after.jpg',
      },
    );
    assert.equal(next.beforeImageUrl, 'https://cdn.example/old.jpg');
    assert.equal(next.afterImageUrl, 'https://cdn.example/old-after.jpg');
    assert.equal(next.status, 'verified');
  });
});
