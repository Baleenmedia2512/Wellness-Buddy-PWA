/**
 * Entry fields that still block this person: Gender, Age (via Aadhaar DOB), Height, Diet.
 * Only the keys the server marked as blocking are shown.
 *
 * Height is a gated ADR-0018 field — on 3.5.9+ first fill needs coach OTP before it sticks.
 */
import React, { useMemo, useState } from 'react';
import {
  requestProfileChangeOtp,
  saveProfile,
  verifyProfileChangeOtp,
} from '../../user/services/profileService';
import { DIET_OPTIONS } from '../../user/services/dietOptions';
import { VALID_GENDERS } from '../../user/domain/profileCompleteness';
import {
  DOB_FIELD_LABEL,
  DOB_HINT,
  ageFromDateOfBirth,
  istTodayIso,
} from '../../user/domain/dateOfBirth';
import {
  classifyProfileGatedChanges,
  extractGatedFromPayload,
  labelsForChangedKeys,
  usesFirstFillProfileOtp,
  usesUnifiedProfileChangeOtp,
} from '../../user/domain/profileChange';
import { EMAIL_OTP_LENGTH } from '../../user/domain/otpLength';
import useOtpInput from '../../user/hooks/useOtpInput';
import OtpInputCells from '../../../shared/components/OtpInputCells.jsx';

const inputCls = 'w-full px-3 py-3 border-2 border-gray-200 rounded-xl text-base focus:outline-none focus:border-green-400';

