/**
 * Specs, labels, and validation for scheduled field-collection prompts.
 * Pure JS so both React UI and unit tests share one source of truth.
 */
import { DIET_OPTIONS } from '../../user/services/dietOptions.js';
import { VALID_GENDERS } from '../../user/domain/profileCompleteness.js';
import { PHYSICAL_ACTIVITY_OPTIONS } from '../../../shared/utils/tdeeCalculations.js';

export const NUMERIC_FIELD_SPECS = Object.freeze({
  currentWeight: {
    unit: 'kg',
    min: 20,
    max: 300,
    inputMode: 'decimal',
    kind: 'weight',
    error: 'Enter weight from 20 to 300 kg.',
  },
  fatPercent: {
    unit: '%',
    min: 1,
    max: 70,
    inputMode: 'decimal',
    kind: 'profile',
    payloadKey: 'bodyFat',
    error: 'Enter Fat % from 1 to 70.',
  },
  bodyAge: {
    unit: null,
    min: 1,
    max: 120,
    integer: true,
    inputMode: 'numeric',
    kind: 'profile',
    payloadKey: 'bodyAge',
    error: 'Enter body age from 1 to 120.',
  },
  age: {
    unit: null,
    min: 1,
    max: 120,
    integer: true,
    inputMode: 'numeric',
    placeholder: 'e.g. 32',
    kind: 'profile',
    payloadKey: 'age',
    error: 'Enter age from 1 to 120.',
  },
  height: {
    unit: 'cm',
    min: 50,
    max: 250,
    inputMode: 'decimal',
    placeholder: 'e.g. 170',
    kind: 'profile',
    payloadKey: 'height',
    error: 'Enter height from 50 to 250 cm.',
  },
  chest: {
    unit: 'cm',
    min: 30,
    max: 200,
    inputMode: 'decimal',
    kind: 'profile',
    payloadKey: 'chestCm',
    error: 'Enter a measurement from 30 to 200 cm.',
  },
  waist: {
    unit: 'cm',
    min: 30,
    max: 200,
    inputMode: 'decimal',
    kind: 'profile',
    payloadKey: 'waistCm',
    error: 'Enter a measurement from 30 to 200 cm.',
  },
  hip: {
    unit: 'cm',
    min: 30,
    max: 200,
    inputMode: 'decimal',
    kind: 'profile',
    payloadKey: 'hipCm',
    error: 'Enter a measurement from 30 to 200 cm.',
  },
});

export const CHOICE_FIELD_SPECS = Object.freeze({
  diet: {
    payloadKey: 'dietType',
    error: 'Select a diet.',
    options: DIET_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  },
  gender: {
    payloadKey: 'gender',
    error: 'Select Male or Female.',
    options: VALID_GENDERS.map((g) => ({ value: g, label: g })),
  },
  lifestyle: {
    payloadKey: 'physicalActivityLevel',
    error: 'Select your physical activity level.',
    options: PHYSICAL_ACTIVITY_OPTIONS.map((o) => ({
      value: o.id,
      label: o.label,
      description: o.description,
    })),
  },
});

/**
 * Format label with unit only when the field actually has a measurement unit.
 */
export function numericFieldLabel(label, fieldKey) {
  const unit = NUMERIC_FIELD_SPECS[fieldKey]?.unit;
  return unit ? `${label} (${unit})` : label;
}

/**
 * Validate and build the save payload for numeric and choice scheduled fields.
 * @returns {{ ok: true, kind: 'weight'|'profile', weightValue?: number, payload?: object } | { ok: false, error: string }}
 */
export function buildScheduledFieldUpdate(fieldKey, rawValue) {
  const numericSpec = NUMERIC_FIELD_SPECS[fieldKey];
  if (numericSpec) {
    const trimmed = String(rawValue ?? '').trim();
    const parsed = numericSpec.integer ? parseInt(trimmed, 10) : parseFloat(trimmed);
    const valid = numericSpec.integer
      ? (/^\d+$/.test(trimmed) && parsed >= numericSpec.min && parsed <= numericSpec.max)
      : (Number.isFinite(parsed) && parsed >= numericSpec.min && parsed <= numericSpec.max);
    if (!valid) return { ok: false, error: numericSpec.error };
    if (numericSpec.kind === 'weight') {
      return { ok: true, kind: 'weight', weightValue: parsed };
    }
    return {
      ok: true,
      kind: 'profile',
      payload: { [numericSpec.payloadKey]: parsed },
    };
  }

  const choiceSpec = CHOICE_FIELD_SPECS[fieldKey];
  if (choiceSpec) {
    const allowed = choiceSpec.options.some((opt) => opt.value === rawValue);
    if (!allowed) return { ok: false, error: choiceSpec.error };
    return {
      ok: true,
      kind: 'profile',
      payload: { [choiceSpec.payloadKey]: rawValue },
    };
  }

  return { ok: false, error: 'This field cannot be saved here.' };
}

/**
 * Simple, clear notice explaining why locked fields must be filled today.
 */
export function blockingPromptBanner(prompts = []) {
  const list = Array.isArray(prompts) ? prompts : [];
  const isMulti = list.length > 1;
  const hasScheduledOverdue = list.some((item) => item?.phase === 'scheduled');
  if (hasScheduledOverdue) {
    return isMulti
      ? 'You have used all your allowed skips or time for these fields. They are mandatory today — please fill them in to continue.'
      : 'You have used all your allowed skips or time for this field. It is mandatory today — please fill it in to continue.';
  }
  return isMulti
    ? 'These details are mandatory now. Please fill them in to continue.'
    : 'This detail is mandatory now. Please fill it in to continue.';
}
