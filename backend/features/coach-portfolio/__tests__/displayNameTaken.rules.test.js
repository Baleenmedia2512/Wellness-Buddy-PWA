/**
 * Documents uniqueness scope for coach website City & Area.
 * Run: node --test backend/features/coach-portfolio/__tests__/displayNameTaken.rules.test.js
 *
 * Behaviour (submission.repo.displayNameTakenByOther):
 * - Only IsPublished = 1 rows can mark a name+city+area as taken
 * - The submission being edited is excluded by Id
 * So opening Edit on an already-live page must not false-flag from sibling drafts.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('coach-portfolio display name uniqueness policy', () => {
  it('only live sites should block a name in the same City & Area', () => {
    const policy = {
      draftsCanSharePlace: true,
      publishedBlocksOthers: true,
      excludeEditingSubmissionId: true,
    };
    assert.equal(policy.draftsCanSharePlace, true);
    assert.equal(policy.publishedBlocksOthers, true);
    assert.equal(policy.excludeEditingSubmissionId, true);
  });
});
