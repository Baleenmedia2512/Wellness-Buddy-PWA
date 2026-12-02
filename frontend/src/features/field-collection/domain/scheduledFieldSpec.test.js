/**
 * Run: node --test frontend/src/features/field-collection/domain/scheduledFieldSpec.test.js
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHOICE_FIELD_SPECS,
  NUMERIC_FIELD_SPECS,
  blockingPromptBanner,
  buildScheduledFieldUpdate,
  numericFieldLabel,
} from './scheduledFieldSpec.js';

describe('scheduledFieldSpec', () => {
  it('exposes diet as a choice field with dietType options, not a cm measurement', () => {
    assert.equal(NUMERIC_FIELD_SPECS.diet, undefined);
    assert.ok(CHOICE_FIELD_SPECS.diet);
    assert.deepEqual(
      CHOICE_FIELD_SPECS.diet.options.map((o) => o.value),
      ['Vegetarian', 'Non-Vegetarian', 'Vegan', 'Pescatarian'],
    );
  });

  it('builds a valid dietType payload and rejects empty or invalid diet values', () => {
    assert.deepEqual(buildScheduledFieldUpdate('diet', 'Vegetarian'), {
      ok: true,
      kind: 'profile',
      payload: { dietType: 'Vegetarian' },
    });
    assert.deepEqual(buildScheduledFieldUpdate('diet', ''), {
      ok: false,
      error: 'Select a diet.',
    });
    assert.deepEqual(buildScheduledFieldUpdate('diet', '170'), {
      ok: false,
      error: 'Select a diet.',
    });
  });

  it('supports gender and lifestyle choice fields', () => {
    assert.deepEqual(buildScheduledFieldUpdate('gender', 'Female'), {
      ok: true,
      kind: 'profile',
      payload: { gender: 'Female' },
    });
    assert.equal(buildScheduledFieldUpdate('gender', 'Other').ok, false);

    assert.deepEqual(buildScheduledFieldUpdate('lifestyle', 'moderate'), {
      ok: true,
      kind: 'profile',
      payload: { physicalActivityLevel: 'moderate' },
    });
    assert.equal(buildScheduledFieldUpdate('lifestyle', '').ok, false);
  });

  it('formats units only for fields that actually have units', () => {
    assert.equal(numericFieldLabel('Current weight', 'currentWeight'), 'Current weight (kg)');
    assert.equal(numericFieldLabel('Fat %', 'fatPercent'), 'Fat % (%)');
    assert.equal(numericFieldLabel('Height', 'height'), 'Height (cm)');
    assert.equal(numericFieldLabel('Chest', 'chest'), 'Chest (cm)');
    assert.equal(numericFieldLabel('Age', 'age'), 'Age');
    assert.equal(numericFieldLabel('Body age', 'bodyAge'), 'Body age');
  });

  it('validates numeric scheduled fields and builds expected payloads', () => {
    assert.deepEqual(buildScheduledFieldUpdate('currentWeight', '68.5'), {
      ok: true,
      kind: 'weight',
      weightValue: 68.5,
    });
    assert.equal(buildScheduledFieldUpdate('currentWeight', '10').ok, false);

    assert.deepEqual(buildScheduledFieldUpdate('fatPercent', '22.4'), {
      ok: true,
      kind: 'profile',
      payload: { bodyFat: 22.4 },
    });

    assert.deepEqual(buildScheduledFieldUpdate('age', '32'), {
      ok: true,
      kind: 'profile',
      payload: { age: 32 },
    });
    assert.equal(buildScheduledFieldUpdate('age', '32.5').ok, false);

    assert.deepEqual(buildScheduledFieldUpdate('bodyAge', '30'), {
      ok: true,
      kind: 'profile',
      payload: { bodyAge: 30 },
    });

    assert.deepEqual(buildScheduledFieldUpdate('height', '172'), {
      ok: true,
      kind: 'profile',
      payload: { height: 172 },
    });

    assert.deepEqual(buildScheduledFieldUpdate('waist', '82'), {
      ok: true,
      kind: 'profile',
      payload: { waistCm: 82 },
    });
  });

  it('rejects unsupported keys instead of falling back to cm', () => {
    assert.equal(buildScheduledFieldUpdate('photoLeft', '123').ok, false);
  });

  it('builds clear mandatory banner sentences for overdue single and multi-field pages', () => {
    const multiScheduled = blockingPromptBanner([
      { key: 'currentWeight', phase: 'scheduled', mode: 'ask_blocking' },
      { key: 'fatPercent', phase: 'scheduled', mode: 'ask_blocking' },
    ]);
    assert.match(multiScheduled, /used all your allowed skips or time/i);
    assert.match(multiScheduled, /mandatory today/i);

    const singleScheduled = blockingPromptBanner([
      { key: 'currentWeight', phase: 'scheduled', mode: 'ask_blocking' },
    ]);
    assert.match(singleScheduled, /this field/i);
    assert.match(singleScheduled, /mandatory today/i);

    const entryBlocking = blockingPromptBanner([
      { key: 'healthIssues', phase: 'entry', mode: 'ask_blocking' },
    ]);
    assert.match(entryBlocking, /mandatory now/i);
  });
});