export default function OnboardingEntryFieldsPage({ user, fields, onComplete }) {
  const [gender, setGender] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [height, setHeight] = useState('');
  const [diet, setDiet] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [otpOpen, setOtpOpen] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [otpMeta, setOtpMeta] = useState(null);
  const otpCtl = useOtpInput(EMAIL_OTP_LENGTH);
  const email = user?.email || user?.Email || '';
  const userId = user?.id || user?.UserId || user?.userId;
  const asked = new Set(fields || []);
  const todayIso = useMemo(() => istTodayIso(), []);
  const derivedAge = ageFromDateOfBirth(dateOfBirth);
  const unifiedSaveOtp = usesUnifiedProfileChangeOtp();
  const firstFillNeedsOtp = usesFirstFillProfileOtp();

  const finishAfterSave = async () => {
    const next = await onComplete?.();
    if (next?.step === 'entryFields') {
      const still = new Set(next.entryFields || []);
      const pending = ['gender', 'age', 'height', 'diet'].filter((key) => asked.has(key) && still.has(key));
      if (pending.length) {
        setError('These details did not save. Please try again.');
        return false;
      }
    }
    return true;
  };

  const handleVerifyOtp = async (codeArg) => {
    setOtpError('');
    const code = String(codeArg || otpCtl.value || '').trim();
    if (!/^\d{4}$/.test(code)) {
      setOtpError('Enter the 4-digit approval code from your coach.');
      return;
    }
    setOtpBusy(true);
    try {
      await verifyProfileChangeOtp({
        userId: userId || undefined,
        email: email || undefined,
        otp: code,
      });
      setOtpOpen(false);
      setOtpMeta(null);
      otpCtl.reset();
      await finishAfterSave();
    } catch (err) {
      setOtpError(err?.message || 'That approval code did not match.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSave = async () => {
    const heightNum = parseFloat(height);
    if (asked.has('gender') && !VALID_GENDERS.includes(gender)) {
      setError('Select Male or Female.');
      return;
    }
    if (asked.has('age')) {
      if (derivedAge == null || !(derivedAge >= 1 && derivedAge <= 120)) {
        setError('Enter your date of birth as on Aadhaar (age must be 1–120).');
        return;
      }
    }
    if (asked.has('height') && !(heightNum >= 50 && heightNum <= 250)) {
      setError('Enter height from 50 to 250 cm.');
      return;
    }
    if (asked.has('diet') && !diet) {
      setError('Select a diet.');
      return;
    }
    if (!email && !userId) {
      setError('Unable to identify your account. Please re-login.');
      return;
    }
    setSaving(true);
    setError('');
    setOtpError('');
    try {
      const payload = {};
      // Prompts are loaded by user id. Profile save prefers email when both
      // are sent, which can write a different account and bring this form back.
      if (userId) payload.userId = userId;
      else if (email) payload.email = email;
      if (asked.has('gender')) payload.gender = gender;
      if (asked.has('age')) {
        payload.dateOfBirth = dateOfBirth;
        payload.age = derivedAge;
      }
      if (asked.has('height')) payload.height = heightNum;
      if (asked.has('diet')) payload.dietType = diet;

      if (unifiedSaveOtp && asked.has('height')) {
        const classified = classifyProfileGatedChanges({
          // Entry gate only appears when height is still empty.
          existing: { height: null },
          incoming: extractGatedFromPayload(payload),
          requireOtpForFirstFill: firstFillNeedsOtp,
        });
        if (classified.needsOtp) {
          const immediatePayload = { ...payload };
          for (const key of classified.changedKeys) {
            delete immediatePayload[key];
          }
          await saveProfile(immediatePayload);
          const otpRes = await requestProfileChangeOtp({
            userId: userId || undefined,
            email: email || undefined,
            pendingProfile: classified.changes,
          });
          setOtpMeta({
            destination: otpRes.approverName || otpRes.destination || 'your coach',
            changedFields: otpRes.changedFields || labelsForChangedKeys(classified.changedKeys),
          });
          otpCtl.reset();
          setOtpOpen(true);
          return;
        }
      }

      await saveProfile(payload);
      await finishAfterSave();
    } catch (err) {
      setError(err?.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10060] bg-gray-50 flex flex-col overflow-hidden">
      <div className="bg-gradient-to-r from-green-600 to-green-700 px-5 pt-12 pb-6 text-white">
        <h1 className="text-xl font-bold">Complete your profile</h1>
        <p className="text-sm text-green-100 mt-1">These details are required now.</p>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="max-w-md mx-auto bg-white rounded-2xl shadow-sm border border-gray-100 p-4 space-y-4">
          {asked.has('gender') && (
            <label className="block text-sm font-semibold text-gray-700">
              Gender <span className="text-red-500">*</span>
              <select value={gender} onChange={(e) => setGender(e.target.value)} className={`${inputCls} mt-1`}>
                <option value="">Select gender</option>
                {VALID_GENDERS.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            </label>
          )}
          {asked.has('age') && (
            <div>
              <label className="block text-sm font-semibold text-gray-700">
                {DOB_FIELD_LABEL} <span className="text-red-500">*</span>
                <input
                  type="date"
                  value={dateOfBirth}
                  max={todayIso}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className={`${inputCls} mt-1`}
                />
              </label>
              <p className="text-xs text-gray-500 mt-1">{DOB_HINT}</p>
              <div className="mt-3">
                <p className="text-sm font-semibold text-gray-700 mb-1">Age</p>
                <div className={`${inputCls} bg-gray-50 text-gray-800`}>
                  {derivedAge != null ? String(derivedAge) : '—'}
                </div>
              </div>
            </div>
          )}
          {asked.has('height') && (
            <label className="block text-sm font-semibold text-gray-700">
              Height (cm) <span className="text-red-500">*</span>
              <input
                inputMode="decimal"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                placeholder="e.g. 170"
                className={`${inputCls} mt-1`}
                disabled={otpOpen}
              />
            </label>
          )}
          {asked.has('diet') && (
            <div>
              <p className="text-sm font-semibold text-gray-700 mb-2">Diet <span className="text-red-500">*</span></p>
              <div className="grid grid-cols-2 gap-2">
                {DIET_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setDiet(option.value)}
                    disabled={otpOpen}
                    className={`py-3 rounded-xl text-sm font-semibold border-2 ${
                      diet === option.value
                        ? 'border-green-500 bg-green-50 text-green-800'
                        : 'border-gray-200 text-gray-700'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {otpOpen ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-3">
              <div>
                <p className="text-sm font-semibold text-amber-900">Enter approval code</p>
                <p className="text-xs text-amber-800 mt-1">
                  We sent one code to{' '}
                  <span className="font-medium">{otpMeta?.destination || 'your coach'}</span>
                  {Array.isArray(otpMeta?.changedFields) && otpMeta.changedFields.length > 0
                    ? ` for: ${otpMeta.changedFields.join(', ')}`
                    : ''}
                  . Ask them for the code, then confirm below.
                </p>
              </div>
              <OtpInputCells
                otpCtl={otpCtl}
                length={EMAIL_OTP_LENGTH}
                emailOtp
                disabled={otpBusy}
                onComplete={handleVerifyOtp}
                cellClassName="w-10 h-12 text-center text-lg font-semibold border border-gray-300 rounded-lg bg-white"
              />
              {otpError ? <p className="text-sm text-red-600">{otpError}</p> : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOtpOpen(false);
                    setOtpMeta(null);
                    setOtpError('');
                    otpCtl.reset();
                  }}
                  disabled={otpBusy}
                  className="flex-1 py-2.5 rounded-xl border border-gray-300 text-gray-700 font-medium text-sm disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleVerifyOtp}
                  disabled={otpBusy || !otpCtl.isComplete}
                  className="flex-1 py-2.5 rounded-xl bg-green-600 text-white font-semibold text-sm disabled:opacity-50"
                >
                  {otpBusy ? 'Confirming…' : 'Confirm'}
                </button>
              </div>
            </div>
          ) : null}

          {error ? <p className="text-sm text-red-600">{error}</p> : null}
        </div>
      </div>
      <div className="px-4 pb-5 pt-2 bg-gray-50">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || otpOpen}
          className="max-w-md mx-auto block w-full py-3.5 rounded-xl bg-green-600 text-white font-bold disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save & Continue'}
        </button>
      </div>
    </div>
  );
}
