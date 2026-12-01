/**
 * One later field: skippable until the admin skip limit or must-fill day.
 */
import React, { useState } from 'react';
import { isFlagEnabled } from '../../../config/featureFlags';
import { saveProfile } from '../../user/services/profileService';
import { saveWeight } from '../../weight/services/weight.api';
import DiseaseMultiSelect from '../../testimonials/components/DiseaseMultiSelect';
import { EVENT_LEVEL_OPTIONS } from '../../user/domain/eventProfilePrefs';
import {
  COMMUNITY_POSITION_OTP_FLAG,
  filterSelectableCommunityPositions,
  rememberConfirmedCommunityPosition,
} from '../../user/domain/communityPosition';
import { EMAIL_OTP_LENGTH } from '../../user/domain/otpLength';
import useOtpInput from '../../user/hooks/useOtpInput';
import OtpInputCells from '../../../shared/components/OtpInputCells.jsx';
import {
  requestCommunityPosition,
  verifyCommunityPositionOtp,
} from '../../user/services/communityPosition.api';
import { recordFieldCollectionAction } from '../services/fieldCollection.api';
import { deferFieldForSession } from '../domain/sessionDefer';
import ProfileIntroFields from '../../user/components/profile/ProfileIntroFields';
import { PROFILE_INTRO_KEYS, introPayload, validateProfileIntro } from '../../user/domain/profileIntro';
import DietIcon from '../../../shared/components/icons/DietIcon';
import {
  CHOICE_FIELD_SPECS,
  NUMERIC_FIELD_SPECS,
  buildScheduledFieldUpdate,
  numericFieldLabel,
} from '../domain/scheduledFieldSpec';

const inputCls = 'w-full px-3 py-3 border-2 border-gray-200 rounded-xl text-base focus:outline-none focus:border-green-400';

function accountIds(user) {
  return {
    email: user?.email || user?.Email || '',
    userId: user?.id || user?.UserId || user?.userId || null,
  };
}

