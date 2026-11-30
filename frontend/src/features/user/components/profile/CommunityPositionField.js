/**
 * Profile Community Position — catalog role below Community ID.
 * Choosing a role does not email anyone. Send request emails the coach, who
 * Approves or Rejects in that email; the role updates automatically.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_COMMUNITY_POSITION_CODE,
  communityPositionDraftAfterSync,
  filterSelectableCommunityPositions,
  isGuestCommunityPosition,
  positionUsageLine,
  readHeldCommunityPosition,
  rememberConfirmedCommunityPosition,
} from '../../domain/communityPosition';
import {
  listCommunityPositions,
  requestCommunityPosition,
} from '../../services/communityPosition.api';
import CoachEmailApprovalBanner from './CoachEmailApprovalBanner';

const selectClass =
  'w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none bg-white text-gray-900 disabled:bg-gray-50';

export default function CommunityPositionField({
  userId = null,
  email = '',
  confirmedCode = '',
  pendingRequest = null,
  hasVerifiedCommunityId = false,
  otpEnabled = false,
  disabled = false,
  onChange,
  onSettled,
}) {
  const settledCodeRef = useRef('');
  const choosingRef = useRef(false);
  const [positions, setPositions] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(
    pendingRequest?.positionCode || confirmedCode || readHeldCommunityPosition(userId) || 'GUEST',
  );
  const [pending, setPending] = useState(pendingRequest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // After OTP verify, ignore stale parent pendingRequest until confirmedCode catches up.
  const optimisticCodeRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    listCommunityPositions()
      .then((rows) => {
        if (!cancelled) setPositions(rows);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message || 'Could not load community positions.');
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (choosingRef.current) return;
    const next = communityPositionDraftAfterSync({
      settledCode: settledCodeRef.current || readHeldCommunityPosition(userId),
      confirmedCode,
      pendingRequest,
    });
    if (next.clearSettled) settledCodeRef.current = '';
    setPending(next.pending);
    setDraft(next.draft);
  }, [pendingRequest, confirmedCode, pendingRequest?.id, pendingRequest?.positionCode, userId]);

  const applyConfirmed = (code, settlePayload = null) => {
    const saved = String(code || '').trim();
    if (!saved) return;
    optimisticCodeRef.current = saved;
    setPending(null);
    setDraft(saved);
    onChange?.(saved);
    onSettled?.(settlePayload || {
      positionCode: saved,
      eventLevel: saved,
      communityPositionRequest: null,
    });
  };

  const confirmedIsGuest = !String(confirmedCode || '').trim() || isGuestCommunityPosition(confirmedCode);
  const selectablePositions = filterSelectableCommunityPositions(positions);
  const options = [...selectablePositions];
  [confirmedCode, pending?.positionCode, draft].forEach((code) => {
    if (
      code
      && !isGuestCommunityPosition(code)
      && !options.some((row) => row.code === code)
    ) {
      options.push({ code, label: code, featureKey: '', usageNote: '' });
    }
  });
  const selectValue = !hasVerifiedCommunityId
    ? (confirmedIsGuest ? DEFAULT_COMMUNITY_POSITION_CODE : String(confirmedCode || '').trim())
    : (isGuestCommunityPosition(draft) ? '' : (draft || ''));
  const selected = options.find((row) => row.code === selectValue) || null;
  const usage = (!hasVerifiedCommunityId && confirmedIsGuest)
    ? ''
    : positionUsageLine(selected);
  const pendingForDraft = Boolean(
    hasVerifiedCommunityId
    && otpEnabled
    && pending
    && pending.status === 'pending'
    && !isGuestCommunityPosition(draft)
    && pending.positionCode === draft,
  );
  const heldCode = readHeldCommunityPosition(userId);
  const needsSend = Boolean(
    hasVerifiedCommunityId
    && otpEnabled
    && draft
    && !isGuestCommunityPosition(draft)
    && draft !== (confirmedCode || '')
    && draft !== heldCode
    && !pendingForDraft,
  );

  const sendRequest = async (code, { force = false } = {}) => {
    if (!otpEnabled) {
      onChange?.(code);
      return;
    }
    if (!code || busy) return;
    if (!force && code === (confirmedCode || '') && !pending) return;
    if (!force && pending?.status === 'pending' && pending.positionCode === code) return;
    setBusy(true);
    setError('');
    try {
      const data = await requestCommunityPosition({
        userId: userId || undefined,
        email: email || undefined,
        positionCode: code,
      });
      if (data.alreadyHeld) {
        const saved = data.positionCode || code;
        rememberConfirmedCommunityPosition(userId, saved);
        choosingRef.current = false;
        settledCodeRef.current = saved;
        setPending(null);
        setDraft(saved);
        onChange?.(saved);
        onSettled?.();
        return;
      }
      optimisticCodeRef.current = '';
      setPending(data.communityPositionRequest || null);
      if (data.communityPositionRequest?.positionCode) {
        setDraft(data.communityPositionRequest.positionCode);
      }
    } catch (err) {
      setError(err?.message || 'Could not send the approval request.');
      setDraft(pending?.positionCode || confirmedCode || '');
    } finally {
      setBusy(false);
    }
  };

  const approver = String(pending?.approverName || 'your coach').trim();
  const approverEmail = String(pending?.approverEmail || '').trim();

  return (
    <div>
      <label htmlFor="profile-community-position" className="block text-sm font-medium text-gray-700 mb-1">
        Community Position
      </label>
      <select
        id="profile-community-position"
        value={selectValue}
        disabled={
          disabled
          || busy
          || !hasVerifiedCommunityId
          || (selectablePositions.length === 0 && !confirmedCode)
        }
        onChange={(event) => {
          if (!hasVerifiedCommunityId) return;
          const next = event.target.value;
          if (!next || isGuestCommunityPosition(next)) {
            setDraft(pending?.positionCode || confirmedCode || '');
            return;
          }
          setError('');
          choosingRef.current = Boolean(next && next !== (confirmedCode || readHeldCommunityPosition(userId)));
          if (settledCodeRef.current && next !== settledCodeRef.current) {
            settledCodeRef.current = '';
          }
          setDraft(next);
          if (!otpEnabled) onChange?.(next);
        }}
        className={selectClass}
        style={{ fontSize: '16px' }}
      >
        {!hasVerifiedCommunityId ? (
          <option value={confirmedIsGuest ? DEFAULT_COMMUNITY_POSITION_CODE : selectValue}>
            {confirmedIsGuest ? 'Guest' : selectValue}
          </option>
        ) : (
          <>
            <option value="">Choose community position</option>
            {options.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label || option.code}
              </option>
            ))}
          </>
        )}
      </select>
      {usage && (
        <p className="text-xs text-gray-500 mt-1">{usage}</p>
      )}
      {!hasVerifiedCommunityId && (
        <p className="text-xs text-amber-700 mt-1">
          Verify your Community ID above to change your community position.
        </p>
      )}
      {hasVerifiedCommunityId && confirmedIsGuest && !needsSend && !pendingForDraft && (
        <p className="text-xs text-gray-500 mt-1">
          Current position: Guest. Choose your new community position (Guest cannot be selected again).
        </p>
      )}
      {needsSend && confirmedCode && (
        <p className="text-xs text-gray-500 mt-1">
          Current position: {confirmedIsGuest ? 'Guest' : confirmedCode}. Send a verification code to request {draft}.
        </p>
      )}
      {hasVerifiedCommunityId && otpEnabled && (!draft || isGuestCommunityPosition(draft)) && (
        <p className="text-xs text-gray-400 mt-1">
          Choose a role, then send a verification code to your coach.
        </p>
      )}
      {needsSend && (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => sendRequest(draft)}
          className="mt-2 w-full py-2 rounded-lg text-sm font-semibold text-white bg-green-600 disabled:bg-gray-300 disabled:text-gray-500"
        >
          {busy ? 'Sending…' : 'Send approval email'}
        </button>
      )}
      {hasVerifiedCommunityId && !otpEnabled && (
        <p className="text-xs text-gray-400 mt-1">
          Saved with your profile. Each role is used by the feature named on it.
        </p>
      )}
      {pendingForDraft && (
        <CoachEmailApprovalBanner
          className="mt-3"
          title="Waiting for coach approval"
          coachName={approver}
          coachEmail={approverEmail}
          changedFields={pending?.positionCode ? [`Community position ${pending.positionCode}`] : ['Community position']}
          busy={busy}
          onResend={() => sendRequest(draft, { force: true })}
          resendLabel="Resend email"
        />
      )}
      {(error || loadError) && (
        <p className="text-xs text-red-600 mt-2">{error || loadError}</p>
      )}
    </div>
  );
}
