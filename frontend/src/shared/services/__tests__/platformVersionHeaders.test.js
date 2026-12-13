/**
 * Run: node --test frontend/src/shared/services/__tests__/platformVersionHeaders.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import APP_VERSION, { getAppVersionForPlatform } from '../../../config/version.js';
import {
  APP_PLATFORM_HEADER,
  APP_VERSION_CODE_HEADER,
  APP_VERSION_HEADER,
  getAppVersionHeaders,
} from '../apiFetch.js';
import { getClientVersionPayload } from '../appVersionPolicy.api.js';

describe('platform-specific app version & API headers', () => {
  it('resolves Android and iOS version/build numbers independently', () => {
    const androidInfo = getAppVersionForPlatform('android');
    assert.equal(androidInfo.version, APP_VERSION.PLATFORMS.ANDROID.versionName);
    assert.equal(androidInfo.versionCode, APP_VERSION.PLATFORMS.ANDROID.versionCode);

    const iosInfo = getAppVersionForPlatform('ios');
    assert.equal(iosInfo.version, APP_VERSION.PLATFORMS.IOS.versionName);
    assert.equal(iosInfo.versionCode, APP_VERSION.IOS_BUILD_NUMBER);
  });

  it('attaches X-App-Platform alongside X-App-Version and X-App-Version-Code', () => {
    const androidHeaders = getAppVersionHeaders('android');
    assert.equal(androidHeaders[APP_PLATFORM_HEADER], 'android');
    assert.equal(androidHeaders[APP_VERSION_HEADER], APP_VERSION.PLATFORMS.ANDROID.versionName);
    assert.equal(androidHeaders[APP_VERSION_CODE_HEADER], String(APP_VERSION.PLATFORMS.ANDROID.versionCode));

    const iosHeaders = getAppVersionHeaders('ios');
    assert.equal(iosHeaders[APP_PLATFORM_HEADER], 'ios');
    assert.equal(iosHeaders[APP_VERSION_HEADER], APP_VERSION.PLATFORMS.IOS.versionName);
    assert.equal(iosHeaders[APP_VERSION_CODE_HEADER], String(APP_VERSION.IOS_BUILD_NUMBER));

    const payload = getClientVersionPayload('ios');
    assert.equal(payload.platform, 'ios');
    assert.equal(payload.versionCode, APP_VERSION.IOS_BUILD_NUMBER);
  });
});
