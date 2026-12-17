/**
 * Run: node --test frontend/src/features/user/domain/profileIntro.test.js
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { herbalifeDateToDisplay, validateProfileIntro } from './profileIntro.js';

describe('herbalifeDateToDisplay', () => {
  it('shows dd/mm/yyyy as DD/MMM/YYYY', () => {
    assert.equal(herbalifeDateToDisplay('12/12/2003'), '12/DEC/2003');
    assert.equal(herbalifeDateToDisplay('01/01/2020'), '01/JAN/2020');
  });

  it('returns empty for incomplete or invalid dates', () => {
    assert.equal(herbalifeDateToDisplay(''), '');
    assert.equal(herbalifeDateToDisplay('12/1'), '');
    assert.equal(herbalifeDateToDisplay('12/13/2003'), '');
  });
});

describe('validateProfileIntro', () => {
  it('requires professional title when that key is asked', () => {
    assert.equal(
      validateProfileIntro({ professionalTitle: '  ' }, ['professionalTitle']),
      'Professional title is required.',
    );
    assert.equal(
      validateProfileIntro({ professionalTitle: 'Wellness coach' }, ['professionalTitle']),
      '',
    );
  });

  it('does not require professional title when only another key is asked', () => {
    assert.equal(validateProfileIntro({ instagram: '' }, ['instagram']), '');
  });
});
