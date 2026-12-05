import React, { useEffect, useRef } from 'react';
import { EyeOff } from 'lucide-react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';

/** Hold still this long on the member name — short taps never open Hide. */
const LONG_PRESS_MS = 700;
const MOVE_CANCEL_PX = 12;

/**
 * Press-and-hold / right-click menu to hide an Activity Report member
 * (Posted or Not Posted). Normal click / tap does not open this menu.
 */
export default function ActivityReportHideUserMenu({
  open,
  anchor,
  memberName,
  onHide,
  onClose,
  busy = false,
}) {
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    const onPointer = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        onClose();
      }
    };

    document.addEventListener('keydown', onKey);
    // Delay so the opening gesture does not immediately close the menu.
    const closeTimer = setTimeout(() => {
      document.addEventListener('mousedown', onPointer);
      document.addEventListener('touchstart', onPointer);
    }, 0);

    return () => {
      clearTimeout(closeTimer);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
    };
  }, [open, onClose]);

  if (!open) return null;

  const top = Math.min(
    typeof window !== 'undefined' ? window.innerHeight - 72 : 120,
    Math.max(8, (anchor?.y || 120) - 8),
  );
  const left = Math.min(
    typeof window !== 'undefined' ? window.innerWidth - 176 : 16,
    Math.max(8, (anchor?.x || 16)),
  );

  return (
    <div
      ref={menuRef}
      className="fixed z-[90] w-44 rounded-lg border border-gray-200 bg-white shadow-lg overflow-hidden"
      style={{ top, left }}
      role="menu"
      aria-label="Member actions"
    >
      <TouchFeedbackButton
        onClick={onHide}
        disabled={busy}
        ariaLabel={`Hide user ${memberName || ''}`.trim()}
        className="w-full flex items-center gap-2 px-3 py-2.5 text-left text-sm text-gray-800 hover:bg-red-50 disabled:opacity-50"
      >
        <EyeOff className="w-4 h-4 text-red-600" />
        <span className="font-medium">{busy ? 'Hiding…' : 'Hide User'}</span>
      </TouchFeedbackButton>
    </div>
  );
}

/** Browsers fire emulated mouse events right after a touch — ignore them. */
const TOUCH_MOUSE_GUARD_MS = 1000;

/**
 * Opens the Hide menu on the member name, on every device:
 * - Touch (iOS Safari, Android, PWA): press and hold.
 * - Mouse (desktop / laptop): press and hold the left button, or right-click.
 * - Keyboard: the context-menu key / Shift+F10.
 * A normal short click / tap never opens Hide (it still opens the profile).
 */
export function useActivityReportHideLongPress({ enabled, onOpen }) {
  const timerRef = useRef(null);
  const startRef = useRef({ x: 0, y: 0 });
  const lastTouchAtRef = useRef(0);
  const suppressClickRef = useRef(false);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => () => clearTimer(), []);

  if (!enabled) {
    return {};
  }

  const startPress = (x, y) => {
    startRef.current = { x, y };
    suppressClickRef.current = false;
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      // The release after a long-press must not open the profile.
      suppressClickRef.current = true;
      if (
        typeof navigator !== 'undefined'
        && 'vibrate' in navigator
        && navigator.userActivation?.isActive !== false
      ) {
        try { navigator.vibrate(12); } catch { /* ignore */ }
      }
      onOpenRef.current({ x, y });
    }, LONG_PRESS_MS);
  };

  const cancelIfMoved = (x, y) => {
    if (!timerRef.current) return;
    const dx = Math.abs(x - startRef.current.x);
    const dy = Math.abs(y - startRef.current.y);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      clearTimer();
    }
  };

  const recentlyTouched = () => Date.now() - lastTouchAtRef.current < TOUCH_MOUSE_GUARD_MS;

  return {
    onContextMenu: (event) => {
      // Right-click (desktop), long-press (Android) and the keyboard menu key.
      // Always block the OS menu; open ours instead.
      event.preventDefault();
      event.stopPropagation();
      clearTimer();
      suppressClickRef.current = true;
      let x = event.clientX;
      let y = event.clientY;
      if (!x && !y && event.currentTarget?.getBoundingClientRect) {
        const rect = event.currentTarget.getBoundingClientRect();
        x = rect.left + 16;
        y = rect.top + rect.height / 2;
      }
      onOpenRef.current({ x, y });
    },
    onClickCapture: (event) => {
      // Swallow the click that follows a long-press release.
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onClick: (event) => {
      // Short tap / click must never open Hide.
      event.stopPropagation();
    },
    onTouchStart: (event) => {
      lastTouchAtRef.current = Date.now();
      const touch = event.touches?.[0];
      if (!touch) return;
      startPress(touch.clientX, touch.clientY);
    },
    onTouchMove: (event) => {
      lastTouchAtRef.current = Date.now();
      const touch = event.touches?.[0];
      if (!touch) return;
      cancelIfMoved(touch.clientX, touch.clientY);
    },
    onTouchEnd: () => {
      lastTouchAtRef.current = Date.now();
      clearTimer();
    },
    onTouchCancel: () => {
      lastTouchAtRef.current = Date.now();
      clearTimer();
    },
    onMouseDown: (event) => {
      if (recentlyTouched()) return;
      // Left button only; ctrl+click on macOS is a right-click (contextmenu).
      if (event.button !== 0 || event.ctrlKey) return;
      startPress(event.clientX, event.clientY);
    },
    onMouseMove: (event) => {
      if (recentlyTouched()) return;
      cancelIfMoved(event.clientX, event.clientY);
    },
    onMouseUp: () => {
      if (recentlyTouched()) return;
      clearTimer();
    },
    onMouseLeave: () => {
      if (recentlyTouched()) return;
      clearTimer();
    },
  };
}
