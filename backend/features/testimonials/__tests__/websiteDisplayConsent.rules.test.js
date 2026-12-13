/**
 * Run: node --test backend/features/testimonials/__tests__/websiteDisplayConsent.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canRequestDisplayConsent,
  hasWebsiteDisplayConsent,
  maskPhoneForDisplay,
  normalizeMemberPhoneToE164,
  parseWebsiteDisplayAgreed,
  WEBSITE_DISPLAY_OTP_MINUTES,
  websiteDisplayOtpRecipientKey,
} from '../domain/websiteDisplayConsent.rules.js';

describe('websiteDisplayConsent.rules', () => {
  it('builds stable otp recipient key', () => {
    assert.equal(
      websiteDisplayOtpRecipientKey(10, 55),
      'testimonial-website-display:10:55',
    );
  });

  it('requires coach-verified photo or video before consent OTP', () => {
    assert.equal(canRequestDisplayConsent({ status: 'pending', video_status: 'none' }), false);
    assert.equal(canRequestDisplayConsent({ status: 'verified', video_status: 'none' }), true);
    assert.equal(canRequestDisplayConsent({ status: 'incomplete', video_status: 'verified' }), true);
  });

  it('detects recorded consent_at', () => {
    assert.equal(hasWebsiteDisplayConsent({ status: 'verified' }), false);
    assert.equal(hasWebsiteDisplayConsent({ websiteDisplayConsentAt: '2026-11-09' }), true);
  });

  it('parses agreement checkbox payloads', () => {
    assert.equal(parseWebsiteDisplayAgreed(true), true);
    assert.equal(parseWebsiteDisplayAgreed('true'), true);
    assert.equal(parseWebsiteDisplayAgreed(false), false);
    assert.equal(parseWebsiteDisplayAgreed(undefined), false);
  });

  it('normalizes member phone numbers to E.164 and masks for SMS UI display', () => {
    assert.equal(normalizeMemberPhoneToE164('9876543210'), '+919876543210');
    assert.equal(normalizeMemberPhoneToE164('09876543210'), '+919876543210');
    assert.equal(normalizeMemberPhoneToE164('919876543210'), '+919876543210');
    assert.equal(normalizeMemberPhoneToE164('+91 98765-43210'), '+919876543210');
    assert.equal(normalizeMemberPhoneToE164('+14155552671'), '+14155552671');
    assert.equal(normalizeMemberPhoneToE164(''), null);
    assert.equal(normalizeMemberPhoneToE164('123'), null);
    assert.equal(maskPhoneForDisplay('+919876543210'), '••••••3210');
    assert.equal(WEBSITE_DISPLAY_OTP_MINUTES, 10);
  });
});
