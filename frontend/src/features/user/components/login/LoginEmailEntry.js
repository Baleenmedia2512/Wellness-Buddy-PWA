// Login entry step — phone number only input.
// Phone OTP flow:
//   - Auto-focus opens the OS numeric keypad by default (same pad as Enter OTP).
//   - Country code picker defaults to India (+91).
//   - After OTP is sent, WebOTP (useWebOtp hook) auto-reads the code from SMS
//     on Android Chrome / Capacitor WebView — no user interaction needed.
//   - When ff.contact-picker is ON and the Contact Picker API is available
//     (Android Chrome 80+), a "Use saved number" button pre-fills the field.
import React, { useEffect, useRef } from 'react';
import { Smartphone } from 'lucide-react';
import { COUNTRY_CODES, DEFAULT_COUNTRY } from '../../domain/contactIdentifier';
import { useContactPicker } from '../../hooks/useContactPicker';
import { isFlagEnabled } from '../../../../config/featureFlags';
import CountryFlagIcon from '../../../../shared/components/icons/CountryFlagIcon';
import { isIOS } from '../../../../shared/utils/platform';
import NativeInput from '../../../../shared/components/NativeInput.jsx';
import {
  focusInputForKeyboard,
  scheduleFocusInputForKeyboard,
} from '../../../../shared/utils/focusInputForKeyboard.js';

