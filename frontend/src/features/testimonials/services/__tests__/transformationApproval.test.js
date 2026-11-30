/**
 * Run: node --test frontend/src/features/testimonials/services/__tests__/transformationApproval.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isUsableDurationText,
  isPlaceholderDurationText,
  liveWeightDiffKg,
  isTransformationWeightLoss,
  canShareTransformationPhoto,
  hasApprovalReadyBeforePhoto,
  hasDistinctTransformationAfter,
  hasStoredTransformationBefore,
  hasStoredTransformationPhotoCard,
  resolveInitialTransformationUploadMode,
} from '../testimonialFormUtils.js';

describe('duration usability', () => {
  it('accepts API-shaped duration and rejects stubs', () => {
    assert.equal(isUsableDurationText('3 months'), true);
    assert.equal(isUsableDurationText('1 days'), true);
    assert.equal(isUsableDurationText('—'), false);
    assert.equal(isUsableDurationText('2 weeks'), false);
    assert.equal(isPlaceholderDurationText('—'), true);
    assert.equal(isPlaceholderDurationText('3 months'), false);
  });
});

describe('liveWeightDiffKg', () => {
  it('uses on-screen weights so draft after-weight still counts', () => {
    assert.equal(liveWeightDiffKg(75, 73), '2.0');
    assert.equal(liveWeightDiffKg(75, 75), null);
    assert.equal(liveWeightDiffKg(75, null), null);
  });
});

describe('isTransformationWeightLoss', () => {
  it('follows real delta even when goalType would say gain', () => {
    assert.equal(isTransformationWeightLoss(90.9, 60.8), true);
    assert.equal(isTransformationWeightLoss(60, 70), false);
    assert.equal(isTransformationWeightLoss(75, 75), null);
  });
});

describe('canShareTransformationPhoto', () => {
  it('allows share only when coach-verified and Before image is present', () => {
    assert.equal(canShareTransformationPhoto({
      status: 'verified',
      beforeImageUrl: 'https://cdn.example/b.jpg',
    }), true);
    assert.equal(canShareTransformationPhoto({
      beforeImageUrl: 'https://cdn.example/before.jpg',
    }), false);
    assert.equal(canShareTransformationPhoto({
      status: 'pending',
      beforeImageUrl: 'https://cdn.example/before.jpg',
    }), false);
    assert.equal(canShareTransformationPhoto({
      status: 'incomplete',
      beforeImageUrl: 'https://cdn.example/before.jpg',
    }), false);
    assert.equal(canShareTransformationPhoto({
      status: 'rejected',
      beforeImageUrl: 'https://cdn.example/before.jpg',
    }), false);
    assert.equal(canShareTransformationPhoto({
      status: 'verified',
      coachRejected: true,
      beforeImageUrl: 'https://cdn.example/before.jpg',
    }), false);
    assert.equal(canShareTransformationPhoto({
      status: 'verified',
      beforeImageUrl: 'https://cdn.example/b.jpg',
      hasPendingOtp: true,
    }), false);
    assert.equal(canShareTransformationPhoto({
      status: 'verified',
      beforeImageUrl: 'https://cdn.example/b.jpg',
      otpPending: true,
    }), false);
    assert.equal(canShareTransformationPhoto({ status: 'verified' }), false);
    assert.equal(canShareTransformationPhoto(null), false);
  });
});

describe('approval-ready Transformation photos', () => {
  it('rejects profile-seeded URLs as stored photo cards', () => {
    assert.equal(hasStoredTransformationPhotoCard({
      beforeImageUrl: 'https://cdn.example/left.jpg',
      afterImageUrl: 'https://cdn.example/left.jpg',
      photosFromProfileSeed: true,
    }), false);
    assert.equal(hasStoredTransformationPhotoCard({
      id: 9,
      beforeImageUrl: 'https://cdn.example/before.jpg',
      afterImageUrl: 'https://cdn.example/after.jpg',
    }), true);
  });

  it('accepts the photo already showing on the card', () => {
    const seeded = {
      photosFromProfileSeed: true,
      beforeImageUrl: 'https://cdn.example/left.jpg',
      afterImageUrl: 'https://cdn.example/left.jpg',
    };
    assert.equal(hasApprovalReadyBeforePhoto({ testimonial: seeded }), true);
    assert.equal(hasApprovalReadyBeforePhoto({
      testimonial: seeded,
      draftBefore: { imageBase64: 'abc' },
    }), true);
  });

  it('accepts a stored Transformation Before for re-submit OTP', () => {
    assert.equal(hasApprovalReadyBeforePhoto({
      testimonial: {
        id: 3,
        beforeImageUrl: 'https://cdn.example/before.jpg',
      },
    }), true);
  });

  it('accepts a saved Before even when the profile-seed flag is still set', () => {
    const saved = {
      id: 4,
      photosFromProfileSeed: true,
      beforeImagePath: '4/before_1700000000000.jpg',
      beforeImageUrl: 'https://cdn.example/before.jpg',
      afterImagePath: '4/4_video_only_placeholder.jpg',
      afterImageUrl: null,
    };
    assert.equal(hasStoredTransformationBefore(saved), true);
    assert.equal(hasApprovalReadyBeforePhoto({ testimonial: saved }), true);
    assert.equal(hasDistinctTransformationAfter(saved), false);
    assert.equal(hasStoredTransformationPhotoCard(saved), false);
  });

  it('does not treat the same file as both Before and After', () => {
    const cloned = {
      id: 5,
      beforeImagePath: '5/before_1700000000000.jpg',
      afterImagePath: '5/before_1700000000000.jpg',
      beforeImageUrl: 'https://cdn.example/before.jpg',
      afterImageUrl: 'https://cdn.example/before.jpg',
    };
    assert.equal(hasDistinctTransformationAfter(cloned), false);
    assert.equal(hasStoredTransformationPhotoCard(cloned), false);
  });

  it('accepts two different Transformation files loaded from the database', () => {
    const pair = {
      id: 6,
      beforeImagePath: '6/before_1700000000000.jpg',
      afterImagePath: '6/after_1700000001000.jpg',
      beforeImageUrl: 'https://cdn.example/before.jpg',
      afterImageUrl: 'https://cdn.example/after.jpg',
    };
    assert.equal(hasDistinctTransformationAfter(pair), true);
    assert.equal(hasStoredTransformationPhotoCard(pair), true);
    assert.equal(hasApprovalReadyBeforePhoto({ testimonial: pair }), true);
  });
});

describe('resolveInitialTransformationUploadMode', () => {
  it('defaults to collage when empty or profile-seeded, and normal for distinct Before/After pairs', () => {
    assert.equal(resolveInitialTransformationUploadMode(null), 'collage');
    assert.equal(resolveInitialTransformationUploadMode({
      beforeImageUrl: 'https://cdn.example/left.jpg',
      afterImageUrl: 'https://cdn.example/left.jpg',
      photosFromProfileSeed: true,
    }), 'collage');
    assert.equal(resolveInitialTransformationUploadMode({
      id: 7,
      beforeImagePath: '7/collage_before_1.jpg',
      afterImagePath: '7/collage_after_1.jpg',
      shareAsCollage: true,
    }), 'collage');
    assert.equal(resolveInitialTransformationUploadMode({
      id: 8,
      beforeImagePath: '8/before_1.jpg',
      afterImagePath: '8/after_2.jpg',
      beforeImageUrl: 'https://cdn.example/before.jpg',
      afterImageUrl: 'https://cdn.example/after.jpg',
      shareAsCollage: false,
    }), 'normal');
  });
});
