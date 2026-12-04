import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { motion } from 'framer-motion';
import wellnessValleyIcon from '../assets/wellness-valley-icon.png';
import storage from '../shared/lib/storage';
import { debugLog } from '../shared/utils/logger';
import { getStatus } from '../features/user/services/user.api.js';
import { isAppUpdateRequiredResponse } from '../shared/services/appVersionEnforce.client.js';

const API_BASE = process.env.REACT_APP_API_BASE_URL;
const DEMO_EMAIL = 'testereasywork@gmail.com';

const APPROVAL_WAITING = 'waiting';
const APPROVAL_APPROVED = 'approved';
const APPROVAL_REJECTED = 'rejected';
const APPROVAL_EXPIRED = 'expired';

const ValidateOTP = ({
  onClose,
  onSuccess,
  onLogout,
  isReactivationFlow = false,
  userEmail: userEmailProp = '',
  userId: userIdProp = null,
  coachName: coachNameProp = '',
}) => {
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [requestInfo, setRequestInfo] = useState(null);
  const [approvalState, setApprovalState] = useState(APPROVAL_WAITING);
  const [resending, setResending] = useState(false);
  const [demoSkipping, setDemoSkipping] = useState(false);
  const isReactivationFlowRef = useRef(isReactivationFlow);
  const completedRef = useRef(false);

  useEffect(() => {
    isReactivationFlowRef.current = isReactivationFlow;
  }, [isReactivationFlow]);

  useEffect(() => {
    debugLog('🟦 [ValidateOTP] Component MOUNTED', { isReactivationFlow });
    const mountTime = Date.now();
    return () => {
      const duration = ((Date.now() - mountTime) / 1000).toFixed(2);
      debugLog(`🟦 [ValidateOTP] Component UNMOUNTED (was visible for ${duration}s)`);
    };
  }, [isReactivationFlow]);

  const markApprovedAndContinue = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setApprovalState(APPROVAL_APPROVED);
    setError('');
    storage.set('coachOtpVerified', 'true');
    setTimeout(() => {
      if (onSuccess) onSuccess();
      else if (onClose) onClose();
    }, 1200);
  }, [onSuccess, onClose]);

  const applyStatusPayload = useCallback((data) => {
    if (!data || isAppUpdateRequiredResponse(data) || completedRef.current) return;

    if (data?.setupComplete && (!isReactivationFlowRef.current || data?.hasUpline)) {
      markApprovedAndContinue();
      return;
    }

    const decisionStatus = String(
      data?.pendingRequest?.status
      || data?.lastApprovalDecision?.status
      || '',
    ).toLowerCase();

    if (decisionStatus === 'rejected') {
      setApprovalState(APPROVAL_REJECTED);
      setRequestInfo(data.lastApprovalDecision || data.pendingRequest || null);
      setError('');
      return;
    }

    if (data?.pendingRequest) {
      setRequestInfo(data.pendingRequest);
      const expired = Boolean(data.pendingRequest.expired || data.pendingRequestExpired);
      if (expired) {
        setApprovalState(APPROVAL_EXPIRED);
        setError('This approval request expired. Send a fresh email to your sponsor.');
      } else {
        setApprovalState(APPROVAL_WAITING);
        setError('');
      }
      return;
    }

    if (
      !isReactivationFlowRef.current
      && !data?.setupComplete
      && decisionStatus !== 'rejected'
      && decisionStatus !== 'approved'
    ) {
      setError('No pending verification found. You can go back and select your coach again.');
    }
  }, [markApprovedAndContinue]);

  const fetchRequestInfo = useCallback(async () => {
    try {
      const userEmail = userEmailProp || storage.get('userEmail');
      const userId = userIdProp
        || storage.get('userId')
        || storage.get('dbUserId')
        || null;
      if (!userEmail && !userId) {
        setError('Session expired. Please login again.');
        return;
      }

      debugLog('🟦 [ValidateOTP] Fetching user status from API...');
      const data = await getStatus(userEmail ? { email: userEmail } : { userId });
      debugLog('🟦 [ValidateOTP] API Response:', data);
      applyStatusPayload(data);
    } catch (err) {
      console.error('🔴 [ValidateOTP] Error fetching request info:', err);
      if (!isReactivationFlowRef.current) {
        setError('Could not load verification status. Check your connection and try again.');
      }
    }
  }, [userEmailProp, userIdProp, applyStatusPayload]);

  useEffect(() => {
    if (isReactivationFlow) {
      debugLog('🟦 [ValidateOTP] Reactivation flow - resetting approval wait');
      setError('');
      setApprovalState(APPROVAL_WAITING);
      completedRef.current = false;
    }
    fetchRequestInfo();
  }, [isReactivationFlow, fetchRequestInfo]);

  // Poll / focus-refresh until sponsor Approves or Rejects in email.
  useEffect(() => {
    if (approvalState === APPROVAL_APPROVED || approvalState === APPROVAL_REJECTED) {
      return undefined;
    }

    const checkApprovalProgress = async () => {
      try {
        const userEmail = (userEmailProp || storage.get('userEmail') || '').toLowerCase().trim();
        const uid = userIdProp || storage.get('userId') || storage.get('dbUserId') || null;
        if (!userEmail && !uid) return;
        const data = await getStatus(userEmail ? { email: userEmail } : { userId: uid });
        applyStatusPayload(data);
      } catch {
        /* ignore transient network poll error */
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkApprovalProgress();
    };
    window.addEventListener('focus', checkApprovalProgress);
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = setInterval(checkApprovalProgress, 5000);
    checkApprovalProgress();
    return () => {
      window.removeEventListener('focus', checkApprovalProgress);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(intervalId);
    };
  }, [userEmailProp, userIdProp, approvalState, applyStatusPayload]);

  const handleResendApproval = async () => {
    if (resending) return;
    const userEmail = userEmailProp || storage.get('userEmail');
    const userId = userIdProp
      || storage.get('userId')
      || storage.get('dbUserId')
      || null;
    const coachId = requestInfo?.coachId;
    if ((!userEmail && !userId) || !coachId) {
      setError('Unable to resend. Go back and select your coach again.');
      return;
    }
    setResending(true);
    setError('');
    try {
      const body = { coachId };
      if (userEmail) body.email = userEmail;
      else body.userId = userId;
      await axios.post(`${API_BASE}/api/upline/request`, body);
      setApprovalState(APPROVAL_WAITING);
      completedRef.current = false;
      await fetchRequestInfo();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to send a new approval email.');
    } finally {
      setResending(false);
    }
  };

  const handleCancel = async () => {
    try {
      const userEmail = userEmailProp || storage.get('userEmail');
      const userId = userIdProp || storage.get('userId');
      if (!userEmail && !userId) {
        setError('Account not found. Please login again.');
        return;
      }

      setCancelling(true);

      const body = {};
      if (userEmail) body.email = userEmail;
      if (userId) body.userId = userId;

      await axios.post(`${API_BASE}/api/upline/cancel-request`, body);

      debugLog('🟦 [ValidateOTP] User clicked Cancel, closing modal');
      if (onClose) onClose();
    } catch (err) {
      console.error('🔴 [ValidateOTP] Cancel error:', err);
      setError('Failed to cancel request');
    } finally {
      setCancelling(false);
    }
  };

  /** Demo account only — legacy OTP bypass still hits validate-otp with 0000. */
  const handleDemoSkip = async () => {
    if (demoSkipping) return;
    setDemoSkipping(true);
    setError('');
    try {
      const userEmail = userEmailProp || storage.get('userEmail');
      const userId = userIdProp
        || storage.get('userId')
        || storage.get('dbUserId')
        || null;
      const body = { otp: '0000' };
      if (userEmail) body.email = userEmail;
      else body.userId = userId;
      await axios.post(`${API_BASE}/api/upline/validate-otp`, body);
      markApprovedAndContinue();
    } catch (err) {
      setError(err.response?.data?.error || 'Demo skip failed');
    } finally {
      setDemoSkipping(false);
    }
  };

  const title = approvalState === APPROVAL_APPROVED
    ? 'Sponsor Approved'
    : approvalState === APPROVAL_REJECTED
      ? 'Not Approved'
      : approvalState === APPROVAL_EXPIRED
        ? 'Request Expired'
        : 'Verify Request';

  const sponsorName = String(requestInfo?.coachName || coachNameProp || '').trim();
  const showInfoBanner = approvalState !== APPROVAL_REJECTED;
  const infoCopy = approvalState === APPROVAL_APPROVED
    ? 'Your sponsor approved the request. Continuing…'
    : approvalState === APPROVAL_EXPIRED
      ? 'The previous approval request has expired. Send a fresh approval email to your sponsor.'
      : sponsorName
        ? `We've emailed an approval request with Approve & Reject buttons to your sponsor: ${sponsorName}. Once they tap Approve, this page will continue automatically.`
        : "We've emailed an approval request with Approve & Reject buttons to your sponsor. Once they tap Approve, this page will continue automatically.";

  const isDemo = (userEmailProp || storage.get('userEmail') || '').toLowerCase().trim() === DEMO_EMAIL;

  return (
    <div className="fixed inset-0 z-[9999] bg-green-900/40 backdrop-blur-sm flex items-center justify-center sm:p-6 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="w-full h-full sm:h-auto sm:max-w-md bg-white sm:rounded-[2rem] shadow-2xl overflow-hidden relative flex flex-col"
      >
        <button
          onClick={onLogout}
          className="absolute right-4 top-4 z-10 text-gray-400 hover:text-red-500 transition-colors p-2 rounded-full hover:bg-red-50"
          title="Log Out"
          type="button"
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
        </button>

        <div className="px-8 pt-6 pb-6 shrink-0">
          <div className="flex items-center gap-3 pr-12 mb-4">
            <div className="w-14 h-14 shrink-0 rounded-2xl flex items-center justify-center overflow-hidden">
              <img
                src={wellnessValleyIcon}
                alt="Wellness Valley"
                className="w-full h-full object-contain brand-logo"
                draggable="false"
                style={{
                  WebkitUserSelect: 'none',
                  userSelect: 'none',
                  WebkitTouchCallout: 'none',
                  WebkitUserDrag: 'none',
                }}
              />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 text-left">
              {title}
            </h1>
          </div>

          {showInfoBanner ? (
            <div className={`border rounded-xl p-4 mb-4 text-left ${
              approvalState === APPROVAL_APPROVED
                ? 'bg-green-50 border-green-100'
                : 'bg-blue-50 border-blue-100'
            }`}
            >
              <p className={`text-sm leading-relaxed ${
                approvalState === APPROVAL_APPROVED
                  ? 'text-green-800'
                  : 'text-blue-800'
              }`}
              >
                {infoCopy}
              </p>
            </div>
          ) : null}
        </div>

        <div className="px-8 pb-10 flex-1 overflow-y-auto custom-scrollbar">
          <div className="flex flex-col items-center justify-center min-h-[9.5rem] mb-6" role="status" aria-live="polite">
            {approvalState === APPROVAL_APPROVED ? (
              <>
                <div className="w-20 h-20 rounded-full bg-green-100 flex items-center justify-center mb-4">
                  <svg className="w-10 h-10 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <p className="text-green-700 font-semibold text-base text-center">
                  Sponsor approved
                </p>
              </>
            ) : approvalState === APPROVAL_REJECTED ? (
              <>
                <div className="w-20 h-20 rounded-full bg-red-100 flex items-center justify-center mb-4">
                  <svg className="w-10 h-10 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </div>
                <p className="text-red-700 font-semibold text-base text-center px-2 mb-5">
                  Your sponsor has not approved your request. Please check with your sponsor to know the reason.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof onLogout === 'function') onLogout();
                  }}
                  className="w-full max-w-xs py-3.5 rounded-xl font-bold text-base bg-gray-900 text-white hover:bg-gray-800 transition-colors"
                >
                  Exit
                </button>
              </>
            ) : (
              <>
                <div className="flex items-center justify-center gap-2.5 h-14 mb-4" aria-label="Waiting for sponsor approval">
                  <span className="w-3.5 h-3.5 rounded-full bg-green-500 animate-bounce [animation-delay:-0.3s]" />
                  <span className="w-3.5 h-3.5 rounded-full bg-green-500 animate-bounce [animation-delay:-0.15s]" />
                  <span className="w-3.5 h-3.5 rounded-full bg-green-500 animate-bounce" />
                </div>
                <p className="text-gray-500 text-sm font-medium text-center">
                  Waiting for your sponsor to approve…
                </p>
              </>
            )}
          </div>

          {error && approvalState !== APPROVAL_REJECTED ? (
            <div className="text-center mb-6">
              <span className="text-red-500 font-medium text-sm flex items-center justify-center gap-1">
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                {error}
              </span>
            </div>
          ) : null}

          {(approvalState === APPROVAL_EXPIRED || approvalState === APPROVAL_REJECTED) && requestInfo?.coachId ? (
            <button
              type="button"
              className="w-full mb-3 py-3.5 rounded-xl font-bold text-base bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
              onClick={handleResendApproval}
              disabled={resending || cancelling}
            >
              {resending ? 'Sending approval email…' : 'Email sponsor again'}
            </button>
          ) : null}

          {isDemo && approvalState === APPROVAL_WAITING ? (
            <button
              type="button"
              className="w-full mb-3 py-3 rounded-xl font-semibold text-sm text-gray-500 border border-gray-200 hover:bg-gray-50 transition-all flex items-center justify-center gap-2"
              onClick={handleDemoSkip}
              disabled={demoSkipping}
            >
              <span>{demoSkipping ? 'Continuing…' : 'Skip & Continue (Demo)'}</span>
            </button>
          ) : null}

          {!isReactivationFlow && approvalState !== APPROVAL_APPROVED ? (
            <div className="mt-2 text-center">
              <button
                type="button"
                onClick={handleCancel}
                disabled={cancelling}
                className="w-full py-3 rounded-xl font-semibold text-sm border-2 border-gray-300 text-gray-600 hover:border-red-400 hover:text-red-500 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 mx-auto transition-all"
              >
                {cancelling ? (
                  <>
                    <div className="animate-spin h-4 w-4 border-2 border-gray-400 border-t-transparent rounded-full" />
                    <span>Cancelling...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                    <span>Go Back To Select Different Sponsor</span>
                  </>
                )}
              </button>
            </div>
          ) : null}
        </div>
      </motion.div>
    </div>
  );
};

export default ValidateOTP;
