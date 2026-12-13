import React, { useState, useRef, useEffect } from 'react';

const SCROLL_CANCEL_THRESHOLD_PX = 12;

/**
 * TouchFeedbackButton - Material Design touch feedback for mobile and web
 *
 * Uses `touch-action: manipulation` (or caller-provided `style.touchAction`)
 * so mobile browsers dispatch taps without 300ms delay or zoom interference,
 * and relies on global keyframes in `index.css` instead of per-instance `<style>` tags.
 */
const TouchFeedbackButton = ({
  children,
  onClick,
  className = '',
  ariaLabel,
  style: styleProp,
  onTouchStart: onTouchStartProp,
  onTouchMove: onTouchMoveProp,
  onTouchEnd: onTouchEndProp,
  onTouchCancel: onTouchCancelProp,
  ...rest
}) => {
  const [ripples, setRipples] = useState([]);
  const [isPressed, setIsPressed] = useState(false);
  const buttonRef = useRef(null);
  const touchStartRef = useRef(null);

  useEffect(() => {
    if (ripples.length === 0) return undefined;
    const timer = setTimeout(() => {
      setRipples([]);
    }, 600);
    return () => clearTimeout(timer);
  }, [ripples]);

  const createRipple = (point) => {
    if (!buttonRef.current || !point) return;

    const rect = buttonRef.current.getBoundingClientRect();
    const x = point.clientX - rect.left;
    const y = point.clientY - rect.top;
    const size = Math.max(rect.width, rect.height) * 2;

    setRipples([{
      x,
      y,
      size,
      id: Date.now(),
    }]);
  };

  const handleTouchStart = (e) => {
    onTouchStartProp?.(e);
    setIsPressed(true);

    const touch = e.touches?.[0];
    if (touch) {
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      createRipple(touch);
    }

    if (
      typeof navigator !== 'undefined'
      && 'vibrate' in navigator
      && navigator.userActivation?.isActive !== false
    ) {
      try {
        navigator.vibrate(10);
      } catch {
        // Ignore vibration errors silently
      }
    }
  };

  const handleTouchMove = (e) => {
    onTouchMoveProp?.(e);
    const start = touchStartRef.current;
    const touch = e.touches?.[0];
    if (!start || !touch) return;
    if (
      Math.abs(touch.clientX - start.x) > SCROLL_CANCEL_THRESHOLD_PX
      || Math.abs(touch.clientY - start.y) > SCROLL_CANCEL_THRESHOLD_PX
    ) {
      touchStartRef.current = null;
      setIsPressed(false);
    }
  };

  const handleTouchEnd = (e) => {
    onTouchEndProp?.(e);
    touchStartRef.current = null;
    setIsPressed(false);
  };

  const handleTouchCancel = (e) => {
    onTouchCancelProp?.(e);
    touchStartRef.current = null;
    setIsPressed(false);
  };

  const handleMouseDown = (e) => {
    setIsPressed(true);
    createRipple(e);
  };

  const handleMouseUp = () => {
    setIsPressed(false);
  };

  const handleMouseLeave = () => {
    setIsPressed(false);
  };

  const handleClick = (e) => {
    if (onClick) {
      onClick(e);
    }
  };

  return (
    <button
      ref={buttonRef}
      onClick={handleClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
      className={`relative overflow-hidden transition-all duration-150 ${className} ${
        isPressed ? 'scale-[0.96] brightness-95' : 'scale-100 brightness-100'
      }`}
      style={{
        transition: 'all 150ms cubic-bezier(0.4, 0, 0.2, 1)',
        WebkitTapHighlightColor: 'transparent',
        touchAction: 'manipulation',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        cursor: 'pointer',
        ...styleProp,
      }}
      aria-label={ariaLabel}
      {...rest}
    >
      {children}

      {ripples.map((ripple) => (
        <span
          key={ripple.id}
          style={{
            position: 'absolute',
            left: ripple.x,
            top: ripple.y,
            width: ripple.size,
            height: ripple.size,
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            backgroundColor: 'rgba(0, 0, 0, 0.15)',
            pointerEvents: 'none',
            animation: 'ripple-animation 600ms cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        />
      ))}

      {isPressed && (
        <span
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.05)',
            pointerEvents: 'none',
            animation: 'fade-in 150ms ease-out',
          }}
        />
      )}
    </button>
  );
};

export default TouchFeedbackButton;