export default function FieldCollectionPrompt({ user, prompt, apiBaseUrl, onDone }) {
  const [value, setValue] = useState('');
  const [issues, setIssues] = useState([]);
  const [healthQuery, setHealthQuery] = useState('');
  const [languages, setLanguages] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [positionPending, setPositionPending] = useState(null);
  const positionOtpCtl = useOtpInput(EMAIL_OTP_LENGTH);
  const positionOtpEnabled = isFlagEnabled(COMMUNITY_POSITION_OTP_FLAG);
  const blocking = prompt?.mode === 'ask_blocking';
  const { email, userId } = accountIds(user);

  const saveValue = async () => {
    const payload = {};
    if (userId) payload.userId = userId;
    else if (email) payload.email = email;
        if (NUMERIC_FIELD_SPECS[prompt.key] || CHOICE_FIELD_SPECS[prompt.key]) {
          const update = buildScheduledFieldUpdate(prompt.key, value);
          if (!update.ok) {
            setError(update.error);
            return false;
          }
            if (update.kind === 'weight') {
              if (!userId) {
                setError('Sign in again, then save this weight.');
                return false;
              }
              const result = await saveWeight({ userId, weightValue: update.weightValue, unit: 'kg' });
              if (!result.ok || result.data?.success === false) {
                throw new Error(result.data?.message || 'Could not save weight.');
              }
            } else {
              if (prompt.key === 'fatPercent' && !userId && !email) {
                setError('Sign in again, then save Fat %.');
                return false;
              }
              Object.assign(payload, update.payload);
            }
            } else if (prompt.key === 'healthIssues') {
              let finalIssues = Array.isArray(issues) ? [...issues] : [];
              if (
                healthQuery.trim().toLowerCase() === 'none' &&
                !finalIssues.some((s) => String(s || '').trim().toLowerCase() === 'none')
              ) {
                finalIssues.push('None');
              }
                if (blocking && finalIssues.length === 0) {
                  setError('Please select your health issues or type "None".');
                  return false;
                }
                payload.recoveredHealthIssues = finalIssues;
              } else if (prompt.key === 'communityPosition') {
                if (!value) {
                  setError('Choose a community position.');
                  return false;
                }
                // 3.5.6+ ignores eventLevel on profile POST — use coach OTP instead.
                if (positionOtpEnabled) {
                  if (positionPending?.status === 'pending') {
                    const data = await verifyCommunityPositionOtp({
                      userId: userId || undefined,
                      email: email || undefined,
                      otp: positionOtpCtl.value,
                    });
                    rememberConfirmedCommunityPosition(userId, data.positionCode || value);
                  } else {
                    const data = await requestCommunityPosition({
                      userId: userId || undefined,
                      email: email || undefined,
                      positionCode: value,
                    });
                    if (data.alreadyHeld) {
                      rememberConfirmedCommunityPosition(userId, data.positionCode || value);
                    } else {
                      setPositionPending(data.communityPositionRequest || null);
                      return false;
                    }
                  }
                  await recordFieldCollectionAction({
                    userId,
                    fieldKey: prompt.key,
                    action: 'filled',
                    apiBaseUrl,
                  });
                  if (Number(prompt.askEveryDays) === 0) deferFieldForSession(userId, prompt.key);
                  return true;
                }
                if (!EVENT_LEVEL_OPTIONS.includes(value)) {
                  setError('Choose a community position.');
                  return false;
                }
                payload.eventLevel = value;
              } else if (PROFILE_INTRO_KEYS.includes(prompt.key)) {
                const introValues = {
                  professionalTitle: value,
                  instagram: value,
                  youtube: value,
                  linkedin: value,
                  herbalifeJoinedOn: value,
                  aboutMe: value,
                  qualification: value,
                  languages,
                };
                const message = validateProfileIntro(introValues, [prompt.key]);
                if (message) {
                  setError(message);
                  return false;
                }
                const filled = prompt.key === 'languages'
                  ? languages.length > 0
                  : String(value || '').trim() !== '';
                if (!filled) {
                  setError('Fill this to continue.');
                  return false;
                }
                Object.assign(payload, introPayload(introValues, [prompt.key]));
              } else {
                setError('This field cannot be saved here.');
                return false;
              }
              if (prompt.key !== 'currentWeight') {
                const saved = await saveProfile(payload);
                if (prompt.key === 'fatPercent') {
                  const persisted = saved?.data?.bodyFat;
                  const okFat = persisted != null && Number.isFinite(Number(persisted));
                  if (!okFat) {
                    throw new Error(
                      saved?.data?.bodyFatError
                      || 'Could not save Fat %. Please try again.',
                    );
                  }
                }
              }
              await recordFieldCollectionAction({
                userId,
                fieldKey: prompt.key,
                action: 'filled',
                apiBaseUrl,
              });
              if (Number(prompt.askEveryDays) === 0) deferFieldForSession(userId, prompt.key);
              return true;
            };

            const handleSave = async () => {
              setSaving(true);
              setError('');
              try {
                const ok = await saveValue();
                if (ok) await onDone?.();
              } catch (err) {
                setError(err?.message || 'Could not save.');
              } finally {
                setSaving(false);
              }
            };

            const handleSkip = async () => {
              setSaving(true);
              setError('');
              try {
                await recordFieldCollectionAction({
                  userId,
                  fieldKey: prompt.key,
                  action: 'skip',
                  apiBaseUrl,
                });
                deferFieldForSession(userId, prompt.key);
                await onDone?.();
              } catch (err) {
                setError(err?.message || 'Could not skip.');
              } finally {
                setSaving(false);
              }
            };

            const numericSpec = NUMERIC_FIELD_SPECS[prompt.key];
            const choiceSpec = CHOICE_FIELD_SPECS[prompt.key];

            return (
              <div className="fixed inset-0 z-[10060] bg-gray-50 flex flex-col">
                <div className={`px-5 pt-12 pb-6 text-white ${blocking ? 'bg-amber-600' : 'bg-emerald-600'}`}>
                  <h1 className="text-xl font-bold">{prompt.label}</h1>
                  <p className="text-sm text-white/90 mt-1">
                    {blocking
                      ? 'Required now'
                      : `${prompt.skipsRemaining} skip${prompt.skipsRemaining === 1 ? '' : 's'} left`}
                  </p>
                </div>
                <div className="flex-1 overflow-y-auto px-4 py-5">
                  <div className="max-w-md mx-auto bg-white rounded-2xl shadow-sm border border-gray-100 p-4 space-y-3">
                    {prompt.key === 'communityPosition' ? (
                      <div className="space-y-2">
                          {
                            filterSelectableCommunityPositions(EVENT_LEVEL_OPTIONS).map((option) => (
                              <button
                                key={option}
                                type="button"
                                disabled={saving || positionPending?.status === 'pending'}
                                onClick={() => {
                                  setValue(option);
                                  setError('');
                                  setPositionPending(null);
                                }}
                                className={`w-full text-left rounded-xl border px-3 py-3 text-sm font-semibold disabled:opacity-60 ${value === option
                                  ? 'border-green-500 bg-green-50 text-green-800'
                                  : 'border-gray-200 bg-white text-gray-800'
                                  }`}
                              >
                                {option}
                              </button>
                            ))
                          }
              { positionOtpEnabled && positionPending?.status === 'pending' ? (
                            <div className="space-y-3 pt-2">
                              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                We sent an approval code to your coach{' '}
                                <strong>{positionPending.approverName || 'your coach'}</strong>
                                {positionPending.approverEmail ? ` (${positionPending.approverEmail})` : ''}.
                                Enter the code they give you.
                              </p>
                              <OtpInputCells
                                otpCtl={positionOtpCtl}
                                length={EMAIL_OTP_LENGTH}
                                emailOtp
                                disabled={saving}
                                onComplete={() => handleSave()}
                                cellClassName="w-10 h-12 text-center text-lg font-semibold border border-gray-300 rounded-lg"
                              />
                            </div>
                          ) : null}
                      </div>
                    ) : prompt.key === 'healthIssues' ? (
            <DiseaseMultiSelect
              value={issues}
              onChange={setIssues}
              onQueryChange={setHealthQuery}
              required={prompt.mode === 'ask_blocking'}
            />
                    ) : PROFILE_INTRO_KEYS.includes(prompt.key) ? (
                      <ProfileIntroFields
                        values={{
                          professionalTitle: value,
                          instagram: value,
                          youtube: value,
                          linkedin: value,
                          herbalifeJoinedOn: value,
                          aboutMe: value,
                          qualification: value,
                          languages,
                        }}
                        keys={[prompt.key]}
                        onChange={(key, next) => {
                          if (key === 'languages') setLanguages(next);
                          else setValue(next);
                          setError('');
                        }}
                      />
                    ): choiceSpec ? (
                    <div>
                      <p className="text-sm font-semibold text-gray-700 mb-2">
                        {prompt.label} <span className="text-red-500">*</span>
                      </p>
                      <div className={prompt.key === 'lifestyle' ? 'space-y-2' : 'grid grid-cols-2 gap-2'}>
                        {choiceSpec.options.map((option) => {
                          const selected = value === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => {
                                setValue(option.value);
                                setError('');
                              }}
                              className={prompt.key === 'lifestyle'
                                ? `w-full text-left rounded-xl border px-3 py-3 transition-all ${selected
                                  ? 'border-green-500 bg-green-50 text-green-900'
                                  : 'border-gray-200 bg-white text-gray-800'
                                }`
                                : `py-3 px-2 rounded-xl text-sm font-semibold border-2 transition-all flex items-center justify-center gap-1.5 ${selected
                                  ? 'border-green-500 bg-green-50 text-green-800'
                                  : 'border-gray-200 bg-white text-gray-700'
                                }`}
                            >
                              {prompt.key === 'diet' && (
                                <DietIcon value={option.value} emojiClassName="text-lg" />
                              )}
                              <span>{option.label}</span>
                              {option.description ? (
                                <span className="block text-xs font-normal text-gray-500 mt-0.5">
                                  {option.description}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    ) : numericSpec ? (
                    <label className="block text-sm font-semibold text-gray-700">
                      {numericFieldLabel(prompt.label, prompt.key)} <span className="text-red-500">*</span>
                      <input
                        inputMode={numericSpec.inputMode}
                        placeholder={numericSpec.placeholder || ''}
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        className={`${inputCls} mt-1`}
                      />
                    </label>
                    ) : (
                    <p className="text-sm text-gray-600">
                      This field cannot be updated from this screen. Please update it in your profile.
                    </p>
          )}
                    {error ? <p className="text-sm text-red-600">{error}</p> : null}
                  </div>
                </div>
                <div className="px-4 pb-5 pt-2 bg-gray-50 space-y-2 max-w-md mx-auto w-full">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={
                      saving
                      || (prompt.key === 'communityPosition'
                        && positionPending?.status === 'pending'
                        && !positionOtpCtl.isComplete)
                    }
                    className="w-full py-3.5 rounded-xl bg-green-600 text-white font-bold disabled:opacity-50"
                  >
                    {saving
                      ? 'Saving…'
                      : (prompt.key === 'communityPosition' && positionPending?.status === 'pending'
                        ? 'Confirm code'
                        : 'Save')}
                  </button>
                  {!blocking && (
                    <button
                      type="button"
                      onClick={handleSkip}
                      disabled={saving}
                      className="w-full py-3 rounded-xl border border-gray-300 text-gray-700 font-semibold disabled:opacity-50"
                    >
                      Skip for now
                    </button>
                  )}
                </div>
              </div>
            );
          }
