import React from 'react';
import { useActivityReportHideLongPress } from './ActivityReportHideUserMenu';

/** Returns '—' for null, undefined, empty string, or the literal string "N/A" */
const display = (val) => (!val || val === 'N/A') ? '—' : val;

/**
 * Sticky member-name cell with optional long-press to open Hide User menu.
 */
export default function ActivityReportMemberNameCell({
  record,
  canHide,
  onOpenHideMenu,
  onOpenProfile,
}) {
  const pressHandlers = useActivityReportHideLongPress({
    enabled: canHide,
    onOpen: (anchor) => {
      onOpenHideMenu({
        ...anchor,
        userId: record.userId,
        memberName: record.memberName,
      });
    },
  });

  return (
    <td
      className={`sticky left-0 z-10 bg-white px-4 py-3 text-sm font-medium text-gray-900 min-w-[130px] shadow-[2px_0_5px_-1px_rgba(0,0,0,0.08)] ${canHide ? 'select-none touch-manipulation' : ''}`}
      title={canHide ? 'Press and hold (or right-click) name to hide' : undefined}
      // iOS Safari: stop the text-selection / link callout from hijacking the long-press.
      style={canHide ? { WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' } : undefined}
      {...pressHandlers}
    >
      {record.userId != null ? (
        <button
          type="button"
          onClick={() => onOpenProfile?.(record.userId)}
          className="text-left hover:underline focus:outline-none focus-visible:underline"
          aria-label={`View ${record.memberName}'s profile`}
        >
          {display(record.memberName)}
        </button>
      ) : (
        display(record.memberName)
      )}
    </td>
  );
}
