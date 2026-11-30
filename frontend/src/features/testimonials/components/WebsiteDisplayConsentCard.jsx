/**
 * Minimal consent UI: checkbox only (below Result Video).
 * Tick → mobile SMS OTP panel opens immediately → auto-fills & auto-verifies on same device
 * just like Login OTP (WebOTP / AndroidSmsRetriever / iOS one-time-code) → after verify,
 * checkbox stays checked.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import OtpInputCells from '../../../shared/components/OtpInputCells.jsx';
import { scheduleFocusInputForKeyboard } from '../../../shared/utils/focusInputForKeyboard.js';
import useOtpInput from '../../user/hooks/useOtpInput';
import useWebOtp from '../../user/hooks/useWebOtp';
import useResendCountdown from '../../user/hooks/useResendCountdown';
import { SMS_OTP_LENGTH, isValidSmsOtp } from '../../user/domain/otpLength';
import { nextOtpLastTried, shouldSubmitOtp } from '../../user/domain/otpAutoVerify';
import { DEMO_LOGIN_OTP } from '../../user/domain/demoAccount';
import {
  requestDisplayConsentOtp,
  verifyDisplayConsentOtp,
  revokeDisplayConsent,
} from '../services/testimonialApi.js';

const CONSENT_COPY =
  'I agree to upload this document to display in website by all my Upline';

const OWNER_HINT =
  'If you own a coach website, verifying this also allows consented downlines to appear on your site.';

export default function WebsiteDisplayConsentCard({
  userId,
  testimonial,
  onChanged,
  showOwnerHint = true,
}) {
  const propConsented = Boolean(testimonial?.websiteDisplayConsentAt);
  const propAgreedPending = Boolean(testimonial?.websiteDisplayAgreed) && !propConsented;

  const [localConsented, setLocalConsented] = useState(propConsented);
  const [agreed, setAgreed] = useState(propConsented || propAgreedPending);
  const [otpOpen, setOtpOpen] = useState(propAgreedPending);
  const [maskedPhone, setMaskedPhone] = useState('');
  const [isDemoPhone, setIsDemoPhone] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState(null);

  const otpCtl = useOtpInput(SMS_OTP_LENGTH);
  const resend = useResendCountdown(60, otpOpen && !localConsented && !propConsented && Boolean(maskedPhone));
  const lastTriedRef = useRef('');

  const photoVerified = testimonial?.status === 'verified';
  const videoVerified = testimonial?.videoStatus === 'verified';
  const canConsent = photoVerified || videoVerified;
  const consented = localConsented || propConsented;
  const busy = sending || verifying;

  useEffect(() => {
    if (propConsented) {
      setLocalConsented(true);
      setAgreed(true);
      setOtpOpen(false);
      setIsDemoPhone(false);
      otpCtl.reset();
      lastTriedRef.current = '';
      setError(null);
      return;
    }
    // Agreed on server but OTP not verified yet — keep the OTP panel visible
    // (e.g. after a parent refresh mid-flow).
    if (propAgreedPending) {
      setAgreed(true);
      setOtpOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset helpers are stable
  }, [propConsented, propAgreedPending]);

  // Auto-focus first cell so iOS QuickType / OS keyboard surfaces SMS autofill.
  useEffect(() => {
    if (!otpOpen || consented) return undefined;
    return scheduleFocusInputForKeyboard(() => otpCtl.refs.current[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs.current is stable
  }, [otpOpen, consented]);

    // Demo mobile account: auto-fill fixed OTP like Login.js
    useEffect(() => {
      if (!otpOpen || consented || !isDemoPhone) return undefined;
      const timer = setTimeout(() => {
        otpCtl.fillAll(DEMO_LOGIN_OTP);
      }, 400);
      return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- fill once when demo OTP opens
    }, [otpOpen, consented, isDemoPhone]);

    // Same-device SMS auto-fill (Android Native SMS User Consent / WebOTP API).
    const handleWebOtp = useCallback((code) => {
      if (code) {
        otpCtl.fillAll(code);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps -- fillAll updates setOtp/refs cleanly
    }, []);
    useWebOtp(handleWebOtp, Boolean(canConsent && otpOpen && !consented && !verifying));

    const verifyOtpCode = useCallback(async (rawCode) => {
      const code = String(rawCode ?? '').trim();
      setError(null);
    if (!isValidSmsOtp(code)) {
      setError('Enter the 4-digit OTP sent to your mobile');
      return;
    }
    setVerifying(true);
    try {
      await verifyDisplayConsentOtp({ userId, otp: code });
      setLocalConsented(true);
      setAgreed(true);
      setOtpOpen(false);
      setIsDemoPhone(false);
      otpCtl.reset();
      lastTriedRef.current = '';
      onChanged?.();
    } catch (err) {
      setError(err?.message || 'Verification failed');
    } finally {
      setVerifying(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- userId and onChanged drive request
  }, [userId, onChanged]);

  // Auto-verify as soon as all 4 digits are filled (WebOTP, iOS autofill, paste, or typing).
  useEffect(() => {
    if (!otpOpen || consented) return;
    const didSubmit = shouldSubmitOtp({
      isComplete: otpCtl.isComplete,
      verified: consented,
      loading: verifying,
      value: otpCtl.value,
      lastTried: lastTriedRef.current,
    });
    lastTriedRef.current = nextOtpLastTried({
      isComplete: otpCtl.isComplete,
      value: otpCtl.value,
      lastTried: lastTriedRef.current,
      didSubmit,
    });
    if (didSubmit) {
      void verifyOtpCode(otpCtl.value);
    }
  }, [otpOpen, consented, otpCtl.isComplete, otpCtl.value, verifying, verifyOtpCode]);

  if (!canConsent) return null;

  const sendOtp = async ({ keepOpenOnError = false } = {}) => {
    setError(null);
    setSending(true);
    lastTriedRef.current = '';
    otpCtl.reset();
    try {
      const data = await requestDisplayConsentOtp({
        userId,
        websiteDisplayAgreed: true,
      });
      setMaskedPhone(data?.maskedPhone || '');
      setIsDemoPhone(Boolean(data?.isDemo));
      setOtpOpen(true);
      resend.start(60);
      // Do not call onChanged here — parent refresh remounts and could hide the OTP panel.
    } catch (err) {
      setError(err?.message || 'Could not send SMS OTP');
      if (!keepOpenOnError) {
        setAgreed(false);
        setOtpOpen(false);
      }
    } finally {
      setSending(false);
    }
  };

  const clearPendingAgree = async () => {
    setOtpOpen(false);
    setIsDemoPhone(false);
    otpCtl.reset();
    lastTriedRef.current = '';
    setMaskedPhone('');
    setAgreed(false);
    setError(null);
    // Clear server-side agreed flag so a later reload does not re-open OTP alone.
    try {
      await revokeDisplayConsent({ userId });
    } catch {
      /* non-fatal — local UI already cleared */
    }
  };

  const onToggleAgree = async (checked) => {
    setError(null);
    if (consented) {
      if (!checked) {
        setVerifying(true);
        try {
          await revokeDisplayConsent({ userId });
          setLocalConsented(false);
          setAgreed(false);
          setOtpOpen(false);
          setIsDemoPhone(false);
          otpCtl.reset();
          lastTriedRef.current = '';
          onChanged?.();
        } catch (err) {
          setError(err?.message || 'Could not revoke');
          setAgreed(true);
        } finally {
          setVerifying(false);
        }
      }
      return;
    }

    if (checked) {
      // Open OTP card immediately so WebOTP / AndroidSmsRetriever starts listening before SMS arrives.
      setAgreed(true);
      setOtpOpen(true);
      await sendOtp();
    } else {
      setVerifying(true);
      try {
        await clearPendingAgree();
      } finally {
        setVerifying(false);
      }
    }
  };

  return (
    <div className="space-y-2 px-0.5">
      <label className="flex items-start gap-2.5 text-[13px] leading-snug text-slate-800">
        <input
          type="checkbox"
          checked={agreed || consented}
          disabled={busy}
          onChange={(e) => { void onToggleAgree(e.target.checked); }}
          className="mt-0.5 shrink-0"
        />
        <span>{CONSENT_COPY}</span>
      </label>
      {showOwnerHint ? (
        <p className="pl-6 text-[11px] leading-snug text-slate-500">
          {OWNER_HINT}
        </p>
      ) : null}

      {!consented && otpOpen ? (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
              {isDemoPhone ? (
                <p className="text-center text-[12px] text-slate-600">
                  Verification code will fill automatically
                </p>
              ) : maskedPhone ? (
                <p className="text-center text-[12px] text-slate-600">
                  Code sent via SMS to <strong>{maskedPhone}</strong>
                </p>
              ) : (
                <p className="text-center text-[12px] text-slate-500">
                  {sending ? 'Sending OTP via SMS to your mobile…' : 'Enter the 4-digit OTP sent to your mobile'}
                </p>
              )}

          <OtpInputCells
                otpCtl={otpCtl}
                length={SMS_OTP_LENGTH}
                disabled={verifying}
                className="flex justify-center gap-2.5"
                cellClassName="w-11 h-12 text-center text-xl font-bold border-2 rounded-xl focus:outline-none transition-all duration-200 focus:border-emerald-500"
                cellStyle={(digit) => (digit
                  ? { borderColor: '#34d399', backgroundColor: '#ecfdf5' }
                  : { borderColor: '#cbd5e1', backgroundColor: '#ffffff' })}
              />

              <div className="flex gap-2">
                <TouchFeedbackButton
                  onClick={() => { void clearPendingAgree(); }}
                  disabled={busy}
                  className="flex-1 rounded-xl border border-slate-200 bg-white py-2 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </TouchFeedbackButton>
                <TouchFeedbackButton
                  onClick={() => { void verifyOtpCode(otpCtl.value); }}
                  disabled={busy || !otpCtl.isComplete}
                  className="flex-1 rounded-xl bg-emerald-600 py-2 text-sm font-bold text-white disabled:opacity-50"
                >
                  {verifying ? 'Verifying…' : 'Confirm'}
                </TouchFeedbackButton>
              </div>

              <div className="text-center">
                {maskedPhone && !resend.canResend ? (
                  <p className="py-1 text-[12px] text-slate-500">
                    Resend OTP in <span className="font-semibold text-emerald-700">{resend.countdown}s</span>
                  </p>
                ) : (
                  <TouchFeedbackButton
                    onClick={() => { void sendOtp({ keepOpenOnError: true }); }}
                    disabled={busy}
                    className="w-full py-1 text-[12px] font-semibold text-emerald-700"
                  >
                    Resend OTP
                  </TouchFeedbackButton>
                )}
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="text-[12px] text-rose-600">{error}</p>
          ) : null}
        </div>
      );
}
