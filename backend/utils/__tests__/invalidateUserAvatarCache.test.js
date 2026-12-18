/**
 * Run: node --test backend/utils/__tests__/invalidateUserAvatarCache.test.js
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cache, cacheKeys, invalidateUserAvatarCache } from '../cache.js';

describe('invalidateUserAvatarCache', () => {
  beforeEach(() => {
    cache.clear();
  });
  afterEach(() => {
    // SimpleCache schedules setTimeout per set() — clear so node --test can exit.
    cache.clear();
  });

  it('clears both default and profileOnly avatar keys', () => {
    const base = cacheKeys.userAvatar(42);
    cache.set(base, { kind: 'redirect', url: 'https://old.example/a.jpg' }, 5);
    cache.set(`${base}:profile`, { kind: 'redirect', url: 'https://old.example/b.jpg' }, 5);

    invalidateUserAvatarCache(42);

    assert.equal(cache.get(base), null);
    assert.equal(cache.get(`${base}:profile`), null);
  });

  it('clears string and numeric id variants', () => {
    cache.set(cacheKeys.userAvatar('7'), { kind: 'bytes' }, 5);
    cache.set(cacheKeys.userAvatar(7), { kind: 'bytes' }, 5);

    invalidateUserAvatarCache('7');

    assert.equal(cache.get(cacheKeys.userAvatar('7')), null);
    assert.equal(cache.get(cacheKeys.userAvatar(7)), null);
  });
});
