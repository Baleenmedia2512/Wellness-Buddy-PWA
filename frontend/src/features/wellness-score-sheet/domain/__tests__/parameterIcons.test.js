/**
 * Run: node --test frontend/src/features/wellness-score-sheet/domain/__tests__/parameterIcons.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getScoringModeHint } from '../parameterIcons.js';

describe('getScoringModeHint', () => {
  it('good habit post is any time today, not a window', () => {
    const hint = getScoringModeHint('binary', 'good_habit_post');
    assert.match(hint, /any time today/i);
    assert.equal(/between/i.test(hint), false);
  });

  it('hala post hint uses the HALA time window', () => {
    const hint = getScoringModeHint('binary', 'hala_post', 'loss', {
      timeWindows: {
        education: { start: '07:15:00', end: '08:45:00' },
        hala: { start: '05:15:00', end: '06:00:00' },
      },
    });
    assert.match(hint, /5:15 AM/i);
    assert.match(hint, /6:00 AM/i);
  });
});

