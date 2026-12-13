/**
 * Run: node --test backend/shared/lib/__tests__/client-app-version.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getClientAppPlatform,
  getClientAppVersion,
  getClientAppVersionCode,
} from '../client-app-version.js';

describe('getClientAppVersion', () => {
  it('prefers X-App-Version header', () => {
    assert.equal(
      getClientAppVersion({
        headers: { 'x-app-version': '3.4.3' },
        query: { appVersion: '1.0.0' },
        body: { clientVersion: '2.0.0' },
      }),
      '3.4.3',
    );
  });

  it('falls back to query appVersion', () => {
    assert.equal(
      getClientAppVersion({ headers: {}, query: { appVersion: '3.4.1' } }),
      '3.4.1',
    );
  });

  it('falls back to body clientVersion', () => {
    assert.equal(
      getClientAppVersion({ headers: {}, query: {}, body: { clientVersion: '3.2.0' } }),
      '3.2.0',
    );
  });

  it('returns null when absent', () => {
    assert.equal(getClientAppVersion({ headers: {}, query: {}, body: {} }), null);
    assert.equal(getClientAppVersion(null), null);
  });
});

describe('getClientAppPlatform and getClientAppVersionCode', () => {
  it('prefers X-App-Platform header and falls back to User-Agent', () => {
    assert.equal(
      getClientAppPlatform({ headers: { 'x-app-platform': 'iOS' } }),
      'ios',
    );
    assert.equal(
      getClientAppPlatform({ headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' } }),
      'ios',
    );
    assert.equal(
      getClientAppPlatform({ headers: { 'user-agent': 'okhttp/4.12.0' } }),
      'android',
    );
    assert.equal(getClientAppPlatform({ headers: {} }), null);
  });

  it('extracts integer version code from header or query', () => {
    assert.equal(getClientAppVersionCode({ headers: { 'x-app-version-code': '95' } }), 95);
    assert.equal(getClientAppVersionCode({ query: { buildNumber: '91' } }), 91);
    assert.equal(getClientAppVersionCode({ headers: {} }), null);
  });
});
