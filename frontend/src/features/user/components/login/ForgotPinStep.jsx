// Forgot PIN / Reset PIN step — sends a 4-digit OTP to the user's registered email
// and verifies it right inside the app before proceeding to Set New PIN.
import React, { useEffect, useState } from 'react';
import { MailCheck } from 'lucide-react';
import NativeInput from '../../../../shared/components/NativeInput.jsx';
import PinInputCells from './PinInputCells.jsx';
import { isValidPin } from '../../domain/pin.rules.js';

const Spinner = () => (
  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const ForgotPinStep = ({
  onRequestReset,
  onVerifyOtp,
  onChangeEmail,
  onBack,
  loading,
  errorMessage,
  sentInfo,
}) => {
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (!sentInfo?.sent) {
      setOtp('');
      setResendCooldown(0);
      return undefined;
    }
    setResendCooldown(60);
    return undefined;
  }, [sentInfo?.sent, sentInfo?.resetSessionId]);

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const handleSendOtp = async (e) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || loading) return;
    await onRequestReset(trimmed);
  };

  const handleVerifyOtp = async (code) => {
    const targetCode = typeof code === 'string' ? code : otp;
    if (!isValidPin(targetCode) || loading) return;
    const ok = await onVerifyOtp(targetCode);
    if (!ok) setOtp('');
  };

  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    await handleVerifyOtp(otp);
  };

  const handleResend = async () => {
    const targetEmail = (sentInfo?.email || email).trim();
    if (!targetEmail || loading || resendCooldown > 0) return;
    setOtp('');
    const ok = await onRequestReset(targetEmail);
    if (ok) setResendCooldown(60);
  };

  if (sentInfo?.sent) {
    return (
      <form onSubmit={handleOtpSubmit} className="space-y-5">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 mx-auto rounded-full bg-green-50 flex items-center justify-center text-green-600">
            <MailCheck className="w-6 h-6" />
          </div>
          <p className="text-sm text-gray-700">
            Enter the 4-digit code sent to{' '}
            <span className="text-green-700 font-semibold">
              {sentInfo.maskedEmail || email}
            </span>
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2.5 text-center">
            Email Verification Code
          </label>
          <PinInputCells
            value={otp}
            onChange={setOtp}
            onComplete={handleVerifyOtp}
            disabled={loading}
            autoFocus
            showDigits
            idPrefix="forgot-pin-otp"
            ariaLabelPrefix="Email verification code digit"
          />
        </div>

        {errorMessage && (
          <p className="text-sm text-red-600 text-center" role="alert">
            {errorMessage}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || !isValidPin(otp)}
          className="w-full flex items-center justify-center px-4 xs:px-6 py-3 xs:py-3.5 bg-gradient-to-r from-green-400 to-teal-400 text-white font-medium rounded-xl shadow-sm hover:shadow-md hover:from-green-500 hover:to-teal-500 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-400 disabled:opacity-50 min-h-[48px]"
        >
          {loading ? (
            <span className="flex items-center">
              <Spinner />
              Verifying Code...
            </span>
          ) : (
            'Verify & Continue'
          )}
        </button>

        <div className="flex flex-col items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleResend}
            disabled={loading || resendCooldown > 0}
            className="text-sm font-medium text-green-600 hover:text-green-700 disabled:text-gray-400 transition-colors"
          >
            {resendCooldown > 0
              ? `Resend code in ${resendCooldown}s`
              : 'Resend Verification Code'}
          </button>

          {onChangeEmail && (
            <button
              type="button"
              onClick={onChangeEmail}
              disabled={loading}
              className="text-xs text-gray-500 hover:text-gray-700 transition-colors"
            >
              Use a different email
            </button>
          )}

          <button
            type="button"
            onClick={onBack}
            disabled={loading}
            className="text-sm text-gray-500 hover:text-gray-700 transition-colors"
          >
            ← Back to Login
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSendOtp} className="space-y-4">
      <div>
        <label htmlFor="forgot-pin-email" className="block text-sm font-medium text-gray-700 mb-2">
          Registered Email Address
        </label>
        <NativeInput
          id="forgot-pin-email"
          type="email"
          autoComplete="email"
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={loading}
          required
          placeholder="Enter your registered email"
          className="w-full px-4 py-3 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-green-400 focus:border-transparent text-base"
        />
        <p className="mt-1.5 text-xs text-gray-500">
          We&apos;ll send a 4-digit verification code to your email. Enter it here to set a new PIN.
        </p>
      </div>

      {errorMessage && (
        <p className="text-sm text-red-600 text-center" role="alert">
          {errorMessage}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || !email.trim()}
        className="w-full flex items-center justify-center px-4 xs:px-6 py-3 xs:py-3.5 bg-gradient-to-r from-green-400 to-teal-400 text-white font-medium rounded-xl shadow-sm hover:shadow-md hover:from-green-500 hover:to-teal-500 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-400 disabled:opacity-50 min-h-[48px]"
      >
        {loading ? (
          <span className="flex items-center">
            <Spinner />
            Sending Code...
          </span>
        ) : (
          'Send Verification Code'
        )}
      </button>

      <button
        type="button"
        onClick={onBack}
        disabled={loading}
        className="w-full text-sm text-gray-500 hover:text-gray-700 transition-colors"
      >
        ← Back to Login
      </button>
    </form>
  );
};

export default ForgotPinStep;