const Spinner = () => (
  <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const LoginEmailEntry = ({
  email, setEmail, onSubmit, loading,
  countryDial, setCountryDial, errorMessage, successMessage,
  termsAccepted, setTermsAccepted, onOpenTerms, onOpenPrivacy,
  onForgotPin,
}) => {
  const inputRef = useRef(null);
  const { supported: contactPickerSupported, picking, pick } = useContactPicker();
  // Resolve the flag once on mount — toggling at runtime requires a re-mount.
  const contactPickerEnabled = isFlagEnabled('ff.contact-picker');
  const ios = isIOS();
  const selectedCountry = COUNTRY_CODES.find((c) => c.dial === countryDial) || DEFAULT_COUNTRY;

  // Focus phone field on mount so the OS number pad opens immediately
  // (same behaviour as Enter OTP).
  useEffect(() => scheduleFocusInputForKeyboard(() => inputRef.current), []);

  // Keep the phone field focused so the number pad does not dismiss when the
  // user taps the terms checkbox / label (mousedown preventDefault stops focus steal).
  const keepPhoneKeyboard = (event) => {
    event.preventDefault();
  };

  const restorePhoneKeyboard = () => {
    requestAnimationFrame(() => focusInputForKeyboard(inputRef.current));
  };

  const handleTermsChange = (checked) => {
    setTermsAccepted?.(checked);
    restorePhoneKeyboard();
  };

  const handleCountryChange = (nextDial) => {
    setCountryDial?.(nextDial);
    // Country <select> steals focus and closes the pad — put it back.
    restorePhoneKeyboard();
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!termsAccepted) return;
    onSubmit();
  };

  const openDoc = (event, open) => {
    event.preventDefault();
    event.stopPropagation();
    open?.();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="recipient" className="block text-sm font-medium text-gray-700">
            Mobile Number
          </label>
          {/* Contact Picker shortcut — only on Android Chrome when flag is ON */}
          {contactPickerEnabled && contactPickerSupported && (
            <button
              type="button"
              onClick={() => pick(setEmail)}
              disabled={loading || picking}
              aria-label="Fill from contacts"
              className="text-xs text-green-600 hover:text-green-700 font-medium flex items-center gap-1 disabled:opacity-50"
            >
              {picking ? (
                <span className="inline-block w-3 h-3 border-2 border-green-500 border-t-transparent rounded-full animate-spin" aria-hidden="true" />
              ) : ios ? (
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <span aria-hidden="true">📱</span>
              )}
              Use saved number
            </button>
          )}
        </div>
        <div className="flex w-full rounded-lg border border-gray-200 focus-within:ring-2 focus-within:ring-green-400 focus-within:border-transparent transition-all duration-300 overflow-hidden">
          <div className="flex items-center bg-gray-50 border-r border-gray-200 flex-shrink-0">
            {ios && (
              <CountryFlagIcon code={selectedCountry.code} className="w-5 h-4 ml-2" />
            )}
            <select
              aria-label="Country code"
              value={countryDial}
              onChange={(e) => handleCountryChange(e.target.value)}
              onBlur={restorePhoneKeyboard}
              className="bg-transparent px-2 py-3 text-sm text-gray-700 focus:outline-none cursor-pointer"
              style={{ minWidth: ios ? '72px' : '90px' }}
            >
              {COUNTRY_CODES.map((c) => (
                <option key={`${c.code}-${c.dial}`} value={c.dial}>
                  {ios ? c.dial : `${c.flag} ${c.dial}`}
                </option>
              ))}
            </select>
          </div>
          <NativeInput
            ref={inputRef}
            id="recipient"
            type="tel"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            autoFocus
            // Progressive phone typing on web — do not select-all on focus/click.
            data-no-select-all="true"
            // Avoid browser "tel" autofill selecting/replacing digits mid-type.
            name="wv-login-phone"
            enterKeyHint="done"
            value={email}
            onFocus={(e) => {
              // Mobile web often selects the whole tel value on focus; keep caret at end.
              const el = e.currentTarget;
              const len = String(el.value || '').length;
              requestAnimationFrame(() => {
                try {
                  if (typeof el.setSelectionRange === 'function') {
                    el.setSelectionRange(len, len);
                  }
                } catch {
                  /* some WebViews reject selection APIs */
                }
              });
            }}
            onChange={(e) => {
              // Strip any non-numeric characters (except leading +) so only
              // digits reach the normalizer. This matches the E.164 expectation
              // in contactIdentifier.normalizePhone.
              const el = e.target;
              const caret = el.selectionStart;
              const raw = el.value;
              const cleaned = raw.replace(/[^\d+]/g, '');
              setEmail(cleaned);
              if (cleaned !== raw) {
                const pos = Math.min(
                  typeof caret === 'number' ? caret : cleaned.length,
                  cleaned.length,
                );
                requestAnimationFrame(() => {
                  try {
                    el.setSelectionRange(pos, pos);
                  } catch {
                    /* ignore */
                  }
                });
              }
            }}
            onPaste={(e) => {
              e.preventDefault();
              const pasted = (e.clipboardData || window.clipboardData).getData('text');
              setEmail(pasted.replace(/[^\d+]/g, ''));
            }}
            required
            disabled={loading}
            placeholder="Enter mobile number"
            className="flex-1 px-4 py-3 focus:outline-none text-base min-w-0"
          />
        </div>
        <p className="mt-1.5 text-xs text-gray-500">
          Existing users sign in with their 4-digit PIN. New users verify via SMS OTP.
        </p>
      </div>
      <div className="flex items-start gap-2.5">
        {/*
          Use a button checkbox (not <input type="checkbox">) so iOS/Android
          never move focus away from the phone field — number pad stays open.
        */}
        <button
          type="button"
          id="signup-terms"
          role="checkbox"
          aria-checked={termsAccepted === true}
          aria-label="Accept Terms of Service and Privacy Policy"
          disabled={loading}
          onMouseDown={keepPhoneKeyboard}
          onPointerDown={keepPhoneKeyboard}
          onTouchStart={keepPhoneKeyboard}
          onClick={() => handleTermsChange(!(termsAccepted === true))}
          className={`compact-touch mt-0.5 h-[18px] w-[18px] min-h-0 min-w-0 shrink-0 rounded border flex items-center justify-center ${
            termsAccepted === true
              ? 'border-[#2563eb] bg-[#2563eb] text-white'
              : 'border-gray-300 bg-white'
          }`}
        >
          {termsAccepted === true && (
            <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.5 8.5 6.5 11.5 12.5 4.5" />
            </svg>
          )}
        </button>
        <div className="text-sm leading-snug text-gray-600">
          By Signing up, I accept the{' '}
          <button
            type="button"
            className="inline compact-touch p-0 align-baseline font-medium text-[#2563eb] underline underline-offset-2"
            onMouseDown={keepPhoneKeyboard}
            onPointerDown={keepPhoneKeyboard}
            onTouchStart={keepPhoneKeyboard}
            onClick={(e) => openDoc(e, onOpenTerms)}
          >
            Terms of Service
          </button>
          {' '}and acknowledge the{' '}
          <button
            type="button"
            className="inline compact-touch p-0 align-baseline font-medium text-[#2563eb] underline underline-offset-2"
            onMouseDown={keepPhoneKeyboard}
            onPointerDown={keepPhoneKeyboard}
            onTouchStart={keepPhoneKeyboard}
            onClick={(e) => openDoc(e, onOpenPrivacy)}
          >
            Privacy Policy
          </button>
        </div>
      </div>
      {successMessage && (
        <p className="text-sm text-green-600 text-center">{successMessage}</p>
      )}
      {errorMessage && (
        <p className="text-sm text-red-600 text-center">{errorMessage}</p>
      )}
      <button
        type="submit"
        disabled={loading || !email || termsAccepted !== true}
        className="w-full flex items-center justify-center px-4 xs:px-6 py-3 xs:py-3.5 bg-gradient-to-r from-green-400 to-teal-400 text-white font-medium rounded-xl shadow-sm hover:shadow-md hover:from-green-500 hover:to-teal-500 transition-all duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-400 disabled:opacity-50 min-h-[48px]"
      >
        {loading ? <span className="flex items-center"><Spinner />Please wait...</span> : 'Continue'}
      </button>
      {onForgotPin && (
        <div className="text-center pt-1">
          <button
            type="button"
            onClick={onForgotPin}
            disabled={loading}
            className="text-sm font-medium text-green-600 hover:text-green-700 transition-colors duration-200"
          >
            Forgot PIN / Reset PIN?
          </button>
        </div>
      )}
    </form>
  );
};

export default LoginEmailEntry;
