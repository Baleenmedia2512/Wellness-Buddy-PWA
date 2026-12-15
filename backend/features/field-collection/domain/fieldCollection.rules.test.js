/**
 * Run: node --test backend/features/field-collection/domain/fieldCollection.rules.test.js
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectionRoleFromAppRole,
  decideField,
  defaultFieldPolicy,
  hasFieldValue,
  normalizeFieldPolicy,
  planCollectionStep,
  valuesFromProfile,
} from './fieldCollection.rules.js';

const NOW = new Date('2026-11-12T04:30:00.000Z'); // 10:00 IST
const YESTERDAY = '2026-11-11T04:30:00.000Z';
const TODAY = '2026-11-12T02:30:00.000Z';

const filledEntry = {
  communityPosition: 'PC',
  gender: 'Female',
  age: 32,
  height: 160,
  diet: 'Vegetarian',
  lifestyle: 'moderate',
  photoLeft: 'data:image/jpeg;base64,aaa',
  photoCentre: 'data:image/jpeg;base64,bbb',
  photoRight: 'data:image/jpeg;base64,ccc',
  currentWeight: 70,
  weightRecordedAt: TODAY,
  fatPercent: 22,
  bodyAge: 30,
  chest: 90,
  waist: 80,
  hip: 95,
  healthIssues: ['Knee Pain'],
};

function settledStates(overrides = {}) {
  const keys = ['fatPercent', 'bodyAge', 'chest', 'waist', 'hip', 'healthIssues'];
  const states = {};
  keys.forEach((key) => {
    states[key] = {
      skipCount: 0,
      cycleStartedAt: null,
      lastFilledAt: TODAY,
      lastSkippedAt: null,
    };
  });
  return { ...states, ...overrides };
}

describe('collectionRoleFromAppRole', () => {
  it('maps app roles onto member, coach, or exempt', () => {
    assert.equal(collectionRoleFromAppRole('user'), 'member');
    assert.equal(collectionRoleFromAppRole('coach'), 'coach');
    assert.equal(collectionRoleFromAppRole('upline'), 'coach');
    assert.equal(collectionRoleFromAppRole('admin'), 'exempt');
    assert.equal(collectionRoleFromAppRole('developer'), 'exempt');
    assert.equal(collectionRoleFromAppRole(''), 'member');
  });
});

describe('normalizeFieldPolicy', () => {
  it('keeps an admin schedule for community position', () => {
    const fields = normalizeFieldPolicy([{
      key: 'communityPosition',
      phase: 'scheduled',
      audience: 'coach',
      positions: ['PC'],
      askEveryDays: 1,
      maxSkips: 4,
      mustFillWithinDays: 3,
    }]);
    const position = fields.find((field) => field.key === 'communityPosition');
    assert.equal(position.phase, 'scheduled');
    assert.equal(position.audience, 'coach');
    assert.deepEqual(position.positions, ['PC']);
    assert.equal(position.maxSkips, 4);
    assert.equal(position.locked, false);
  });

  it('clamps every days of 0 to 1 and waits that many days after onboarding', () => {
    const fields = normalizeFieldPolicy([{
      key: 'currentWeight',
      phase: 'scheduled',
      askEveryDays: 0,
      maxSkips: 2,
      mustFillWithinDays: 3,
    }]);
    const weight = fields.find((field) => field.key === 'currentWeight');
    assert.equal(weight.askEveryDays, 1);

    const onboardingDay = planCollectionStep({
      fields,
      values: { ...filledEntry, currentWeight: '', weightRecordedAt: null },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: TODAY,
    });
    assert.notEqual(onboardingDay.scheduled?.key, 'currentWeight');

    const dueDay = planCollectionStep({
      fields,
      values: { ...filledEntry, currentWeight: '', weightRecordedAt: null },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: YESTERDAY,
    });
    assert.equal(dueDay.step, 'scheduled');
    assert.equal(dueDay.scheduled.key, 'currentWeight');
    assert.equal(dueDay.scheduled.mode, 'ask_skippable');

    const filled = planCollectionStep({
      fields,
      values: { ...filledEntry, currentWeight: 70, weightRecordedAt: TODAY },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: YESTERDAY,
    });
    assert.notEqual(filled.scheduled?.key, 'currentWeight');
  });

  it('moves past a field after it was handled in this visit', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'currentWeight'
        ? { ...field, askEveryDays: 1, maxSkips: 2, mustFillWithinDays: 3 }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, currentWeight: 70, weightRecordedAt: TODAY },
      states: settledStates({
        currentWeight: {
          skipCount: 1,
          cycleStartedAt: TODAY,
          lastFilledAt: null,
          lastSkippedAt: TODAY,
        },
      }),
      deferKeys: ['currentWeight'],
      role: 'member',
      now: NOW,
    });
    assert.notEqual(plan.scheduled?.key, 'currentWeight');
  });

  it('honors session defer after the last remaining skip', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'fatPercent'
        ? { ...field, askEveryDays: 1, maxSkips: 1, mustFillWithinDays: 1 }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, fatPercent: '' },
      states: settledStates({
        fatPercent: {
          skipCount: 1,
          cycleStartedAt: TODAY,
          lastFilledAt: null,
          lastSkippedAt: TODAY,
        },
      }),
      deferKeys: ['fatPercent'],
      role: 'member',
      now: NOW,
    });
    assert.notEqual(plan.scheduled?.key, 'fatPercent');
  });

  it('keeps the last skip dismissed until the next ask window', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'fatPercent'
        ? { ...field, askEveryDays: 1, maxSkips: 1, mustFillWithinDays: 3 }
        : field
    ));
    const afterLastSkip = planCollectionStep({
      fields,
      values: { ...filledEntry, fatPercent: '' },
      states: settledStates({
        fatPercent: {
          skipCount: 1,
          cycleStartedAt: TODAY,
          lastFilledAt: null,
          lastSkippedAt: TODAY,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.notEqual(afterLastSkip.scheduled?.key, 'fatPercent');

    const nextDay = planCollectionStep({
      fields,
      values: { ...filledEntry, fatPercent: '' },
      states: settledStates({
        fatPercent: {
          skipCount: 1,
          cycleStartedAt: YESTERDAY,
          lastFilledAt: null,
          lastSkippedAt: YESTERDAY,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.equal(nextDay.scheduled?.key, 'fatPercent');
    assert.equal(nextDay.scheduled.mode, 'ask_blocking');
  });

  it('keeps later-field schedule numbers inside bounds and enforces the golden rule', () => {
    const fields = normalizeFieldPolicy([{
      key: 'fatPercent',
      phase: 'scheduled',
      audience: 'member',
      positions: ['pc', 'NOPE'],
      askEveryDays: 3,
      maxSkips: 1,
      mustFillWithinDays: 9,
    }, {
      key: 'currentWeight',
      phase: 'scheduled',
      askEveryDays: 1,
      maxSkips: 4,
      mustFillWithinDays: 2,
    }]);
    const fat = fields.find((field) => field.key === 'fatPercent');
    assert.equal(fat.audience, 'member');
    assert.deepEqual(fat.positions, ['PC']);
    assert.equal(fat.askEveryDays, 3);
    assert.equal(fat.maxSkips, 1);
    assert.equal(fat.mustFillWithinDays, 9);

    const weight = fields.find((field) => field.key === 'currentWeight');
    assert.equal(weight.askEveryDays, 1);
    assert.equal(weight.maxSkips, 4);
    assert.equal(weight.mustFillWithinDays, 5);
  });

  it('persists independent input and recurrence options across all fields including communityPosition and gender', () => {
    const fields = normalizeFieldPolicy([
      {
        key: 'communityPosition',
        phase: 'entry',
        input: 'after_1_week',
        recurrence: 'every_1_month',
      },
      {
        key: 'gender',
        phase: 'entry',
        input: 'optional',
        recurrence: 'every_1_year',
      },
      {
        key: 'height',
        phase: 'entry',
        input: 'after_2_weeks',
        recurrence: 'every_3_months',
      },
      {
        key: 'currentWeight',
        phase: 'scheduled',
        askEveryDays: 1,
        maxSkips: 2,
        mustFillWithinDays: 3,
        input: 'after_1_year',
        recurrence: 'every_1_week',
      },
      {
        key: 'age',
        phase: 'entry',
        input: 'immediate',
        recurrence: 'one_time',
      },
      {
        key: 'diet',
        phase: 'profile',
        input: 'invalid_value',
        recurrence: 'invalid_recurrence',
      },
    ]);

    const community = fields.find((f) => f.key === 'communityPosition');
    const gender = fields.find((f) => f.key === 'gender');
    const age = fields.find((f) => f.key === 'age');
    assert.equal(community.input, 'after_1_week');
    assert.equal(community.recurrence, 'every_1_month');
    assert.equal(gender.input, 'optional');
    assert.equal(gender.recurrence, 'every_1_year');
    assert.equal(age.input, 'immediate');
    assert.equal(age.recurrence, 'one_time');

    const height = fields.find((f) => f.key === 'height');
    assert.equal(height.input, 'after_2_weeks');
    assert.equal(height.recurrence, 'every_3_months');

    const weight = fields.find((f) => f.key === 'currentWeight');
    assert.equal(weight.input, 'after_1_year');
    assert.equal(weight.recurrence, 'every_1_week');

    const diet = fields.find((f) => f.key === 'diet');
    assert.equal(diet.input, 'immediate');
    assert.equal(diet.recurrence, 'every_1_day');
  });
});

describe('hasFieldValue communityPosition', () => {
  it('accepts legacy codes', () => {
    assert.equal(hasFieldValue('communityPosition', { communityPosition: 'PC' }), true);
    assert.equal(hasFieldValue('communityPosition', { communityPosition: 'associate' }), true);
  });

  it('accepts catalog codes outside the legacy list', () => {
    assert.equal(hasFieldValue('communityPosition', { communityPosition: 'WORLD TEAM' }), true);
  });

  it('rejects empty or invalid codes', () => {
    assert.equal(hasFieldValue('communityPosition', { communityPosition: '' }), false);
    assert.equal(hasFieldValue('communityPosition', { communityPosition: '!!!' }), false);
  });
});

describe('valuesFromProfile communityPosition', () => {
  it('falls back to communityPosition.code when eventLevel is empty', () => {
    const values = valuesFromProfile({
      eventLevel: '',
      communityPosition: { code: 'WORLD TEAM', label: 'World Team' },
    });
    assert.equal(values.communityPosition, 'WORLD TEAM');
  });
});

describe('planCollectionStep', () => {
  it('asks community position before any other field', () => {
    const plan = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, communityPosition: '' },
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'communityPosition');
    assert.deepEqual(plan.entryFields, []);
  });

  it('does not re-ask when a catalog community position is already saved', () => {
    const plan = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, communityPosition: 'WORLD TEAM' },
      role: 'member',
      now: NOW,
      states: settledStates(),
    });
    assert.notEqual(plan.step, 'communityPosition');
  });

  it('treats Fat % as independent of weight (not hidden without weight)', () => {
    const fatField = defaultFieldPolicy().find((field) => field.key === 'fatPercent');
    const decision = decideField({
      field: fatField,
      values: { ...filledEntry, currentWeight: '', fatPercent: '', weightRecordedAt: null },
      state: {
        skipCount: 0,
        cycleStartedAt: '2026-11-01T04:30:00.000Z',
        lastFilledAt: null,
        lastSkippedAt: TODAY,
      },
      role: 'member',
      now: NOW,
    });
    assert.notEqual(decision, 'hidden');
    assert.ok(decision === 'ask_skippable' || decision === 'ask_blocking');
  });

  it('asks entry fields while community position is set to ask later', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'communityPosition'
        ? { ...field, phase: 'scheduled', askEveryDays: 1, maxSkips: 2, mustFillWithinDays: 3 }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, communityPosition: '', gender: '' },
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'entryFields');
    assert.deepEqual(plan.entryFields, ['gender']);
  });

  it('does not ask community position again when the profile already has one', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'communityPosition'
        ? { ...field, phase: 'scheduled', askEveryDays: 1, maxSkips: 2, mustFillWithinDays: 3 }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, communityPosition: 'ASSOCIATE' },
      states: settledStates(),
      role: 'member',
      now: NOW,
    });
    assert.notEqual(plan.step, 'communityPosition');
    assert.notEqual(plan.scheduled?.key, 'communityPosition');
  });

  it('does not ask a later community position on the onboarding day', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'communityPosition'
        ? { ...field, phase: 'scheduled', askEveryDays: 1, maxSkips: 2, mustFillWithinDays: 3 }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, communityPosition: '' },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: TODAY,
    });
    assert.notEqual(plan.scheduled?.key, 'communityPosition');
  });

  it('asks a later community position with a skip once every days after onboarding have passed', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'communityPosition'
        ? { ...field, phase: 'scheduled', askEveryDays: 1, maxSkips: 2, mustFillWithinDays: 3 }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, communityPosition: '' },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: YESTERDAY,
    });
    assert.equal(plan.step, 'scheduled');
    assert.equal(plan.scheduled.key, 'communityPosition');
    assert.equal(plan.scheduled.mode, 'ask_skippable');
    assert.equal(plan.scheduled.skipsRemaining, 2);
  });

  it('hides a position-specific field until community position is known', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'height' ? { ...field, positions: ['WT'] } : field
    ));
    const mode = decideField({
      field: fields.find((field) => field.key === 'height'),
      values: { ...filledEntry, communityPosition: '', height: '' },
      role: 'member',
      now: NOW,
    });
    assert.equal(mode, 'hidden');
  });

  it('asks only the missing entry fields after position is set', () => {
    const plan = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, age: '', diet: '' },
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'entryFields');
    assert.deepEqual(plan.entryFields, ['age', 'diet']);
  });

  it('hides a coach-only field from a member', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'age' ? { ...field, audience: 'coach' } : field
    ));
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, age: '' },
      states: settledStates(),
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'done');
  });

  it('hides a field that does not apply to this community position', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'height' ? { ...field, positions: ['WT'] } : field
    ));
    const mode = decideField({
      field: fields.find((field) => field.key === 'height'),
      values: { ...filledEntry, communityPosition: 'PC', height: '' },
      role: 'member',
      now: NOW,
    });
    assert.equal(mode, 'hidden');
  });

  it('hides left, centre, and right photo prompts even when photos are missing or mandated in policy', () => {
    const policyWithMandatedPhotos = defaultFieldPolicy().map((field) => (
      ['photoLeft', 'photoCentre', 'photoRight'].includes(field.key)
        ? { ...field, phase: 'entry' }
        : field
    ));
    const plan = planCollectionStep({
      fields: policyWithMandatedPhotos,
      values: { ...filledEntry, photoLeft: '', photoCentre: '', photoRight: '', lifestyle: '' },
      role: 'coach',
      now: NOW,
    });
    assert.equal(plan.step, 'lifestyle');
    assert.deepEqual(plan.photoSlots, []);
  });

  it('does not stop admin or developer', () => {
    const plan = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: {},
      role: 'exempt',
      now: NOW,
    });
    assert.equal(plan.step, 'done');
  });

  it('does not ask a filled weight again, and still asks an empty weight after onboarding delay', () => {
    const filledYesterday = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, currentWeight: 70, weightRecordedAt: YESTERDAY },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: YESTERDAY,
    });
    assert.notEqual(filledYesterday.scheduled?.key, 'currentWeight');

    const empty = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, currentWeight: '', weightRecordedAt: null },
      states: settledStates(),
      role: 'member',
      now: NOW,
      onboardedAt: YESTERDAY,
    });
    assert.equal(empty.step, 'scheduled');
    assert.equal(empty.scheduled.key, 'currentWeight');
    assert.equal(empty.scheduled.mode, 'ask_skippable');

    const blocked = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, currentWeight: '', weightRecordedAt: null },
      states: settledStates({
        currentWeight: { skipCount: 2, cycleStartedAt: YESTERDAY, lastFilledAt: null, lastSkippedAt: YESTERDAY },
      }),
      role: 'member',
      now: NOW,
      onboardedAt: YESTERDAY,
    });
    assert.equal(blocked.scheduled.key, 'currentWeight');
    assert.equal(blocked.scheduled.mode, 'ask_blocking');
    assert.equal(blocked.scheduled.skipsRemaining, 0);
  });

  it('blocks an empty later field once the must-fill day has passed', () => {
    const plan = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: { ...filledEntry, fatPercent: '' },
      states: settledStates({
        fatPercent: {
          skipCount: 0,
          cycleStartedAt: '2026-11-01T04:30:00.000Z',
          lastFilledAt: null,
          lastSkippedAt: TODAY,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'scheduled');
    assert.equal(plan.scheduled.key, 'fatPercent');
    assert.equal(plan.scheduled.mode, 'ask_blocking');

    const filled = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: filledEntry,
      states: settledStates({
        fatPercent: {
          skipCount: 0,
          cycleStartedAt: '2026-11-01T04:30:00.000Z',
          lastFilledAt: null,
          lastSkippedAt: null,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.notEqual(filled.scheduled?.key, 'fatPercent');
  });

  it('keeps profile introduction fields off the gate until an admin asks for them', () => {
    const title = defaultFieldPolicy().find((field) => field.key === 'professionalTitle');
    assert.equal(title.phase, 'profile');
    const plan = planCollectionStep({
      fields: defaultFieldPolicy(),
      values: filledEntry,
      states: settledStates(),
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'done');
  });

  it('closes a skipped field for this visit and asks again on the next open', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'herbalifeJoinedOn'
        ? { ...field, phase: 'scheduled', askEveryDays: 1, maxSkips: 1, mustFillWithinDays: 3 }
        : field
    ));
    const skipped = {
      herbalifeJoinedOn: {
        skipCount: 1,
        cycleStartedAt: TODAY,
        lastFilledAt: null,
        lastSkippedAt: TODAY,
      },
    };
    const sameVisit = planCollectionStep({
      fields,
      values: { ...filledEntry, herbalifeJoinedOn: '' },
      states: settledStates(skipped),
      deferKeys: ['herbalifeJoinedOn'],
      role: 'member',
      now: NOW,
    });
    assert.notEqual(sameVisit.step, 'profileIntro');
    assert.notEqual(sameVisit.scheduled?.key, 'herbalifeJoinedOn');

    const nextOpen = planCollectionStep({
      fields,
      values: { ...filledEntry, herbalifeJoinedOn: '' },
      states: settledStates({
        herbalifeJoinedOn: {
          skipCount: 1,
          cycleStartedAt: YESTERDAY,
          lastFilledAt: null,
          lastSkippedAt: YESTERDAY,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.equal(nextOpen.step, 'scheduled');
    assert.equal(nextOpen.scheduled.key, 'herbalifeJoinedOn');
    assert.equal(nextOpen.scheduled.mode, 'ask_blocking');
  });

  it('asks profile introduction fields while entering when the admin sets that', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'professionalTitle' ? { ...field, phase: 'entry' } : field
    ));
    const plan = planCollectionStep({
      fields,
      values: filledEntry,
      states: settledStates(),
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'profileIntro');
    assert.deepEqual(plan.profileFields, ['professionalTitle']);
  });

  it('does not reopen About you after a joining date is already stored (ask later)', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'herbalifeJoinedOn'
        ? {
          ...field,
          phase: 'scheduled',
          askEveryDays: 1,
          maxSkips: 2,
          mustFillWithinDays: 3,
        }
        : field
    ));
    const values = { ...filledEntry, herbalifeJoinedOn: '07/07/2026' };
    assert.equal(
      decideField({
        field: fields.find((field) => field.key === 'herbalifeJoinedOn'),
        values,
        state: {
          skipCount: 2,
          cycleStartedAt: '2026-11-01T04:30:00.000Z',
          lastFilledAt: TODAY,
          lastSkippedAt: null,
        },
        role: 'member',
        now: NOW,
      }),
      'satisfied',
    );
    const plan = planCollectionStep({
      fields,
      values,
      states: settledStates({
        herbalifeJoinedOn: {
          skipCount: 2,
          cycleStartedAt: '2026-11-01T04:30:00.000Z',
          lastFilledAt: TODAY,
          lastSkippedAt: null,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.notEqual(plan.step, 'profileIntro');
    assert.notEqual(plan.scheduled?.key, 'herbalifeJoinedOn');
  });

  it('keeps ask-later joining date on the scheduled prompt, not About you', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'herbalifeJoinedOn'
        ? {
          ...field,
          phase: 'scheduled',
          askEveryDays: 1,
          maxSkips: 0,
          mustFillWithinDays: 3,
        }
        : field
    ));
    const plan = planCollectionStep({
      fields,
      values: filledEntry,
      states: settledStates({
        herbalifeJoinedOn: {
          skipCount: 0,
          cycleStartedAt: '2026-11-01T04:30:00.000Z',
          lastFilledAt: null,
          lastSkippedAt: null,
        },
      }),
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'scheduled');
    assert.equal(plan.scheduled?.key, 'herbalifeJoinedOn');
    assert.deepEqual(plan.profileFields || [], []);
  });

  it('mandates prompt-based fields like healthIssues while entering without skips', () => {
    const fields = defaultFieldPolicy().map((field) => (
      field.key === 'healthIssues'
        ? { ...field, phase: 'entry' }
        : field
    ));
    const emptyIssues = { ...filledEntry, healthIssues: [] };
    const plan = planCollectionStep({
      fields,
      values: emptyIssues,
      states: {},
      role: 'member',
      now: NOW,
    });
    assert.equal(plan.step, 'scheduled');
    assert.equal(plan.scheduled?.key, 'healthIssues');
    assert.equal(plan.scheduled?.mode, 'ask_blocking');
    assert.equal(plan.scheduled?.skipsRemaining, 0);

    const filledPlan = planCollectionStep({
      fields,
      values: { ...emptyIssues, healthIssues: ['Knee Pain'] },
      states: {},
      role: 'member',
      now: NOW,
    });
    assert.equal(filledPlan.step, 'done');
  });

  it('groups all overdue or skip-exhausted scheduled fields onto one single blocking page', () => {
    const fields = defaultFieldPolicy();
    const FOUR_DAYS_AGO = '2026-11-08T04:30:00.000Z';
    const plan = planCollectionStep({
      fields,
      values: {
        ...filledEntry,
        currentWeight: '',
        weightRecordedAt: null,
        fatPercent: '',
        bodyAge: '',
        chest: '',
      },
      states: settledStates({
        currentWeight: { skipCount: 0, cycleStartedAt: TODAY, lastFilledAt: null, lastSkippedAt: null },
        fatPercent: { skipCount: 2, cycleStartedAt: FOUR_DAYS_AGO, lastFilledAt: null, lastSkippedAt: FOUR_DAYS_AGO },
        bodyAge: { skipCount: 0, cycleStartedAt: '2026-11-01T04:30:00.000Z', lastFilledAt: null, lastSkippedAt: TODAY },
        chest: { skipCount: 0, cycleStartedAt: TODAY, lastFilledAt: null, lastSkippedAt: null },
      }),
      role: 'member',
      now: NOW,
      onboardedAt: '2026-11-01T04:30:00.000Z',
    });
    assert.equal(plan.step, 'scheduled');
    assert.deepEqual(
      plan.scheduledFields.map((item) => item.key),
      ['fatPercent', 'bodyAge'],
    );
    assert.ok(plan.scheduledFields.every((item) => item.mode === 'ask_blocking'));
    assert.equal(plan.scheduled.key, 'fatPercent');
    assert.deepEqual(
      plan.skippableFields.map((item) => item.key),
      ['currentWeight', 'chest'],
    );
  });

  it('does not let stale session deferKeys bypass overdue ask_blocking fields', () => {
    const fields = defaultFieldPolicy();
    const FOUR_DAYS_AGO = '2026-11-08T04:30:00.000Z';
    const plan = planCollectionStep({
      fields,
      values: { ...filledEntry, fatPercent: '' },
      states: settledStates({
        fatPercent: { skipCount: 2, cycleStartedAt: FOUR_DAYS_AGO, lastFilledAt: null, lastSkippedAt: FOUR_DAYS_AGO },
      }),
      deferKeys: ['fatPercent'],
      role: 'member',
      now: NOW,
      onboardedAt: FOUR_DAYS_AGO,
    });
    assert.equal(plan.step, 'scheduled');
    assert.deepEqual(plan.scheduledFields.map((item) => item.key), ['fatPercent']);
    assert.equal(plan.scheduledFields[0].mode, 'ask_blocking');
  });

  it('lists all due skippable fields so the UI can offer Skip all', () => {
    const fields = defaultFieldPolicy();
    const plan = planCollectionStep({
      fields,
      values: {
        ...filledEntry,
        currentWeight: '',
        weightRecordedAt: null,
        fatPercent: '',
        bodyAge: '',
      },
      states: settledStates({
        currentWeight: { skipCount: 0, cycleStartedAt: TODAY, lastFilledAt: null, lastSkippedAt: null },
        fatPercent: { skipCount: 0, cycleStartedAt: TODAY, lastFilledAt: null, lastSkippedAt: null },
        bodyAge: { skipCount: 0, cycleStartedAt: TODAY, lastFilledAt: null, lastSkippedAt: null },
      }),
      role: 'member',
      now: NOW,
      onboardedAt: '2026-11-01T04:30:00.000Z',
    });
    assert.equal(plan.step, 'scheduled');
    assert.equal(plan.scheduled.key, 'currentWeight');
    assert.equal(plan.scheduled.mode, 'ask_skippable');
    assert.deepEqual(plan.scheduledFields.map((item) => item.key), ['currentWeight']);
    assert.deepEqual(
      plan.skippableFields.map((item) => item.key),
      ['currentWeight', 'fatPercent', 'bodyAge'],
    );
  });
});
