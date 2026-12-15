// Reset PIN step — reached after the user verifies their email link (Android, iOS, and Web).
import React, { useState } from 'react';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import PinInputCells from './PinInputCells.jsx';
import { isValidPin, validatePinPair } from '../../domain/pin.rules.js';

const Spinner = () => (
  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const ResetPinStep = ({
  verifyingToken,
  tokenValid,
  maskedEmail,
  onResetPin,
  onRequestNewLink,
  onBackToLogin,
  loading,
  errorMessage,
}) => {
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [localError, setLocalError] = useState('');

  if (verifyingToken) {
    return (
      <div className="py-8 text-center space-y-3">
        <div className="w-8 h-8 mx-auto border-2 border-green-500 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-gray-600">Verifying your email link...</p>
      </div>
    );
  }

  if (!tokenValid) {
    return (
      <div className="space-y-4 text-center">
        <p className="text-sm text-red-600" role="alert">
          {errorMessage || 'This PIN reset link is invalid or has expired.'}
        </p>
        <button
          type="button"
          onClick={onRequestNewLink}
          className="w-full px-4 py-3 bg-gradient-to-r from-green-400 to-teal-400 text-white font-medium rounded-xl shadow-sm hover:from-green-500 hover:to-teal-500 transition-all min-h-[48px]"
        >
          Request New Verification Link
        </button>
        <button
          type="button"
          onClick={onBackToLogin}
          className="w-full text-sm text-gray-500 hover:text-gray-700"
        >
          ← Back to Login
        </button>
      </div>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError('');
    const check = validatePinPair(newPin, confirmPin);
    if (!check.ok) {
      setLocalError(check.message);
      return;
    }
    await onResetPin(newPin, confirmPin);
  };

  const displayError = localError || errorMessage;
  const ready = isValidPin(newPin) && isValidPin(confirmPin);

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-green-50 text-green-700 text-xs font-medium mx-auto w-fit">
        <ShieldCheck className="w-4 h-4" />
        <span>Email verified{maskedEmail ? ` (${maskedEmail})` : ''}</span>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowPin((prev) => !prev)}
          disabled={loading}
          className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1"
        >
          {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {showPin ? 'Hide PIN' : 'Show PIN'}
        </button>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2.5 text-center">
          New 4-Digit PIN
        </label>
        <PinInputCells
          value={newPin}
          onChange={(val) => {
            setNewPin(val);
            if (localError) setLocalError('');
          }}
          onComplete={() => {
            if (typeof document !== 'undefined') {
              document.getElementById('reset-confirm-pin-0')?.focus();
            }
          }}
          disabled={loading}
          autoFocus
          showDigits={showPin}
          idPrefix="reset-new-pin"
          ariaLabelPrefix="New PIN digit"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2.5 text-center">
          Confirm New 4-Digit PIN
        </label>
        <PinInputCells
          value={confirmPin}
          onChange={(val) => {
            setConfirmPin(val);
            if (localError) setLocalError('');
          }}
          disabled={loading}
          showDigits={showPin}
          idPrefix="reset-confirm-pin"
          ariaLabelPrefix="Confirm new PIN digit"
        />
      </div>

      {displayError && (
        <p className="text-sm text-red-600 text-center" role="alert">
          {displayError}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || !ready}
        className="w-full flex items-center justify-center px-4 xs:px-6 py-3 xs:py-3.5 bg-gradient-to-r from-green-400 to-teal-400 text-white font-medium rounded-xl shadow-sm hover:shadow-md hover:from-green-500 hover:to-teal-500 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-400 disabled:opacity-50 min-h-[48px]"
      >
        {loading ? (
          <span className="flex items-center">
            <Spinner />
            Updating PIN...
          </span>
        ) : (
          'Reset PIN'
        )}
      </button>

      <button
        type="button"
        onClick={onBackToLogin}
        disabled={loading}
        className="w-full text-sm text-gray-500 hover:text-gray-700"
      >
        ← Back to Login
      </button>
    </form>
  );
};

export default ResetPinStep;
