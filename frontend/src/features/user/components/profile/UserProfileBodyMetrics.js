// Editable body metrics (DOB → Age, Fat %, Body Age, Chest/Waist/Hip).
// Fat % is required. BMI is calculated from height + weight — read-only.
// Age is derived from DOB (as per Aadhaar); hideReadOnly omits calculated fields (initial Complete Profile).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  evaluateChestCm,
  evaluateHipCm,
  evaluateWaistCm,
  getBodyMetricReferences,
} from '../../../body-parameters-card/domain/bodyMetricReferences';
import { computeBmiFromHeightWeight } from '../../domain/bmi';
import {
  DOB_DISPLAY_PLACEHOLDER,
  DOB_FIELD_LABEL,
  DOB_HINT,
  ageFromDateOfBirth,
  dobToIso,
  formatDobDisplay,
  normalizeDateOfBirthIso,
  parseDobDisplay,
} from '../../domain/dateOfBirth';

const inputCls =
  'flex-1 min-w-0 px-3 py-2 border rounded-lg bg-white text-sm font-medium focus:outline-none';

const inputOkCls = `${inputCls} border-gray-200 text-gray-800 focus:border-green-400`;
const inputBadCls = `${inputCls} border-red-400 text-red-600 focus:border-red-400`;

const referenceCls =
  'w-[88px] shrink-0 px-2 py-2 border border-gray-100 rounded-lg bg-white text-[11px] text-gray-500 text-center leading-tight flex items-center justify-center';

const referenceBadCls =
  'w-[88px] shrink-0 px-2 py-2 border border-red-200 rounded-lg bg-red-50 text-[11px] text-red-600 text-center leading-tight flex items-center justify-center';

const FIELDS = [
  { key: 'dateOfBirth', label: DOB_FIELD_LABEL, inputType: 'date', hint: DOB_HINT },
  { key: 'age', label: 'Age', inputMode: 'numeric', readOnly: true },
  { key: 'fatPercent', label: 'Fat %', inputMode: 'decimal', required: true },
  { key: 'bmi', label: 'Indian BMI', inputMode: 'decimal', readOnly: true },
  { key: 'bodyAge', label: 'Body Age', inputMode: 'decimal' },
  { key: 'chestCm', label: 'Chest (cm)', inputMode: 'decimal' },
  { key: 'waistCm', label: 'Waist (cm)', inputMode: 'decimal' },
  { key: 'hipCm', label: 'Hip (cm)', inputMode: 'decimal' },
];

function isMetricOutOfRange(key, metrics) {
  if (key === 'waistCm') return evaluateWaistCm(metrics.waistCm, metrics.gender)?.isOutOfRange === true;
  if (key === 'chestCm') return evaluateChestCm(metrics.chestCm, metrics.gender)?.isOutOfRange === true;
  if (key === 'hipCm') return evaluateHipCm(metrics.hipCm, metrics.gender)?.isOutOfRange === true;
  if (key === 'bmi') {
    const n = parseFloat(metrics.bmi);
    return Number.isFinite(n) && (n < 18.5 || n > 23);
  }
  if (key === 'fatPercent') {
    const g = String(metrics.gender || '').toLowerCase();
    const n = parseFloat(metrics.fatPercent);
    if (!Number.isFinite(n)) return false;
    if (g === 'male') return n < 10 || n > 20;
    if (g === 'female') return n < 20 || n > 30;
    return false;
  }
  if (key === 'bodyAge') {
    const bodyAge = parseFloat(metrics.bodyAge);
    const age = parseFloat(metrics.age);
    return Number.isFinite(bodyAge) && Number.isFinite(age) && bodyAge > age;
  }
  return false;
}

/**
 * Date of birth as text DD/MMM/YYYY (e.g. 12/DEC/2003). Stores yyyy-MM-dd via onChange.
 * Calendar button opens the native date picker for mouse/touch users.
 */
const DobInput = ({ label, value, onChange, max, className }) => {
  const [draft, setDraft] = useState(() => formatDobDisplay(value));
  const pickerRef = useRef(null);

  // Keep the text in sync when the stored value changes from outside (e.g. profile reload).
  useEffect(() => {
    setDraft((current) => (
      parseDobDisplay(current) === dobToIso(value) ? current : formatDobDisplay(value)
    ));
  }, [value]);

  const handleTextChange = (event) => {
    const text = event.target.value.toUpperCase();
    setDraft(text);
    if (!text.trim()) {
      onChange?.('');
      return;
    }
    const iso = parseDobDisplay(text);
    if (iso && normalizeDateOfBirthIso(iso)) onChange?.(iso);
  };

  const handleBlur = () => {
    // Invalid or incomplete text reverts to the last valid stored date.
    setDraft(formatDobDisplay(value));
  };

  const handlePickerChange = (event) => {
    const iso = event.target.value;
    if (!iso || !normalizeDateOfBirthIso(iso)) return;
    setDraft(formatDobDisplay(iso));
    onChange?.(iso);
  };

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    if (typeof picker.showPicker === 'function') picker.showPicker();
    else picker.click();
  };

  return (
    <div className="relative flex-1 min-w-0">
      <input
        type="text"
        inputMode="text"
        autoComplete="off"
        placeholder={DOB_DISPLAY_PLACEHOLDER}
        maxLength={11}
        aria-label={label}
        value={draft}
        onChange={handleTextChange}
        onBlur={handleBlur}
        className={`${className} w-full pr-10 uppercase tracking-wide`}
      />
      <button
        type="button"
        onClick={openPicker}
        aria-label="Open calendar"
        className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-500 hover:text-green-700"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={dobToIso(value)}
        max={max}
        onChange={handlePickerChange}
        className="sr-only"
      />
    </div>
  );
};

