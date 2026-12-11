// Authentication flow controller — 4-digit PIN login for existing users,
// SMS OTP + Create PIN for new users (or existing users without a PIN yet),
// and email-verified Forgot PIN / Reset PIN across Android, iOS, and Web.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  checkLoginMethod as checkLoginMethodApi,
  forgotPin as forgotPinApi,
  pinLogin as pinLoginApi,
  resetPin as resetPinApi,
  sendOtp as sendOtpApi,
  setPin as setPinApi,
  verifyOtp as verifyOtpApi,
  verifyPinResetOtp as verifyPinResetOtpApi,
  verifyPinResetToken as verifyPinResetTokenApi,
} from '../services/authService';
import {
  normalizePhone,
  isValidPhoneE164,
  DEFAULT_COUNTRY,
} from '../domain/contactIdentifier';
import { debugLog } from '../../../shared/utils/logger.js';
import storage from '../../../shared/lib/storage.js';
import * as nativeLifecycle from '../../../shared/services/nativeLifecycle';
import { persistLocalConsentAcceptance } from '../domain/consent.js';
import { recordConsentAcceptance } from '../services/consent.api.js';
import {
  clearLoginOtpChallenge,
  loadLoginOtpChallenge,
  saveLoginOtpChallenge,
} from '../domain/loginOtpChallenge.js';
import {
  clearLoginPhoneDraft,
  loadLoginPhoneDraft,
  saveLoginPhoneDraft,
} from '../domain/loginPhoneDraft.js';
import {
  consumeResetPinTokenFromWindow,
  extractResetPinTokenFromUrl,
} from '../domain/pin.rules.js';

function detectClientPlatform() {
  try {
    const p = Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
  } catch {
    /* non-capacitor / test environment */
  }
  return 'web';
}

function getWebReturnUrl() {
  if (typeof window === 'undefined' || !window.location) return '';
  if (detectClientPlatform() !== 'web') return '';
  return `${window.location.origin}${window.location.pathname}`;
}

