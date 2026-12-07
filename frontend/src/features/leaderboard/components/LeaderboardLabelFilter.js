import React from 'react';
import { ChevronDown, Users } from 'lucide-react';
import { ACTIVITY_REPORT_NO_LABEL_VALUE } from '../../activity/domain/activityReportLabels.rules.js';

/**
 * Compact team-label picker for Home Top-N tiles.
 */
export default function LeaderboardLabelFilter({
  options = [],
  value = ACTIVITY_REPORT_NO_LABEL_VALUE,
  onChange,
  disabled = false,
  tone = 'violet',
}) {
  if (!Array.isArray(options) || options.length <= 1) return null;

  const isEmerald = tone === 'emerald';
  const shellClass = isEmerald
    ? 'border-emerald-100 bg-emerald-50/80'
    : 'border-violet-100 bg-violet-50/80';
  const selectClass = isEmerald
    ? 'text-emerald-900 focus:ring-emerald-500/20'
    : 'text-violet-900 focus:ring-violet-500/20';
  const iconClass = isEmerald ? 'text-emerald-600' : 'text-violet-600';

  const displayOptions = options.map((opt) => (
    opt.value === ACTIVITY_REPORT_NO_LABEL_VALUE
      ? { ...opt, label: 'All team' }
      : opt
  ));

  return (
    <div
      className={`mb-2 mt-1.5 flex items-center gap-2 rounded-xl border px-2.5 py-1.5 ${shellClass}`}
      data-html2canvas-ignore="true"
    >
      <Users className={`h-3.5 w-3.5 shrink-0 ${iconClass}`} aria-hidden />
      <span className="shrink-0 text-[11px] font-semibold text-gray-600">
        Select team
      </span>
      <label className="min-w-0 flex-1">
        <span className="sr-only">Select team</span>
        <span className="relative block">
          <select
            value={value || ACTIVITY_REPORT_NO_LABEL_VALUE}
            disabled={disabled}
            onChange={(e) => onChange?.(e.target.value)}
            aria-label="Select team"
            className={`h-7 w-full cursor-pointer appearance-none truncate rounded-md bg-white/80 py-0 pl-2 pr-6 text-xs font-semibold shadow-sm focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${selectClass}`}
          >
            {displayOptions.map((opt) => (
              <option key={opt.value || 'none'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400"
            aria-hidden
          />
        </span>
      </label>
    </div>
  );
}
