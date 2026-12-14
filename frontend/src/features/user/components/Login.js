// src/features/user/components/Login.js
// Orchestrator — wires useAuthFlow + useOtpInput + useResendCountdown across:
//   - Phone entry (existing users → 4-digit PIN, new users → SMS OTP)
//   - 4-digit PIN login for existing users
//   - SMS OTP verification + Create 4-digit PIN for new users
//   - Forgot PIN / Reset PIN via email verification link (Android, iOS, and Web)
import React, { useEffect, useState } from 'react';
import TermsAndConditions from '../../../shared/components/TermsAndConditions';
import PrivacyPolicy from '../../../shared/components/PrivacyPolicy';
import wellnessValleyIcon from '../../../assets/wellness-valley-icon.png';
import useAuthFlow from '../hooks/useAuthFlow';
import useOtpInput from '../hooks/useOtpInput';
import useResendCountdown from '../hooks/useResendCountdown';
import { SMS_OTP_LENGTH } from '../domain/otpLength';
import { DEMO_LOGIN_OTP, isDemoPhone } from '../domain/demoAccount';
import { focusInputForKeyboard } from '../../../shared/utils/focusInputForKeyboard.js';
import LoginBlobs from './login/LoginBlobs';
import LoginEmailEntry from './login/LoginEmailEntry';
import LoginOtpEntry from './login/LoginOtpEntry';
import LoginPinEntry from './login/LoginPinEntry.jsx';
import CreatePinStep from './login/CreatePinStep.jsx';
import ForgotPinStep from './login/ForgotPinStep.jsx';
import ResetPinStep from './login/ResetPinStep.jsx';