export default function useAuthFlow({ onOtpVerified } = {}) {
  const [initialResetToken] = useState(() => consumeResetPinTokenFromWindow());
  const [restoredChallenge] = useState(() => (initialResetToken ? null : loadLoginOtpChallenge()));
  const [restoredDraft] = useState(() => {
    if (initialResetToken || loadLoginOtpChallenge()) return null;
    return loadLoginPhoneDraft();
  });
  const restored = restoredChallenge || restoredDraft;

  // Step state machine:
  //   'phone' | 'pin' | 'otp' | 'create_pin' | 'forgot_pin' | 'reset_pin'
  const [step, setStep] = useState(() => {
    if (initialResetToken) return 'reset_pin';
    if (restoredChallenge) return 'otp';
    return 'phone';
  });

  // `email` keeps its name for backward-compat with existing UI/tests; holds the phone input.
  const [email, setEmail] = useState(() => restored?.email || '');
  const [countryDial, setCountryDial] = useState(() => restored?.countryDial || DEFAULT_COUNTRY.dial);
  const [verified, setVerified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [activeChannel, setActiveChannel] = useState(() => restoredChallenge?.activeChannel || null);
  const [termsAccepted, setTermsAccepted] = useState(() => restored?.termsAccepted === true);

  // Reset PIN state
  const [forgotSentInfo, setForgotSentInfo] = useState(null);
  const [resetToken, setResetToken] = useState(() => initialResetToken || '');
  const [resetTokenVerifying, setResetTokenVerifying] = useState(false);
  const [resetTokenValid, setResetTokenValid] = useState(false);
  const [resetMaskedEmail, setResetMaskedEmail] = useState('');

  // E.164 phone frozen for PIN / OTP steps.
  const phoneRecipientRef = useRef(restoredChallenge?.phoneRecipient || null);
  // Holds verified OTP auth payload while the user creates their 4-digit PIN.
  const pendingPinSetupRef = useRef(null);

  const otpSent = step === 'otp';
  const setOtpSent = useCallback((flag) => {
    setStep((prev) => (flag ? 'otp' : (prev === 'otp' ? 'phone' : prev)));
  }, []);

  // Keep phone draft warm while typing on the initial screen.
  useEffect(() => {
    if (step !== 'phone') return undefined;
    saveLoginPhoneDraft({
      email,
      countryDial,
      termsAccepted: termsAccepted === true,
    });
    return undefined;
  }, [email, countryDial, termsAccepted, step]);

  const openResetPinWithToken = useCallback((token) => {
    if (!token) return;
    clearLoginOtpChallenge();
    setErrorMessage('');
    setSuccessMessage('');
    setResetToken(token);
    setResetTokenValid(false);
    setStep('reset_pin');
  }, []);

  // Native Android / iOS deep link listener for wellnessvalley://auth/reset-pin?token=...
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let cancelled = false;
    let handle = null;

    const inspectUrl = (url) => {
      if (cancelled || !url) return;
      const token = extractResetPinTokenFromUrl(url);
      if (token) openResetPinWithToken(token);
    };

    nativeLifecycle
      .addAppUrlOpenListener((event) => inspectUrl(event?.url))
      .then((h) => {
        handle = h;
        if (cancelled) handle?.remove?.();
      })
      .catch(() => {});

    nativeLifecycle
      .getLaunchUrl()
      .then((url) => inspectUrl(url))
      .catch(() => {});

    return () => {
      cancelled = true;
      handle?.remove?.();
    };
  }, [openResetPinWithToken]);

  // Verify a link-based reset token if entered via deep link / URL (skip when already verified via in-app email OTP).
  useEffect(() => {
    if (step !== 'reset_pin' || !resetToken || resetTokenValid) return undefined;
    let cancelled = false;
    setResetTokenVerifying(true);
    setErrorMessage('');

    verifyPinResetTokenApi(resetToken)
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data?.verified) {
          setResetTokenValid(true);
          setResetMaskedEmail(data.maskedEmail || '');
          if (data.phone) {
            const normalized = isValidPhoneE164(data.phone)
              ? data.phone
              : normalizePhone(data.phone, DEFAULT_COUNTRY.dial);
            if (isValidPhoneE164(normalized)) {
              phoneRecipientRef.current = normalized;
            }
          }
        } else {
          setResetTokenValid(false);
          setErrorMessage(data?.message || 'This verification link is invalid or has expired.');
        }
      })
      .catch(() => {
        if (cancelled) return;
        setResetTokenValid(false);
        setErrorMessage('Could not verify your reset link. Please try again.');
      })
      .finally(() => {
        if (!cancelled) setResetTokenVerifying(false);
      });

    return () => {
      cancelled = true;
    };
  }, [step, resetToken, resetTokenValid]);

  const finalizeSignIn = useCallback(async ({ user, isNewUser, acceptedConsent }) => {
    const acceptedUserId = user?.id || user?.UserId;
    const needsConsentWrite = acceptedConsent === true
      && user?.consentRequired !== false
      && Boolean(acceptedUserId);

    const finalUser = acceptedConsent === true
      ? { ...user, consentRequired: false }
      : user;

    if (acceptedConsent === true) {
      persistLocalConsentAcceptance();
    }

    const userDataWithNewFlag = { ...finalUser, isNewUser: isNewUser === true };
    storage.set('otpUser', JSON.stringify(userDataWithNewFlag));

    if (needsConsentWrite) {
      recordConsentAcceptance({
        userId: acceptedUserId,
        email: finalUser?.email || undefined,
      }).catch((err) => {
        console.warn('[auth] consent save failed after signup acceptance', err?.message);
      });
    }

    clearLoginOtpChallenge();
    clearLoginPhoneDraft();
    pendingPinSetupRef.current = null;
    if (onOtpVerified) await onOtpVerified(isNewUser === true);
  }, [onOtpVerified]);

  const dispatchOtpForPhone = async (e164) => {
    const data = await sendOtpApi(e164, 'phone');
    const phoneLog = {
      httpStatus: data?._httpStatus,
      success: data?.success,
      hasOtpInResponse: Object.prototype.hasOwnProperty.call(data || {}, 'otp'),
      message: data?.message || '',
      providerError: data?.providerError || '',
      missingConfig: data?.missingConfig || [],
    };
    debugLog('[OTP/SMS] phone sendOtp result', phoneLog);
    if (!data?.success || phoneLog.hasOtpInResponse) {
      // eslint-disable-next-line no-console -- intentional debug for SMS troubleshooting
      console.warn('[OTP/SMS] phone OTP not sent via SMS', phoneLog);
    }
    if (data.success) {
      phoneRecipientRef.current = e164;
      setActiveChannel('phone');
      setStep('otp');
      clearLoginPhoneDraft();
      saveLoginOtpChallenge({
        email,
        countryDial,
        phoneRecipient: e164,
        termsAccepted: termsAccepted === true,
        sentAt: Date.now(),
      });
      return true;
    }
    const missing = Array.isArray(data?.missingConfig) ? data.missingConfig.filter(Boolean) : [];
    setErrorMessage(
      missing.length > 0
        ? `${data.message || 'SMS not configured.'} Missing: ${missing.join(', ')}.`
        : (data.message || 'Failed to send OTP.'),
    );
    return false;
  };

  /**
   * Entry point from the phone screen:
   * - Existing user with PIN → goes straight to 4-digit PIN entry (no OTP).
   * - New user (or existing user without PIN) → sends SMS OTP.
   */
  const continueWithPhone = async () => {
    setSuccessMessage('');
    setErrorMessage('');
    setLoading(true);
    try {
      const e164 = normalizePhone(email, countryDial);
      if (!isValidPhoneE164(e164)) {
        setErrorMessage('Please enter a valid phone number.');
        return { ok: false, step: 'phone' };
      }

      const method = await checkLoginMethodApi(e164);
      if (method?.success && method.mode === 'pin') {
        phoneRecipientRef.current = e164;
        setActiveChannel('phone');
        setStep('pin');
        return { ok: true, step: 'pin' };
      }

      // New user (or existing user who hasn't created a PIN yet): send OTP.
      const sent = await dispatchOtpForPhone(e164);
      return { ok: sent, step: sent ? 'otp' : 'phone' };
    } catch (err) {
      console.warn('[auth] continueWithPhone failed', err);
      setErrorMessage('Unable to continue right now. Please try again.');
      return { ok: false, step: 'phone' };
    } finally {
      setLoading(false);
    }
  };

  const sendOtp = async () => {
    setSuccessMessage('');
    setErrorMessage('');
    setLoading(true);
    try {
      const e164 = phoneRecipientRef.current || normalizePhone(email, countryDial);
      if (!isValidPhoneE164(e164)) {
        setErrorMessage('Please enter a valid phone number.');
        return false;
      }
      return await dispatchOtpForPhone(e164);
    } catch (err) {
      console.warn('[OTP/SMS] sendOtp fetch failed', err);
      setErrorMessage('Failed to send OTP. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const verifyPin = async (pinValue) => {
    setLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    try {
      const phoneRecipient = phoneRecipientRef.current || normalizePhone(email, countryDial);
      if (!phoneRecipient) {
        setErrorMessage('Please enter your mobile number again.');
        setStep('phone');
        return false;
      }

      const data = await pinLoginApi(phoneRecipient, pinValue, {
        consentAccepted: termsAccepted === true,
      });

      if (!data.success) {
        if (data.code === 'PIN_NOT_SET') {
          // Account has no PIN yet — fall back to OTP verification + Create PIN.
          await dispatchOtpForPhone(phoneRecipient);
          return false;
        }
        setErrorMessage(data.message || 'Incorrect PIN. Please try again.');
        return false;
      }

      await finalizeSignIn({
        user: data.user,
        isNewUser: false,
        acceptedConsent: termsAccepted === true,
      });
      return true;
    } catch {
      setErrorMessage('Failed to verify PIN. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (otpValue) => {
    setLoading(true);
    setErrorMessage('');
    setSuccessMessage('');
    setVerified(false);
    try {
      let data;
      if (activeChannel === 'phone') {
        const phoneRecipient = phoneRecipientRef.current;
        if (!phoneRecipient) {
          setErrorMessage('Session expired. Please resend the OTP.');
          return false;
        }
        data = await verifyOtpApi(phoneRecipient, otpValue, undefined, 'phone', {
          consentAccepted: termsAccepted === true,
        });
      } else {
        setErrorMessage('Session expired. Please resend the OTP.');
        return false;
      }
      if (!data.success) {
        setErrorMessage(data.message || 'Invalid OTP.');
        return false;
      }

      // If user does not have a 4-digit PIN yet, ask them to create one before completing login.
      if (data.hasPin === false && data.pinSetupToken) {
        pendingPinSetupRef.current = {
          pinSetupToken: data.pinSetupToken,
          user: data.user,
          isNewUser: data.isNewUser === true,
          acceptedConsent: termsAccepted === true,
        };
        clearLoginOtpChallenge();
        setVerified(true);
        setStep('create_pin');
        return true;
      }

      await finalizeSignIn({
        user: data.user,
        isNewUser: data.isNewUser === true,
        acceptedConsent: termsAccepted === true,
      });
      return true;
    } catch {
      setErrorMessage('Failed to verify OTP. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const saveNewPin = async (pin, confirmPin) => {
    const pending = pendingPinSetupRef.current;
    if (!pending?.pinSetupToken) {
      setErrorMessage('Verification session expired. Please verify your mobile number again.');
      setStep('phone');
      return false;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const data = await setPinApi(pending.pinSetupToken, pin, confirmPin);
      if (!data.success) {
        setErrorMessage(data.message || 'Could not save PIN. Please try again.');
        return false;
      }
      await finalizeSignIn({
        user: pending.user,
        isNewUser: pending.isNewUser,
        acceptedConsent: pending.acceptedConsent,
      });
      return true;
    } catch {
      setErrorMessage('Failed to save PIN. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const openForgotPin = () => {
    setErrorMessage('');
    setSuccessMessage('');
    setForgotSentInfo(null);
    setResetToken('');
    setResetTokenValid(false);
    setStep('forgot_pin');
  };

  const resetForgotPinEmail = () => {
    setErrorMessage('');
    setSuccessMessage('');
    setForgotSentInfo(null);
  };

  const requestPinReset = async (registeredEmail) => {
    setLoading(true);
    setErrorMessage('');
    try {
      const cleanEmail = String(registeredEmail || '').trim().toLowerCase();
      const data = await forgotPinApi(cleanEmail, {
        platform: detectClientPlatform(),
        returnUrl: getWebReturnUrl(),
      });
      if (!data.success) {
        setErrorMessage(data.message || 'Could not send verification code.');
        return false;
      }
      setForgotSentInfo({
        sent: true,
        email: cleanEmail,
        resetSessionId: data.resetSessionId || '',
        maskedEmail: data.maskedEmail || cleanEmail,
        expiresMinutes: data.expiresMinutes || 10,
      });
      return true;
    } catch {
      setErrorMessage('Failed to send verification code. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const verifyResetEmailOtp = async (otpCode) => {
    const targetEmail = forgotSentInfo?.email || '';
    if (!targetEmail) {
      setErrorMessage('Please enter your registered email address first.');
      setForgotSentInfo(null);
      return false;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const data = await verifyPinResetOtpApi({
        email: targetEmail,
        otp: otpCode,
        resetSessionId: forgotSentInfo?.resetSessionId || '',
      });
      if (!data.success || !data.verified || !data.resetToken) {
        setErrorMessage(data.message || 'Incorrect verification code. Please try again.');
        return false;
      }
      setResetToken(data.resetToken);
      setResetTokenValid(true);
      setResetMaskedEmail(data.maskedEmail || forgotSentInfo?.maskedEmail || '');
      if (data.phone) {
        const normalized = isValidPhoneE164(data.phone)
          ? data.phone
          : normalizePhone(data.phone, countryDial);
        if (isValidPhoneE164(normalized)) {
          phoneRecipientRef.current = normalized;
        }
      }
      setForgotSentInfo(null);
      setStep('reset_pin');
      return true;
    } catch {
      setErrorMessage('Failed to verify code. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const submitResetPin = async (newPin, confirmPin) => {
    setLoading(true);
    setErrorMessage('');
    try {
      const data = await resetPinApi(resetToken, newPin, confirmPin);
      if (!data.success) {
        setErrorMessage(data.message || 'Could not reset PIN. Please try again.');
        return false;
      }
      setResetToken('');
      setResetTokenValid(false);
      if (data.phone && !phoneRecipientRef.current) {
        const normalized = isValidPhoneE164(data.phone)
          ? data.phone
          : normalizePhone(data.phone, countryDial);
        if (isValidPhoneE164(normalized)) {
          phoneRecipientRef.current = normalized;
        }
      }
      setSuccessMessage('PIN reset successfully! Sign in with your new 4-digit PIN.');
      if (phoneRecipientRef.current) {
        setStep('pin');
      } else {
        setStep('phone');
      }
      return true;
    } catch {
      setErrorMessage('Failed to reset PIN. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const resetToPhoneScreen = () => {
    clearLoginOtpChallenge();
    setStep('phone');
    setErrorMessage('');
    setSuccessMessage('');
    setVerified(false);
    setForgotSentInfo(null);
    phoneRecipientRef.current = null;
    pendingPinSetupRef.current = null;
    setActiveChannel(null);
  };

  return {
    step,
    email, setEmail,
    countryDial, setCountryDial,
    otpSent, setOtpSent,
    verified, loading, errorMessage, successMessage,
    setErrorMessage,
    activeChannel,
    termsAccepted, setTermsAccepted,
    phoneRecipient: phoneRecipientRef.current,
    forgotSentInfo,
    resetTokenVerifying,
    resetTokenValid,
    resetMaskedEmail,
    continueWithPhone,
    sendOtp,
    verifyPin,
    verifyOtp,
    saveNewPin,
    openForgotPin,
    resetForgotPinEmail,
    requestPinReset,
    verifyResetEmailOtp,
    submitResetPin,
    resetOtpScreen: resetToPhoneScreen,
  };
}
