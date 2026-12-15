// Existing user 4-digit PIN login step.
import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import PinInputCells from './PinInputCells.jsx';
import { isValidPin, maskPhoneDisplay } from '../../domain/pin.rules.js';

const Spinner = () => (
  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const LoginPinEntry = ({
  phoneRecipient,
  onSubmitPin,
  onForgotPin,
  onBack,
  loading,
  errorMessage,
  successMessage,
}) => {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (!isValidPin(pin) || loading) return;
    const ok = await onSubmitPin(pin);
    if (!ok) setPin('');
  };

  const handleComplete = async (completedPin) => {
    if (loading || !isValidPin(completedPin)) return;
    const ok = await onSubmitPin(completedPin);
    if (!ok) setPin('');
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {phoneRecipient && (
        <div className="text-center">
          <span className="inline-block px-3 py-1 rounded-full bg-green-50 text-green-700 text-xs font-medium">
            {maskPhoneDisplay(phoneRecipient)}
          </span>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-3">
          <span className="text-sm font-medium text-gray-700">4-Digit PIN</span>
          <button
            type="button"
            onClick={() => setShowPin((prev) => !prev)}
            className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1"
            disabled={loading}
          >
            {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPin ? 'Hide' : 'Show'}
          </button>
        </div>

        <PinInputCells
          value={pin}
          onChange={setPin}
          onComplete={handleComplete}
          disabled={loading}
          autoFocus
          showDigits={showPin}
          idPrefix="login-pin"
          ariaLabelPrefix="Login PIN digit"
        />
      </div>

      {errorMessage && (
        <p className="text-sm text-red-600 text-center" role="alert">
          {errorMessage}
        </p>
      )}
      {successMessage && (
        <p className="text-sm text-green-600 text-center">
          {successMessage}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || !isValidPin(pin)}
        className="w-full flex items-center justify-center px-4 xs:px-6 py-3 xs:py-3.5 bg-gradient-to-r from-green-400 to-teal-400 text-white font-medium rounded-xl shadow-sm hover:shadow-md hover:from-green-500 hover:to-teal-500 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-400 disabled:opacity-50 min-h-[48px]"
      >
        {loading ? (
          <span className="flex items-center">
            <Spinner />
            Verifying PIN...
          </span>
        ) : (
          'Sign In'
        )}
      </button>

      <div className="flex flex-col items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onForgotPin}
          disabled={loading}
          className="text-sm font-medium text-green-600 hover:text-green-700 transition-colors duration-200"
        >
          Forgot PIN / Reset PIN?
        </button>
        <button
          type="button"
          onClick={onBack}
          disabled={loading}
          className="text-sm text-gray-500 hover:text-gray-700 transition-colors duration-200"
        >
          ← Change mobile number
        </button>
      </div>
    </form>
  );
};

export default LoginPinEntry;
