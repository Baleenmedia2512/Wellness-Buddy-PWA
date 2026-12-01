/**
 * While-entering step for the profile introduction fields an admin marked required.
 * Gated intro keys (title, joined-on, about, qualification) need coach OTP on 3.5.9+.
 */
import React, { useEffect, useState } from 'react';
import {
  fetchProfile,
  requestProfileChangeOtp,
  saveProfile,
  verifyProfileChangeOtp,
} from '../../user/services/profileService';
import ProfileIntroFields from '../../user/components/profile/ProfileIntroFields';
import { introPayload, validateProfileIntro } from '../../user/domain/profileIntro';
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

function accountIds(user) {
  return {
    email: user?.email || user?.Email || '',
    userId: user?.id || user?.UserId || user?.userId || null,
  };
}

const EMPTY = {
  professionalTitle: '',
  instagram: '',
  youtube: '',
  linkedin: '',
  herbalifeJoinedOn: '',
  aboutMe: '',
  qualification: '',
  languages: [],
};

export default function OnboardingProfileIntroPage({ user, fields = [], onComplete }) {
  const [values, setValues] = useState(EMPTY);
  const [baseline, setBaseline] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [otpOpen, setOtpOpen] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [otpMeta, setOtpMeta] = useState(null);
  const otpCtl = useOtpInput(EMAIL_OTP_LENGTH);
  const { email, userId } = accountIds(user);
  const unifiedSaveOtp = usesUnifiedProfileChangeOtp();
  const firstFillNeedsOtp = usesFirstFillProfileOtp();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await fetchProfile(userId ? { userId, email } : email);
        if (cancelled || !data) return;
        const next = {
          professionalTitle: data.professionalTitle || '',
          instagram: data.instagram || '',
          youtube: data.youtube || '',
          linkedin: data.linkedin || '',
          herbalifeJoinedOn: data.herbalifeJoinedOn || '',
          aboutMe: data.aboutMe || '',
          qualification: data.qualification || '',
          languages: Array.isArray(data.languages) ? data.languages : [],
        };
        setValues(next);
        setBaseline(next);
      } catch {
        // The form can still be filled if the profile read fails.
      }
    })();
    return () => { cancelled = true; };
  }, [email, userId]);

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
      await onComplete?.();
    } catch (err) {
      setOtpError(err?.message || 'That approval code did not match.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSave = async () => {
    const message = validateProfileIntro(values, fields);
    if (message) {
      setError(message);
      return;
    }
    const missing = fields.filter((key) => {
      if (key === 'languages') return !values.languages?.length;
      return !String(values[key] || '').trim();
    });
    if (missing.length > 0) {
      setError('Fill the required details to continue.');
      return;
    }
    setSaving(true);
    setError('');
    setOtpError('');
    try {
      const payload = introPayload(values, fields);
      if (userId) payload.userId = userId;
      else payload.email = email;

      if (unifiedSaveOtp) {
        const classified = classifyProfileGatedChanges({
          existing: {
            professionalTitle: baseline.professionalTitle || null,
            herbalifeJoinedOn: baseline.herbalifeJoinedOn || null,
            aboutMe: baseline.aboutMe || null,
            qualification: baseline.qualification || null,
          },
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
      await onComplete?.();
    } catch (err) {
      setError(err?.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10060] bg-gray-50 flex flex-col">
      <div className="px-5 pt-12 pb-6 text-white bg-green-600">
        <h1 className="text-xl font-bold">About you</h1>
        <p className="text-sm text-white/90 mt-1">Required now</p>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="max-w-md mx-auto space-y-3">
          <ProfileIntroFields
            values={values}
            keys={fields}
            onChange={(key, next) => {
              setValues((prev) => ({ ...prev, [key]: next }));
              setError('');
            }}
          />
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
          {error ? <p className="text-sm text-red-600 mt-3">{error}</p> : null}
        </div>
      </div>
      <div className="px-4 pb-5 pt-2 bg-gray-50 max-w-md mx-auto w-full">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || otpOpen}
          className="w-full py-3.5 rounded-xl bg-green-600 text-white font-bold disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Continue'}
        </button>
      </div>
    </div>
  );
}
