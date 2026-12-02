/**
 * Run: node --test frontend/src/features/user/domain/dateOfBirth.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ageFromDateOfBirth,
  dobToIso,
  formatDobDisplay,
  normalizeDateOfBirthIso,
  parseDobDisplay,
} from './dateOfBirth.js';

describe('dateOfBirth (frontend)', () => {
  it('normalizes Aadhaar DOB formats', () => {
    assert.equal(normalizeDateOfBirthIso('1990-05-15'), '1990-05-15');
    assert.equal(normalizeDateOfBirthIso('15/05/1990'), '1990-05-15');
  });

  it('formats stored DOB as DD/MMM/YYYY', () => {
    assert.equal(formatDobDisplay('2003-12-12'), '12/DEC/2003');
    assert.equal(formatDobDisplay('2003-01-05'), '05/JAN/2003');
    assert.equal(formatDobDisplay('05/01/2003'), '05/JAN/2003');
    assert.equal(formatDobDisplay(''), '');
    assert.equal(formatDobDisplay('2003-13-01'), '');
  });

  it('parses typed DOB text to yyyy-MM-dd', () => {
    assert.equal(parseDobDisplay('12/DEC/2003'), '2003-12-12');
    assert.equal(parseDobDisplay('12/dec/2003'), '2003-12-12');
    assert.equal(parseDobDisplay('5/jan/2003'), '2003-01-05');
    assert.equal(parseDobDisplay('12/12/2003'), '2003-12-12');
    assert.equal(parseDobDisplay('12/DEC/200'), '');
    assert.equal(parseDobDisplay('31/FEB/2003'), '');
    assert.equal(parseDobDisplay('12/XYZ/2003'), '');
    assert.equal(parseDobDisplay(''), '');
  });

  it('converts stored DOB to ISO for the picker', () => {
    assert.equal(dobToIso('2003-12-12'), '2003-12-12');
    assert.equal(dobToIso('12/12/2003'), '2003-12-12');
    assert.equal(dobToIso(''), '');
  });

  it('derives age from DOB', () => {
    const now = new Date('2026-11-26T06:00:00.000Z');
    assert.equal(ageFromDateOfBirth('2000-11-26', now), 26);
    assert.equal(ageFromDateOfBirth('2000-11-27', now), 25);
  });
});
