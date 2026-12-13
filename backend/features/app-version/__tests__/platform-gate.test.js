/**
 * Run: node --test backend/features/app-version/__tests__/platform-gate.test.js
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionPolicy } from '../api/version-policy.handler.js';
import {
  APP_UPDATE_HTTP_STATUS,
  APP_UPDATE_REQUIRED_CODE,
  rejectIfAppVersionTooOld,
} from '../api/enforce-api.handler.js';

const ENV_KEYS = [
  'APP_VERSION_POLICY_ENABLED',
  'APP_VERSION_LATEST',
  'APP_VERSION_MIN_REQUIRED',
  'APP_VERSION_RECOMMENDED',
  'APP_VERSION_ENFORCE_API',
  'APP_VERSION_STORE_ANDROID',
  'APP_VERSION_STORE_IOS',
  'APP_VERSION_POLICY_ENABLED_ANDROID',
  'APP_VERSION_LATEST_ANDROID',
  'APP_VERSION_MIN_REQUIRED_ANDROID',
  'APP_VERSION_RECOMMENDED_ANDROID',
  'APP_VERSION_MIN_ANDROID_CODE',
  'APP_VERSION_ENFORCE_API_ANDROID',
  'APP_VERSION_FORCE_MESSAGE_ANDROID',
  'APP_VERSION_POLICY_ENABLED_IOS',
  'APP_VERSION_LATEST_IOS',
  'APP_VERSION_MIN_REQUIRED_IOS',
  'APP_VERSION_RECOMMENDED_IOS',
  'APP_VERSION_MIN_IOS_BUILD',
  'APP_VERSION_ENFORCE_API_IOS',
  'APP_VERSION_FORCE_MESSAGE_IOS',
];

function clearPolicyEnv() {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

function mockRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.payload = body;
      return this;
    },
  };
}

describe('independent Android and iOS version gates', () => {
  beforeEach(clearPolicyEnv);
  afterEach(clearPolicyEnv);

  it('allows gating Android 3.6.1 live while iOS stays on 3.6.0 in review', () => {
    process.env.APP_VERSION_STORE_ANDROID = 'https://play.example.com/app';
    process.env.APP_VERSION_STORE_IOS = 'https://apps.apple.com/app/id123';

    // Android approved and enforced
    process.env.APP_VERSION_LATEST_ANDROID = '3.6.1';
    process.env.APP_VERSION_MIN_REQUIRED_ANDROID = '3.6.1';
    process.env.APP_VERSION_ENFORCE_API_ANDROID = 'true';

    // iOS still waiting review
    process.env.APP_VERSION_LATEST_IOS = '3.6.0';
    process.env.APP_VERSION_MIN_REQUIRED_IOS = '3.6.0';
    process.env.APP_VERSION_ENFORCE_API_IOS = 'false';

    const androidPolicy = getVersionPolicy({ clientVersion: '3.6.0', platform: 'android', versionCode: 91 });
    assert.equal(androidPolicy.body.data.status, 'update_required');
    assert.equal(androidPolicy.body.data.storeUrl, 'https://play.example.com/app');

    const iosPolicy = getVersionPolicy({ clientVersion: '3.6.0', platform: 'ios', versionCode: 95 });
    assert.equal(iosPolicy.body.data.status, 'ok');
    assert.equal(iosPolicy.body.data.storeUrl, 'https://apps.apple.com/app/id123');

    const androidRes = mockRes();
    const androidBlocked = rejectIfAppVersionTooOld(
      { headers: { 'x-app-version': '3.6.0', 'x-app-platform': 'android' } },
      androidRes,
    );
    assert.equal(androidBlocked, true);
    assert.equal(androidRes.statusCode, APP_UPDATE_HTTP_STATUS);
    assert.equal(androidRes.payload.code, APP_UPDATE_REQUIRED_CODE);
    assert.equal(androidRes.payload.data.platform, 'android');

    const iosRes = mockRes();
    const iosBlocked = rejectIfAppVersionTooOld(
      { headers: { 'x-app-version': '3.6.0', 'x-app-platform': 'ios' } },
      iosRes,
    );
    assert.equal(iosBlocked, false);
  });

  it('infers platform from User-Agent for legacy store builds without X-App-Platform', () => {
    process.env.APP_VERSION_MIN_REQUIRED_ANDROID = '3.6.1';
    process.env.APP_VERSION_ENFORCE_API_ANDROID = 'true';
    process.env.APP_VERSION_MIN_REQUIRED_IOS = '3.6.0';
    process.env.APP_VERSION_ENFORCE_API_IOS = 'false';

    const legacyAndroidRes = mockRes();
    assert.equal(
      rejectIfAppVersionTooOld(
        { headers: { 'user-agent': 'okhttp/4.9.3 Android/14' } },
        legacyAndroidRes,
      ),
      true,
    );

    const legacyIosRes = mockRes();
    assert.equal(
      rejectIfAppVersionTooOld(
        { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' } },
        legacyIosRes,
      ),
      false,
    );
  });

  it('allows gating iOS 3.6.1 + min iOS build while Android stays on 3.6.0', () => {
    process.env.APP_VERSION_LATEST_IOS = '3.6.1';
    process.env.APP_VERSION_MIN_REQUIRED_IOS = '3.6.1';
    process.env.APP_VERSION_MIN_IOS_BUILD = '96';
    process.env.APP_VERSION_ENFORCE_API_IOS = 'true';

    process.env.APP_VERSION_LATEST_ANDROID = '3.6.0';
    process.env.APP_VERSION_MIN_REQUIRED_ANDROID = '3.6.0';
    process.env.APP_VERSION_ENFORCE_API_ANDROID = 'false';

    const iosOldBuildPolicy = getVersionPolicy({ clientVersion: '3.6.1', platform: 'ios', versionCode: 95 });
    assert.equal(iosOldBuildPolicy.body.data.status, 'update_required');

    const iosOldBuildRes = mockRes();
    assert.equal(
      rejectIfAppVersionTooOld(
        {
          headers: {
            'x-app-version': '3.6.1',
            'x-app-version-code': '95',
            'x-app-platform': 'ios',
          },
        },
        iosOldBuildRes,
      ),
      true,
    );
    assert.equal(iosOldBuildRes.payload.data.reason, 'below_ios_build');

    const iosValidRes = mockRes();
    assert.equal(
      rejectIfAppVersionTooOld(
        {
          headers: {
            'x-app-version': '3.6.1',
            'x-app-version-code': '96',
            'x-app-platform': 'ios',
          },
        },
        iosValidRes,
      ),
      false,
    );

    const androidPolicy = getVersionPolicy({ clientVersion: '3.6.0', platform: 'android', versionCode: 91 });
    assert.equal(androidPolicy.body.data.status, 'ok');
  });
});
