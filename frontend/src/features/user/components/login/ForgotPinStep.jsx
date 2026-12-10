// Forgot PIN / Reset PIN step — collects the user's registered email and sends a verification link.
import React, { useState } from 'react';
import { MailCheck } from 'lucide-react';
import NativeInput from '../../../../shared/components/NativeInput.jsx';

const Spinner = () => (
  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const ForgotPinStep = ({
  onRequestReset,
  onBack,
  loading,
  errorMessage,
  sentInfo,
}) => {
  const [email, setEmail] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || loading) return;
    await onRequestReset(trimmed);
  };

  if (sentInfo?.sent) {
    return (
      <div className="space-y-5 text-center">
        <div className="w-14 h-14 mx-auto rounded-full bg-green-50 flex items-center justify-center text-green-600">
          <MailCheck className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <p className="text-sm text-gray-700 font-medium">
            Verification link sent to{' '}
            <span className="text-green-700 font-semibold">
              {sentInfo.maskedEmail || email}
            </span>
          </p>
          <p className="text-xs text-gray-500 leading-relaxed">
            Open your inbox and tap the verification link. After your email is verified,
            you will be redirected automatically to the Reset PIN screen.
          </p>
        </div>

        {errorMessage && (
          <p className="text-sm text-red-600 text-center" role="alert">
            {errorMessage}
          </p>
        )}

        <button
          type="button"
          onClick={() => onRequestReset(email.trim())}
          disabled={loading || !email.trim()}
          className="w-full py-2.5 px-4 rounded-xl border border-green-300 text-green-700 text-sm font-medium hover:bg-green-50 transition-colors disabled:opacity-50"
        >
          {loading ? 'Resending...' : 'Resend Verification Link'}
        </button>

        <button
          type="button"
          onClick={onBack}
          disabled={loading}
          className="w-full text-sm text-gray-500 hover:text-gray-700 transition-colors"
        >
          ← Back to Login
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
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
          We&apos;ll send an email verification link to confirm your identity before resetting your PIN.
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
            Sending Verification Link...
          </span>
        ) : (
          'Send Verification Link'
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
