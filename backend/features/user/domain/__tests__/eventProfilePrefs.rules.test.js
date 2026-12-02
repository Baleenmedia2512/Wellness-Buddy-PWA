/**
 * Run: node --test backend/features/user/domain/__tests__/eventProfilePrefs.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEventProfilePrefs } from '../eventProfilePrefs.rules.js';

describe('normalizeEventProfilePrefs', () => {
  it('normalises listed options, accepts any valid city, and clears blanks', () => {
    assert.deepEqual(
      normalizeEventProfilePrefs({
        eventTranslation: 'tamil',
        eventYourCity: 'chennai',
        eventLevel: 'associate',
      }),
      {
        eventTranslation: 'TAMIL',
        eventYourCity: 'CHENNAI',
        eventLevel: 'ASSOCIATE',
      },
    );
    assert.deepEqual(
      normalizeEventProfilePrefs({
        eventTranslation: '',
        eventYourCity: '  Tirunelveli  ',
        eventLevel: undefined,
      }),
      {
        eventTranslation: null,
        eventYourCity: 'TIRUNELVELI',
        eventLevel: undefined,
      },
    );
    assert.deepEqual(
      normalizeEventProfilePrefs({
        eventTranslation: undefined,
        eventYourCity: '   ',
        eventLevel: undefined,
      }),
      {
        eventTranslation: undefined,
        eventYourCity: null,
        eventLevel: undefined,
      },
    );
    assert.equal(
      normalizeEventProfilePrefs({ eventYourCity: 'X'.repeat(41) }).eventYourCity,
      null,
    );
  });
});
