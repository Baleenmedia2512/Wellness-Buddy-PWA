/**
 * Run: node --test backend/features/coach-portfolio/__tests__/applyLiveProfileToPublicPage.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyLiveProfileToPublicPage } from '../domain/applyLiveProfileToPublicPage.js';

describe('applyLiveProfileToPublicPage', () => {
  it('overlays live title and about from profile intro and clears stale uniqueApproach', () => {
    const page = {
      title: 'Form Title',
      background: 'Old form about text',
      uniqueApproach: 'Old form about text',
    };
    applyLiveProfileToPublicPage(page, {
      professionalTitle: 'Wellness Coach',
      aboutMe: 'I help members build daily habits.',
      linkedin: 'https://linkedin.com/in/coach-demo',
    });
    assert.equal(page.title, 'Wellness Coach');
    assert.match(page.background, /daily habits/);
    assert.equal(page.uniqueApproach, '');
    assert.equal(page.social.linkedin, 'https://linkedin.com/in/coach-demo');
  });

  it('leaves page unchanged when intro is empty', () => {
    const page = { title: 'Keep', background: 'Keep about' };
    applyLiveProfileToPublicPage(page, null);
    applyLiveProfileToPublicPage(page, { professionalTitle: '', aboutMe: '' });
    assert.equal(page.title, 'Keep');
    assert.equal(page.background, 'Keep about');
  });
});
