/**
 * Avatar display version helpers — cache-bust /api/user/avatar after photo upload.
 * Run: node --test frontend/src/features/user/services/__tests__/avatarDisplayVersion.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_FAILED_RETRY_MS,
  buildUserAvatarUrl,
  bumpAvatarDisplayVersion,
  clearAvatarFailed,
  getAvatarDisplayVersion,
  isAvatarFailed,
  markAvatarFailed,
  pickShareAvatarSrc,
  resolveClientAvatarSrc,
  subscribeAvatarDisplayVersion,
} from '../avatarDisplayVersion.js';

describe('avatarDisplayVersion', () => {
  it('tracks failed avatar userIds and clears on bump or clear', () => {
    assert.equal(isAvatarFailed(101), false);
    markAvatarFailed(101);
    assert.equal(isAvatarFailed(101), true);
    assert.equal(isAvatarFailed('101'), true);
    assert.equal(isAvatarFailed(102), false);

    clearAvatarFailed(101);
    assert.equal(isAvatarFailed(101), false);

    markAvatarFailed(103);
    assert.equal(isAvatarFailed(103), true);
    bumpAvatarDisplayVersion();
    assert.equal(isAvatarFailed(103), false);
  });
  it('retries a failed avatar after the retry delay, gives up after max attempts', () => {
    const t0 = 1_000_000;
    markAvatarFailed(201, t0);
    assert.equal(isAvatarFailed(201, t0 + 1000), true);
    assert.equal(isAvatarFailed(201, t0 + AVATAR_FAILED_RETRY_MS + 1), false);

    markAvatarFailed(201, t0 + 40_000);
    markAvatarFailed(201, t0 + 80_000);
    assert.equal(isAvatarFailed(201, t0 + 80_000 + AVATAR_FAILED_RETRY_MS + 1), true);
    clearAvatarFailed(201);
  });

  it('bumps generation and notifies subscribers', () => {
    const before = getAvatarDisplayVersion();
    const seen = [];
    const unsubscribe = subscribeAvatarDisplayVersion((v) => seen.push(v));
    const next = bumpAvatarDisplayVersion();
    assert.equal(next, before + 1);
    assert.equal(getAvatarDisplayVersion(), next);
    assert.deepEqual(seen, [next]);
    unsubscribe();
    bumpAvatarDisplayVersion();
    assert.deepEqual(seen, [next]);
  });

  it('buildUserAvatarUrl omits &_v when generation is 0', () => {
    assert.equal(
      buildUserAvatarUrl('https://api.example', 42, 0),
      'https://api.example/api/user/avatar?userId=42',
    );
  });

  it('buildUserAvatarUrl appends &_v when generation > 0', () => {
    assert.equal(
      buildUserAvatarUrl('https://api.example', '7', 3),
      'https://api.example/api/user/avatar?userId=7&_v=3',
    );
  });

  it('buildUserAvatarUrl appends profileOnly=1 when the centre photo must stay off the circle', () => {
    assert.equal(
      buildUserAvatarUrl('https://api.example', 42, 0, { profileOnly: true }),
      'https://api.example/api/user/avatar?userId=42&profileOnly=1',
    );
  });

  it('buildUserAvatarUrl appends inline=1 for crop fallback', () => {
    assert.equal(
      buildUserAvatarUrl('https://api.example', 42, 0, { inline: true }),
      'https://api.example/api/user/avatar?userId=42&inline=1',
    );
  });

  it('buildUserAvatarUrl returns null without base or userId', () => {
    assert.equal(buildUserAvatarUrl('', 1, 1), null);
    assert.equal(buildUserAvatarUrl('https://api.example', null, 1), null);
    assert.equal(buildUserAvatarUrl('https://api.example', '', 1), null);
  });

  it('resolveClientAvatarSrc prefers data: URI then inline /api/user/avatar; ignores Google/R2 https', () => {
    assert.equal(
      resolveClientAvatarSrc({
        apiBaseUrl: 'https://api.example',
        userId: 9,
        version: 0,
        optimisticSrc: 'data:image/jpeg;base64,abc',
      }),
      'data:image/jpeg;base64,abc',
    );
    assert.equal(
      resolveClientAvatarSrc({
        apiBaseUrl: 'https://api.example',
        userId: 9,
        version: 2,
        optimisticSrc: 'https://lh3.googleusercontent.com/photo',
      }),
      'https://api.example/api/user/avatar?userId=9&_v=2&inline=1',
    );
    assert.equal(
      resolveClientAvatarSrc({
        apiBaseUrl: 'https://api.example',
        userId: 9,
        version: 0,
        optimisticSrc: 'https://lh3.googleusercontent.com/photo',
        failed: true,
      }),
      null,
    );
  });

  it('pickShareAvatarSrc prefers data URIs over R2 https for canvas', () => {
    assert.equal(
      pickShareAvatarSrc({
        savedProfileImage: 'https://r2.example/a.jpg',
        sharePhotoBase64: 'data:image/jpeg;base64,abc',
        photoURL: 'https://lh3.googleusercontent.com/x',
      }),
      'data:image/jpeg;base64,abc',
    );
    assert.equal(
      pickShareAvatarSrc({
        savedProfileImage: 'data:image/jpeg;base64,legacy',
        sharePhotoBase64: 'data:image/jpeg;base64,google',
      }),
      'data:image/jpeg;base64,legacy',
    );
    assert.equal(
      pickShareAvatarSrc({
        savedProfileImage: 'https://r2.example/a.jpg',
        photoURL: 'https://fallback',
      }),
      'https://r2.example/a.jpg',
    );
  });
});
