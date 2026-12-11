// 4-digit masked PIN input cells — consistent numeric keypad across Android, iOS, and Web.
import React, { useEffect, useRef } from 'react';
import NativeInput from '../../../../shared/components/NativeInput.jsx';
import { scheduleFocusInputForKeyboard } from '../../../../shared/utils/focusInputForKeyboard.js';
import { PIN_LENGTH } from '../../domain/pin.rules.js';

const PinInputCells = ({
  value = '',
  onChange,
  onComplete,
  disabled = false,
  autoFocus = false,
  showDigits = false,
  idPrefix = 'pin',
  ariaLabelPrefix = 'PIN digit',
}) => {
  const refs = useRef([]);
  const digits = Array.from({ length: PIN_LENGTH }, (_, i) => value[i] || '');

  useEffect(() => {
    if (!autoFocus) return undefined;
    return scheduleFocusInputForKeyboard(() => refs.current[0]);
  }, [autoFocus]);

  const emit = (nextDigits, focusIndex) => {
    const joined = nextDigits.join('');
    onChange?.(joined);
    if (typeof focusIndex === 'number' && refs.current[focusIndex]) {
      refs.current[focusIndex].focus();
    }
    if (joined.length === PIN_LENGTH && /^\d{4}$/.test(joined)) {
      onComplete?.(joined);
    }
  };

  const handleCellChange = (index, raw) => {
    const cleaned = String(raw || '').replace(/\D/g, '');
    if (cleaned.length > 1) {
      const next = Array.from({ length: PIN_LENGTH }, (_, i) => cleaned[i] || '');
      const nextFocus = Math.min(cleaned.length, PIN_LENGTH - 1);
      emit(next, nextFocus);
      return;
    }
    const digit = cleaned.slice(-1);
    const next = digits.map((d, i) => (i === index ? digit : d));
    const nextFocus = digit && index < PIN_LENGTH - 1 ? index + 1 : undefined;
    emit(next, nextFocus);
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = digits.map((d, i) => (i === index ? '' : d));
        emit(next);
      } else if (index > 0) {
        const next = digits.map((d, i) => (i === index - 1 ? '' : d));
        emit(next, index - 1);
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < PIN_LENGTH - 1) {
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pasted = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    const cleaned = pasted.replace(/\D/g, '').slice(0, PIN_LENGTH);
    if (!cleaned) return;
    const next = Array.from({ length: PIN_LENGTH }, (_, i) => cleaned[i] || '');
    emit(next, Math.min(cleaned.length, PIN_LENGTH - 1));
  };

  return (
    <div className="flex justify-center gap-3">
      {digits.map((digit, index) => (
        <NativeInput
          key={index}
          id={`${idPrefix}-${index}`}
          ref={(el) => { refs.current[index] = el; }}
          type={showDigits ? 'tel' : 'password'}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          data-no-select-all="true"
          maxLength={PIN_LENGTH}
          aria-label={`${ariaLabelPrefix} ${index + 1}`}
          value={digit}
          disabled={disabled}
          onChange={(e) => handleCellChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          className="w-12 h-13 xs:w-14 xs:h-14 text-center text-2xl font-bold border-2 rounded-xl focus:outline-none transition-all duration-200 hover:border-green-300 focus:border-green-500"
          style={
            digit
              ? { borderColor: '#4ade80', backgroundColor: '#f0fdf4' }
              : { borderColor: '#e5e7eb', backgroundColor: '#ffffff' }
          }
        />
      ))}
    </div>
  );
};

export default PinInputCells;