const MetricField = ({
  label, value, reference, inputMode, inputType, onChange, readOnly, required, outOfRange, hint, max,
}) => (
  <div>
    <label className="block text-sm font-medium text-gray-700 mb-1">
      {label}{required ? <span className="text-red-500"> *</span> : null}
    </label>
    {hint ? <p className="text-xs text-gray-500 mb-1">{hint}</p> : null}
    <div className="flex items-stretch gap-2">
      {readOnly ? (
        <div
          className={`${outOfRange ? inputBadCls : inputOkCls} bg-gray-50`}
          aria-readonly="true"
        >
          {value === null || value === undefined || value === '' ? '—' : String(value)}
        </div>
      ) : inputType === 'date' ? (
        <DobInput
          label={label}
          value={value}
          max={max}
          onChange={onChange}
          className={outOfRange ? inputBadCls : inputOkCls}
        />
      ) : (
        <input
          type={inputType || 'text'}
          inputMode={inputMode}
          value={value == null ? '' : String(value)}
          max={max}
          onChange={(e) => onChange?.(e.target.value)}
          className={outOfRange ? inputBadCls : inputOkCls}
          aria-invalid={outOfRange}
        />
      )}
      {reference ? (
        <div
          className={outOfRange ? referenceBadCls : referenceCls}
          title="Reference range"
        >
          {reference}
        </div>
      ) : null}
    </div>
  </div>
);

/**
 * @param {{
 *   bodyMetrics: object|null,
 *   gender?: string|null,
 *   onChange?: (key: string, value: string) => void,
 *   readOnly?: boolean,
 *   hideReadOnly?: boolean,
 *   heightCm?: number|string|null,
 *   weightKg?: number|string|null,
 * }} props
 */
const UserProfileBodyMetrics = ({
  bodyMetrics,
  gender = null,
  onChange,
  readOnly = false,
  hideReadOnly = false,
  heightCm = null,
  weightKg = null,
}) => {
  const metrics = bodyMetrics || {};
  const derivedBmi = useMemo(
    () => computeBmiFromHeightWeight(heightCm, weightKg),
    [heightCm, weightKg],
  );

  const derivedAge = useMemo(() => {
    const fromDob = ageFromDateOfBirth(metrics.dateOfBirth);
    if (fromDob != null) return String(fromDob);
    return metrics.age ?? '';
  }, [metrics.dateOfBirth, metrics.age]);

  const displayMetrics = useMemo(() => ({
    ...metrics,
    gender: gender || metrics.gender || '',
    age: derivedAge,
    bmi: derivedBmi != null ? derivedBmi : (metrics.bmi ?? ''),
  }), [metrics, derivedBmi, gender, derivedAge]);

  const references = useMemo(
    () => getBodyMetricReferences(displayMetrics),
    [displayMetrics],
  );

  const todayIso = useMemo(() => {
    const ist = new Date(Date.now() + (5 * 60 + 30) * 60 * 1000);
    const yyyy = ist.getUTCFullYear();
    const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(ist.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }, []);

  const visibleFields = hideReadOnly
    ? FIELDS.filter((field) => !field.readOnly || field.key === 'age')
    : FIELDS;
  const hasAnyReference = visibleFields.some(({ key }) => references[key]);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-gray-800">Body Parameters</h3>
      </div>

      {hasAnyReference && (
        <div className="hidden sm:grid grid-cols-[1fr_88px] gap-2 px-0.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Value</span>
          <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 text-center">Reference</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {visibleFields.map(({ key, label, inputMode, inputType, required, readOnly: fieldReadOnly, hint }) => (
          <MetricField
            key={key}
            label={label}
            value={displayMetrics[key]}
            reference={references[key]}
            inputMode={inputMode}
            inputType={inputType}
            required={Boolean(required)}
            readOnly={readOnly || Boolean(fieldReadOnly)}
            outOfRange={isMetricOutOfRange(key, displayMetrics)}
            hint={hint}
            max={key === 'dateOfBirth' ? todayIso : undefined}
            onChange={fieldReadOnly ? undefined : (v) => onChange?.(key, v)}
          />
        ))}
      </div>
    </div>
  );
};

export default UserProfileBodyMetrics;
export { FIELDS as PROFILE_BODY_METRIC_FORM_FIELDS };