const Login = ({ onSignIn, loading, error, onOtpVerified, forceOtpVerification }) => {
  const auth = useAuthFlow({ onOtpVerified });
  const otpCtl = useOtpInput(SMS_OTP_LENGTH);
  const resend = useResendCountdown(60, auth.otpSent);
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);

  useEffect(() => {
    if (forceOtpVerification) { auth.setOtpSent(true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: listed deps would cause an infinite re-render
  }, [forceOtpVerification]);

  // Login is always brand green — clear leftover premium blue after sign-out.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    document.documentElement.classList.remove('premium-theme');
    return undefined;
  }, []);

  // Cashfree / demo phone: auto-fill fixed OTP so reviewers are not blocked by SMS.
  useEffect(() => {
    if (!auth.otpSent) return;
    if (!isDemoPhone(auth.email, auth.countryDial)) return;
    const timer = setTimeout(() => {
      otpCtl.fillAll(DEMO_LOGIN_OTP);
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fill once when OTP step opens
  }, [auth.otpSent]);

  const handleContinuePhone = async () => {
    const res = await auth.continueWithPhone();
    if (res?.ok && res.step === 'otp') resend.start(60);
  };

  const handleResendOtp = async () => {
    auth.setErrorMessage('');
    otpCtl.reset();
    const ok = await auth.sendOtp();
    if (ok) resend.start(60);
  };

  const handleBackToPhone = () => {
    auth.resetOtpScreen();
    otpCtl.reset();
    resend.start(60);
  };

  const headerCopy = (() => {
    switch (auth.step) {
      case 'pin':
        return {
          title: 'Enter Your PIN',
          subtitle: 'Enter your 4-digit PIN to sign in',
        };
      case 'otp':
        return {
          title: 'Enter OTP',
          subtitle: isDemoPhone(auth.email, auth.countryDial)
            ? 'Verification code will fill automatically'
            : `We've sent a ${SMS_OTP_LENGTH}-digit code via SMS to your phone`,
        };
      case 'create_pin':
        return {
          title: 'Create 4-Digit PIN',
          subtitle: 'Set a 4-digit PIN for faster sign-in next time',
        };
      case 'forgot_pin':
        return {
          title: auth.forgotSentInfo?.sent ? 'Verify Email Code' : 'Reset Your PIN',
          subtitle: auth.forgotSentInfo?.sent
            ? 'Enter the 4-digit code sent to your registered email'
            : 'Verify your registered email address to reset your PIN',
        };
      case 'reset_pin':
        return {
          title: 'Set New PIN',
          subtitle: 'Create and confirm your new 4-digit login PIN',
        };
      default:
        return {
          title: 'Wellness Valley',
          subtitle: 'Your Personal Guide to a Healthier, Fitter & Better You',
        };
    }
  })();

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-6 xs:py-8 relative overflow-hidden"
      style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 24px)', paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 24px)' }}>
      <LoginBlobs />
      <div className="w-full max-w-sm xs:max-w-md bg-white/90 backdrop-blur-sm rounded-2xl shadow-xl overflow-hidden relative z-10 border border-white/20">
        <div className="h-1.5 xs:h-2 bg-gradient-to-r from-green-400 to-teal-400" />
        <div className="p-5 xs:p-6 sm:p-8">
          <div className="text-center mb-6 xs:mb-8">
            <div className="w-20 h-20 xs:w-24 xs:h-24 rounded-2xl flex items-center justify-center mx-auto mb-3 xs:mb-4 overflow-hidden">
              <img src={wellnessValleyIcon} alt="Wellness Valley" draggable="false"
                className="w-full h-full object-contain brand-logo"
                style={{ WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none', WebkitUserDrag: 'none' }} />
            </div>
            <h1 className="text-2xl xs:text-3xl font-bold text-gray-800 mb-1.5 xs:mb-2">
              {headerCopy.title}
            </h1>
            <p className="text-sm xs:text-base text-gray-500">
              {headerCopy.subtitle}
            </p>
          </div>

          {auth.step === 'phone' && (
            <LoginEmailEntry
              email={auth.email}
              setEmail={auth.setEmail}
              countryDial={auth.countryDial}
              setCountryDial={auth.setCountryDial}
              onSubmit={handleContinuePhone}
              loading={auth.loading}
              errorMessage={auth.errorMessage}
              successMessage={auth.successMessage}
              termsAccepted={auth.termsAccepted}
              setTermsAccepted={auth.setTermsAccepted}
              onOpenTerms={() => setShowTerms(true)}
              onOpenPrivacy={() => setShowPrivacy(true)}
              onForgotPin={auth.openForgotPin}
            />
          )}

          {auth.step === 'pin' && (
            <LoginPinEntry
              phoneRecipient={auth.phoneRecipient}
              onSubmitPin={auth.verifyPin}
              onForgotPin={auth.openForgotPin}
              onBack={handleBackToPhone}
              loading={auth.loading}
              errorMessage={auth.errorMessage}
              successMessage={auth.successMessage}
            />
          )}

          {auth.step === 'otp' && (
            <LoginOtpEntry
              otpCtl={otpCtl}
              onVerify={auth.verifyOtp}
              loading={auth.loading}
              verified={auth.verified}
              errorMessage={auth.errorMessage}
              successMessage={auth.successMessage}
              countdown={resend.countdown}
              canResend={resend.canResend}
              onResend={handleResendOtp}
              onBack={handleBackToPhone}
            />
          )}

          {auth.step === 'create_pin' && (
            <CreatePinStep
              onSavePin={auth.saveNewPin}
              loading={auth.loading}
              errorMessage={auth.errorMessage}
            />
          )}

          {auth.step === 'forgot_pin' && (
            <ForgotPinStep
              onRequestReset={auth.requestPinReset}
              onVerifyOtp={auth.verifyResetEmailOtp}
              onChangeEmail={auth.resetForgotPinEmail}
              onBack={handleBackToPhone}
              loading={auth.loading}
              errorMessage={auth.errorMessage}
              sentInfo={auth.forgotSentInfo}
            />
          )}

          {auth.step === 'reset_pin' && (
            <ResetPinStep
              verifyingToken={auth.resetTokenVerifying}
              tokenValid={auth.resetTokenValid}
              maskedEmail={auth.resetMaskedEmail}
              onResetPin={auth.submitResetPin}
              onRequestNewLink={auth.openForgotPin}
              onBackToLogin={handleBackToPhone}
              loading={auth.loading}
              errorMessage={auth.errorMessage}
            />
          )}
        </div>
      </div>

      {showTerms && (
        <TermsAndConditions
          onClose={() => {
            setShowTerms(false);
            requestAnimationFrame(() => {
              focusInputForKeyboard(document.getElementById('recipient'));
            });
          }}
        />
      )}
      {showPrivacy && (
        <PrivacyPolicy
          onClose={() => {
            setShowPrivacy(false);
            requestAnimationFrame(() => {
              focusInputForKeyboard(document.getElementById('recipient'));
            });
          }}
        />
      )}
    </div>
  );
};

export default Login;
