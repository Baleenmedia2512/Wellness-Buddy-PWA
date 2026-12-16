/**
 * Scheduled or blocking prompt-based field collection screen.
 * - Skippable fields show one field per page with "Skip for now" and "Skip all".
 * - Overdue / skip-exhausted blocking fields are grouped together on one single page.
 */
import React, { useEffect, useRef, useState } from 'react';
import { isFlagEnabled } from '../../../config/featureFlags';
import { fetchProfile, saveProfile } from '../../user/services/profileService';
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
import { deferFieldForSession, deferFieldsForSession } from '../domain/sessionDefer';
import ProfileIntroFields from '../../user/components/profile/ProfileIntroFields';
import {
  PROFILE_INTRO_KEYS,
  introPayload,
  resolveDisplayedHerbalifeJoinedOn,
  todayHerbalifeDate,
  validateProfileIntro,
} from '../../user/domain/profileIntro';
import DietIcon from '../../../shared/components/icons/DietIcon';
import {
  CHOICE_FIELD_SPECS,
  NUMERIC_FIELD_SPECS,
  blockingPromptBanner,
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

export default function FieldCollectionPrompt({
  user,
  prompt,
  prompts,
  skippableFields = [],
  apiBaseUrl,
  onDone,
}) {
  const promptList = Array.isArray(prompts) && prompts.length > 0
    ? prompts
    : (prompt ? [prompt] : []);
  const primaryPrompt = promptList[0];

  const [valuesByKey, setValuesByKey] = useState({});
  const [issues, setIssues] = useState([]);
  const [healthQuery, setHealthQuery] = useState('');
  const [languages, setLanguages] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [positionPending, setPositionPending] = useState(null);
  const savedKeysRef = useRef(new Set());
  const positionOtpCtl = useOtpInput(EMAIL_OTP_LENGTH);
  const positionOtpEnabled = isFlagEnabled(COMMUNITY_POSITION_OTP_FLAG);
  const blocking = promptList.some((item) => item?.mode === 'ask_blocking');
  const isMulti = promptList.length > 1;
  const { email, userId } = accountIds(user);
  const asksJoinDate = promptList.some((item) => item?.key === 'herbalifeJoinedOn');

  useEffect(() => {
    if (!asksJoinDate || (!userId && !email)) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await fetchProfile(userId ? { userId, email } : email);
        if (cancelled) return;
        const next = resolveDisplayedHerbalifeJoinedOn(data || {});
        setValuesByKey((prev) => (
          prev.herbalifeJoinedOn ? prev : { ...prev, herbalifeJoinedOn: next }
        ));
      } catch {
        if (cancelled) return;
        const next = todayHerbalifeDate();
        setValuesByKey((prev) => (
          prev.herbalifeJoinedOn ? prev : { ...prev, herbalifeJoinedOn: next }
        ));
      }
    })();
    return () => { cancelled = true; };
  }, [asksJoinDate, email, userId]);

  if (!primaryPrompt) return null;

  const setFieldValue = (key, next) => {
    setValuesByKey((prev) => ({ ...prev, [key]: next }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
    setError('');
  };

  const buildIntroValues = () => ({
    professionalTitle: valuesByKey.professionalTitle || '',
    instagram: valuesByKey.instagram || '',
    youtube: valuesByKey.youtube || '',
    linkedin: valuesByKey.linkedin || '',
    herbalifeJoinedOn: valuesByKey.herbalifeJoinedOn || '',
    aboutMe: valuesByKey.aboutMe || '',
    qualification: valuesByKey.qualification || '',
    languages,
  });

  const saveAllValues = async () => {
    const nextFieldErrors = {};
    let weightUpdate = null;
    const profilePayload = {};
    const profileKeys = [];
    let communityOtpAction = null;

    for (const item of promptList) {
      const key = item.key;
      if (savedKeysRef.current.has(key)) continue;

      if (NUMERIC_FIELD_SPECS[key] || CHOICE_FIELD_SPECS[key]) {
        const update = buildScheduledFieldUpdate(key, valuesByKey[key] ?? '');
        if (!update.ok) {
          nextFieldErrors[key] = update.error;
          continue;
        }
        if (update.kind === 'weight') {
          if (!userId) {
            nextFieldErrors[key] = 'Sign in again, then save this weight.';
            continue;
          }
          weightUpdate = update.weightValue;
        } else {
          if (key === 'fatPercent' && !userId && !email) {
            nextFieldErrors[key] = 'Sign in again, then save Fat %.';
            continue;
          }
          Object.assign(profilePayload, update.payload);
          profileKeys.push(key);
        }
      } else if (key === 'healthIssues') {
        const finalIssues = Array.isArray(issues) ? [...issues] : [];
        if (
          healthQuery.trim().toLowerCase() === 'none'
          && !finalIssues.some((s) => String(s || '').trim().toLowerCase() === 'none')
        ) {
          finalIssues.push('None');
        }
        if (blocking && finalIssues.length === 0) {
          nextFieldErrors[key] = 'Please select your health issues or type "None".';
          continue;
        }
        profilePayload.recoveredHealthIssues = finalIssues;
        profileKeys.push(key);
      } else if (key === 'communityPosition') {
        const posVal = valuesByKey.communityPosition || '';
        if (!posVal) {
          nextFieldErrors[key] = 'Choose a community position.';
          continue;
        }
        // 3.5.6+ ignores eventLevel on profile POST — use coach OTP instead.
        if (positionOtpEnabled) {
          if (positionPending?.status === 'pending') {
            if (!positionOtpCtl.isComplete) {
              nextFieldErrors[key] = 'Enter the approval code.';
              continue;
            }
            communityOtpAction = 'verify';
          } else {
            communityOtpAction = 'request';
          }
        } else {
          if (!EVENT_LEVEL_OPTIONS.includes(posVal)) {
            nextFieldErrors[key] = 'Choose a community position.';
            continue;
          }
          profilePayload.eventLevel = posVal;
          profileKeys.push(key);
        }
      } else if (PROFILE_INTRO_KEYS.includes(key)) {
        const introValues = buildIntroValues();
        const message = validateProfileIntro(introValues, [key]);
        if (message) {
          nextFieldErrors[key] = message;
          continue;
        }
        const filled = key === 'languages'
          ? languages.length > 0
          : String(valuesByKey[key] || '').trim() !== '';
        if (!filled) {
          nextFieldErrors[key] = 'Fill this to continue.';
          continue;
        }
        Object.assign(profilePayload, introPayload(introValues, [key]));
        profileKeys.push(key);
      } else {
        nextFieldErrors[key] = 'This field cannot be saved here.';
      }
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError(
        isMulti
          ? 'Please complete all highlighted fields above.'
          : Object.values(nextFieldErrors)[0],
      );
      return false;
    }

    const newlySavedKeys = [];

    if (weightUpdate != null) {
      const result = await saveWeight({ userId, weightValue: weightUpdate, unit: 'kg' });
      if (!result.ok || result.data?.success === false) {
        throw new Error(result.data?.message || 'Could not save weight.');
      }
      savedKeysRef.current.add('currentWeight');
      newlySavedKeys.push('currentWeight');
    }

    if (profileKeys.length > 0) {
      const payload = {};
      if (userId) payload.userId = userId;
      else if (email) payload.email = email;
      Object.assign(payload, profilePayload);

      const saved = await saveProfile(payload);
      if (profileKeys.includes('fatPercent')) {
        const persisted = saved?.data?.bodyFat;
        const okFat = persisted != null && Number.isFinite(Number(persisted));
        if (!okFat) {
          throw new Error(
            saved?.data?.bodyFatError
            || 'Could not save Fat %. Please try again.',
          );
        }
      }
      for (const key of profileKeys) {
        savedKeysRef.current.add(key);
        newlySavedKeys.push(key);
      }
    }

    if (communityOtpAction === 'verify') {
      const data = await verifyCommunityPositionOtp({
        userId: userId || undefined,
        email: email || undefined,
        otp: positionOtpCtl.value,
      });
      rememberConfirmedCommunityPosition(userId, data.positionCode || valuesByKey.communityPosition);
      savedKeysRef.current.add('communityPosition');
      newlySavedKeys.push('communityPosition');
    } else if (communityOtpAction === 'request') {
      const data = await requestCommunityPosition({
        userId: userId || undefined,
        email: email || undefined,
        positionCode: valuesByKey.communityPosition,
      });
      if (data.alreadyHeld) {
        rememberConfirmedCommunityPosition(userId, data.positionCode || valuesByKey.communityPosition);
        savedKeysRef.current.add('communityPosition');
        newlySavedKeys.push('communityPosition');
      } else {
        if (newlySavedKeys.length > 0) {
          await recordFieldCollectionAction({
            userId,
            fieldKey: newlySavedKeys.length === 1 ? newlySavedKeys[0] : undefined,
            fieldKeys: newlySavedKeys,
            action: 'filled',
            apiBaseUrl,
          });
        }
        setPositionPending(data.communityPositionRequest || null);
        return false;
      }
    }

    if (newlySavedKeys.length > 0) {
      await recordFieldCollectionAction({
        userId,
        fieldKey: newlySavedKeys.length === 1 ? newlySavedKeys[0] : undefined,
        fieldKeys: newlySavedKeys,
        action: 'filled',
        apiBaseUrl,
      });
    }
    return true;
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const ok = await saveAllValues();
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
        fieldKey: primaryPrompt.key,
        action: 'skip',
        apiBaseUrl,
      });
      deferFieldForSession(userId, primaryPrompt.key);
      await onDone?.();
    } catch (err) {
      setError(err?.message || 'Could not skip.');
    } finally {
      setSaving(false);
    }
  };

  const handleSkipAll = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await recordFieldCollectionAction({
        userId,
        action: 'skip_all',
        apiBaseUrl,
      });
      const skipped = Array.isArray(res?.data?.skippedKeys) && res.data.skippedKeys.length > 0
        ? res.data.skippedKeys
        : skippableFields.map((item) => item.key);
      deferFieldsForSession(userId, skipped);
      await onDone?.();
    } catch (err) {
      setError(err?.message || 'Could not skip all fields.');
    } finally {
      setSaving(false);
    }
  };

  const introValues = buildIntroValues();
  const hasCommunityPendingOtp = promptList.some((item) => item.key === 'communityPosition')
    && positionPending?.status === 'pending';

  const renderFieldInput = (item) => {
    const key = item.key;
    const val = valuesByKey[key] ?? '';
    const numericSpec = NUMERIC_FIELD_SPECS[key];
    const choiceSpec = CHOICE_FIELD_SPECS[key];

    if (key === 'communityPosition') {
      return (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-gray-700">
            {item.label} <span className="text-red-500">*</span>
          </p>
          {filterSelectableCommunityPositions(EVENT_LEVEL_OPTIONS).map((option) => (
            <button
              key={option}
              type="button"
              disabled={saving || positionPending?.status === 'pending'}
              onClick={() => {
                setFieldValue('communityPosition', option);
                setPositionPending(null);
              }}
              className={`w-full text-left rounded-xl border px-3 py-3 text-sm font-semibold disabled:opacity-60 ${val === option
                ? 'border-green-500 bg-green-50 text-green-800'
                : 'border-gray-200 bg-white text-gray-800'
              }`}
            >
              {option}
            </button>
          ))}
          {positionOtpEnabled && positionPending?.status === 'pending' ? (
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
      );
    }

    if (key === 'healthIssues') {
      return (
        <DiseaseMultiSelect
          value={issues}
          onChange={(next) => {
            setIssues(next);
            setFieldErrors((prev) => {
              if (!prev.healthIssues) return prev;
              const copy = { ...prev };
              delete copy.healthIssues;
              return copy;
            });
            setError('');
          }}
          onQueryChange={setHealthQuery}
          required={item.mode === 'ask_blocking'}
        />
      );
    }

    if (PROFILE_INTRO_KEYS.includes(key)) {
      return (
        <ProfileIntroFields
          values={introValues}
          keys={[key]}
          onChange={(changedKey, next) => {
            if (changedKey === 'languages') {
              setLanguages(next);
              setFieldErrors((prev) => {
                if (!prev.languages) return prev;
                const copy = { ...prev };
                delete copy.languages;
                return copy;
              });
              setError('');
            } else {
              setFieldValue(changedKey, next);
            }
          }}
        />
      );
    }

    if (choiceSpec) {
      return (
        <div>
          <p className="text-sm font-semibold text-gray-700 mb-2">
            {item.label} <span className="text-red-500">*</span>
          </p>
          <div className={key === 'lifestyle' ? 'space-y-2' : 'grid grid-cols-2 gap-2'}>
            {choiceSpec.options.map((option) => {
              const selected = val === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setFieldValue(key, option.value)}
                  className={key === 'lifestyle'
                    ? `w-full text-left rounded-xl border px-3 py-3 transition-all ${selected
                      ? 'border-green-500 bg-green-50 text-green-900'
                      : 'border-gray-200 bg-white text-gray-800'
                    }`
                    : `py-3 px-2 rounded-xl text-sm font-semibold border-2 transition-all flex items-center justify-center gap-1.5 ${selected
                      ? 'border-green-500 bg-green-50 text-green-800'
                      : 'border-gray-200 bg-white text-gray-700'
                    }`}
                >
                  {key === 'diet' && (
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
      );
    }

    if (numericSpec) {
      return (
        <label className="block text-sm font-semibold text-gray-700">
          {numericFieldLabel(item.label, key)} <span className="text-red-500">*</span>
          <input
            inputMode={numericSpec.inputMode}
            placeholder={numericSpec.placeholder || ''}
            value={val}
            onChange={(e) => setFieldValue(key, e.target.value)}
            className={`${inputCls} mt-1`}
          />
        </label>
      );
    }

    return (
      <p className="text-sm text-gray-600">
        This field cannot be updated from this screen. Please update it in your profile.
      </p>
    );
  };

  return (
    <div className="fixed inset-0 z-[10060] bg-gray-50 flex flex-col">
      <div className={`px-5 pt-12 pb-6 text-white ${blocking ? 'bg-amber-600' : 'bg-emerald-600'}`}>
        <h1 className="text-xl font-bold">
          {blocking && isMulti ? 'Mandatory details' : primaryPrompt.label}
        </h1>
        <p className="text-sm text-white/90 mt-1">
          {blocking
            ? `${primaryPrompt.phase === 'scheduled' ? 'Required today' : 'Required now'}${isMulti ? ` · ${promptList.length} fields` : ''}`
            : `${primaryPrompt.skipsRemaining} skip${primaryPrompt.skipsRemaining === 1 ? '' : 's'} left${skippableFields.length > 1 ? ` · ${skippableFields.length} fields pending` : ''}`}
        </p>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="max-w-md mx-auto space-y-4">
          {blocking && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 leading-relaxed">
              {blockingPromptBanner(promptList)}
            </div>
          )}
          {promptList.map((item) => {
            const itemError = fieldErrors[item.key];
            const alreadySaved = savedKeysRef.current.has(item.key);
            return (
              <div
                key={item.key}
                className={`bg-white rounded-2xl shadow-sm border p-4 space-y-2 ${
                  itemError ? 'border-red-300' : 'border-gray-100'
                }`}
              >
                {renderFieldInput(item)}
                {alreadySaved && !itemError ? (
                  <p className="text-xs font-medium text-emerald-700">Saved</p>
                ) : null}
                {itemError ? <p className="text-xs text-red-600">{itemError}</p> : null}
              </div>
            );
          })}
          {error ? <p className="text-sm text-red-600 px-1">{error}</p> : null}
        </div>
      </div>
      <div className="px-4 pb-5 pt-2 bg-gray-50 space-y-2 max-w-md mx-auto w-full">
        <button
          type="button"
          onClick={handleSave}
          disabled={
            saving
            || (hasCommunityPendingOtp && !positionOtpCtl.isComplete)
          }
          className="w-full py-3.5 rounded-xl bg-green-600 text-white font-bold disabled:opacity-50"
        >
          {saving
            ? 'Saving…'
            : (hasCommunityPendingOtp
              ? 'Confirm code'
              : (isMulti ? 'Save & Continue' : 'Save'))}
        </button>
        {!blocking && (
          <>
            <button
              type="button"
              onClick={handleSkip}
              disabled={saving}
              className="w-full py-3 rounded-xl border border-gray-300 text-gray-700 font-semibold disabled:opacity-50"
            >
              Skip for now
            </button>
            {skippableFields.length > 1 && (
              <button
                type="button"
                onClick={handleSkipAll}
                disabled={saving}
                className="w-full py-3 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 font-semibold disabled:opacity-50"
              >
                Skip all ({skippableFields.length})
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
