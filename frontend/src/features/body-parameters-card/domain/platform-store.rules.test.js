/**
 * platform-store.rules.test.js
 * Run: node --test frontend/src/features/body-parameters-card/domain/platform-store.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOnboardingShareUrl,
  buildShareCaptionForImage,
  getStoreLink,
  STORE_LINKS,
} from './platform-store.rules.js';

describe('platform-store.rules', () => {
  describe('buildOnboardingShareUrl', () => {
    it('returns /share on the API host without tokens', () => {
      assert.equal(
        buildOnboardingShareUrl('https://api.example.com/'),
        'https://api.example.com/share',
      );
    });

    it('falls back to web landing when base is empty', () => {
      assert.equal(buildOnboardingShareUrl(''), STORE_LINKS.web);
    });
  });

  describe('buildShareCaptionForImage', () => {
    it('greets the member, names the coach, and includes venue without a share URL', () => {
      const text = buildShareCaptionForImage('ALI', 'Chromepet', 'YASHEER');
      assert.equal(
        text,
        [
          'Hi ALI, This is Wellness Coach YASHEER.',
          '',
          "It was good to meet you at the fat camp in Chromepet. I'm enclosing your body composition metrics herewith.",
        ].join('\n'),
      );
      assert.equal(text.includes('/share'), false);
      assert.equal(text.includes('http'), false);
    });

    it('keeps the coach full profile name after Wellness Coach', () => {
      const text = buildShareCaptionForImage('RANJITHA', 'Dhegaalayam', 'BALAJI SEKAR');
      assert.ok(text.startsWith('Hi RANJITHA, This is Wellness Coach BALAJI SEKAR.'));
      assert.equal(text.includes('This is BALAJI.'), false);
    });

    it('omits venue phrase when venue is empty', () => {
      const text = buildShareCaptionForImage('ALI', '', 'YASHEER');
      assert.ok(text.startsWith('Hi ALI, This is Wellness Coach YASHEER.'));
      assert.ok(text.includes('at the fat camp.'));
      assert.equal(text.includes('fat camp in '), false);
    });

    it('falls back when name or coach is missing', () => {
      const text = buildShareCaptionForImage('', 'Chromepet', '');
      assert.ok(text.startsWith('Hi there, This is your coach.'));
    });

    it('ends with the club location link when the coach has a club', () => {
      const text = buildShareCaptionForImage(
        'ALI', 'Chromepet', 'YASHEER', 'https://maps.google.com/?q=12.97,77.59',
      );
      assert.ok(text.endsWith(
        [
          "It was good to meet you at the fat camp in Chromepet. I'm enclosing your body composition metrics herewith.",
          '',
          '📍 Click here for exact location:',
          'https://maps.google.com/?q=12.97,77.59',
        ].join('\n'),
      ));
    });

    it('omits the location line without a valid https link', () => {
      for (const link of [null, '', '   ', 'javascript:alert(1)', 'http://maps.google.com/?q=1,1']) {
        const text = buildShareCaptionForImage('ALI', 'Chromepet', 'YASHEER', link);
        assert.equal(text.includes('exact location'), false);
      }
    });
  });

  describe('getStoreLink', () => {
    it('maps android and ios to store URLs', () => {
      assert.equal(getStoreLink('android'), STORE_LINKS.android);
      assert.equal(getStoreLink('ios'), STORE_LINKS.ios);
    });
  });
});
