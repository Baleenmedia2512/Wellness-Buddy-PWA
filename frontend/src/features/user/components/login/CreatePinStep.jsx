// Post-OTP step: ask new users (or existing users without a PIN) to create & confirm a 4-digit PIN.
import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import PinInputCells from './PinInputCells.jsx';
import { isValidPin, validatePinPair } from '../../domain/pin.rules.js';

const Spinner = () => (
  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const CreatePinStep = ({ onSavePin, loading, errorMessage }) => {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [localError, setLocalError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError('');
    const check = validatePinPair(pin, confirmPin);
    if (!check.ok) {
      setLocalError(check.message);
      return;
    }
    await onSavePin(pin, confirmPin);
  };

  const displayError = localError || errorMessage;
  const ready = isValidPin(pin) && isValidPin(confirmPin);

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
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
          Create 4-Digit PIN
        </label>
        <PinInputCells
          value={pin}
          onChange={(val) => {
            setPin(val);
            if (localError) setLocalError('');
          }}
          onComplete={() => {
            if (typeof document !== 'undefined') {
              document.getElementById('confirm-pin-0')?.focus();
            }
          }}
          disabled={loading}
          autoFocus
          showDigits={showPin}
          idPrefix="create-pin"
          ariaLabelPrefix="New PIN digit"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2.5 text-center">
          Confirm 4-Digit PIN
        </label>
        <PinInputCells
          value={confirmPin}
          onChange={(val) => {
            setConfirmPin(val);
            if (localError) setLocalError('');
          }}
          disabled={loading}
          showDigits={showPin}
          idPrefix="confirm-pin"
          ariaLabelPrefix="Confirm PIN digit"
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
            Saving PIN...
          </span>
        ) : (
          'Save PIN & Continue'
        )}
      </button>

      <p className="text-xs text-gray-500 text-center">
        You&apos;ll use this 4-digit PIN for quick sign-in next time.
      </p>
    </form>
  );
};

export default CreatePinStep;
