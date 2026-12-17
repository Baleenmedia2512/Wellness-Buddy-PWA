import React, { forwardRef } from 'react';
import { ClipboardList } from 'lucide-react';
import {
  ACTIVITY_REPORT_SHARE_CARD_WIDTH,
  getActivityReportShareCardHeight,
} from '../utils/activityReportShareImage.js';

function getLogoSrc() {
  try {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return new URL('/logo.png', window.location.origin).href;
    }
  } catch {
    /* fallback */
  }
  return '/logo.png';
}

function rankBadgeStyle(rank) {
  if (rank === 1) return { background: 'linear-gradient(135deg, #facc15, #ca8a04)', color: '#ffffff' };
  if (rank === 2) return { background: 'linear-gradient(135deg, #d1d5db, #6b7280)', color: '#111827' };
  if (rank === 3) return { background: 'linear-gradient(135deg, #fb923c, #c2410c)', color: '#ffffff' };
  return { background: 'linear-gradient(135deg, #22c55e, #15803d)', color: '#ffffff' };
}

/**
 * Off-screen poster captured for Activity Report Category share
 * (same graphical share pattern as Top 10 Wellness Score).
 */
const ActivityReportShareCard = forwardRef(function ActivityReportShareCard({ model }, ref) {
  if (!model) return null;

  const height = getActivityReportShareCardHeight(model.rows.length, model.remainingCount);
  const metaParts = [];
  if (model.dateLabel) metaParts.push(`Period: ${model.dateLabel}`);
  if (model.scopeLabel) metaParts.push(`Team: ${model.scopeLabel}`);
  if (model.attendanceLabel) metaParts.push(model.attendanceLabel);
  metaParts.push(`${model.totalRecords} record${model.totalRecords === 1 ? '' : 's'}`);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: '-9999px',
        top: 0,
        width: ACTIVITY_REPORT_SHARE_CARD_WIDTH,
        height,
        boxSizing: 'border-box',
        overflow: 'hidden',
        backgroundColor: '#ffffff',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          width: ACTIVITY_REPORT_SHARE_CARD_WIDTH,
          height,
          padding: '16px 28px 28px 28px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#ffffff',
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            paddingBottom: '10px',
            borderBottom: '2px solid #dcfce7',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
            <span
              style={{
                display: 'flex',
                width: '60px',
                height: '60px',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: '16px',
                backgroundColor: '#dcfce7',
                flexShrink: 0,
              }}
            >
              <ClipboardList style={{ width: '34px', height: '34px', color: '#15803d' }} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3
                style={{
                  fontSize: '26px',
                  fontWeight: 800,
                  color: '#14532d',
                  letterSpacing: '-0.02em',
                  margin: 0,
                  lineHeight: 1.2,
                }}
              >
                Activity Report — {model.activityLabel}
              </h3>
              <p
                style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  color: '#166534',
                  margin: '4px 0 0 0',
                  lineHeight: 1.3,
                }}
              >
                {metaParts.join(' · ')}
              </p>
            </div>
          </div>
          <img
            src={getLogoSrc()}
            alt="Wellness Valley"
            style={{ width: '88px', height: '88px', objectFit: 'contain', flexShrink: 0 }}
            crossOrigin="anonymous"
          />
        </header>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '44px minmax(0, 1.4fr) minmax(0, 1.3fr) 118px 88px',
            gap: '8px',
            alignItems: 'center',
            padding: '10px 4px 6px 4px',
            borderBottom: '1px solid #ecfdf5',
            flexShrink: 0,
          }}
        >
          {['#', 'Name', model.invitedByLabel, 'Date', 'Entry Time'].map((label) => (
            <div
              key={label}
              style={{
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: '#6b7280',
              }}
            >
              {label}
            </div>
          ))}
        </div>

        <ul
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            margin: 0,
            padding: '4px 0 0 0',
            listStyle: 'none',
          }}
        >
          {model.rows.map((row) => (
            <li
              key={`${row.rank}-${row.name}-${row.date}-${row.time}`}
              style={{
                display: 'grid',
                gridTemplateColumns: '44px minmax(0, 1.4fr) minmax(0, 1.3fr) 118px 88px',
                gap: '8px',
                alignItems: 'center',
                minHeight: '76px',
                padding: '8px 4px',
                borderBottom: '1px solid #f0fdf4',
                boxSizing: 'border-box',
              }}
            >
              <span
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '999px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '14px',
                  fontWeight: 800,
                  ...rankBadgeStyle(row.rank),
                }}
              >
                {row.rank}
              </span>
              <div
                style={{
                  fontSize: '18px',
                  fontWeight: 700,
                  color: '#111827',
                  lineHeight: 1.25,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {row.name}
              </div>
              <div
                style={{
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#4b5563',
                  lineHeight: 1.3,
                  overflow: 'hidden',
                  wordBreak: 'break-word',
                }}
              >
                {row.invitedByLine}
              </div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827', whiteSpace: 'nowrap' }}>
                {row.date}
              </div>
              <div
                style={{
                  fontSize: '14px',
                  fontWeight: 800,
                  color: '#166534',
                  backgroundColor: '#ecfdf5',
                  borderRadius: '10px',
                  padding: '6px 8px',
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                }}
              >
                {row.time}
              </div>
            </li>
          ))}
        </ul>

        {model.remainingCount > 0 ? (
          <p
            style={{
              margin: '10px 0 0 0',
              fontSize: '14px',
              fontWeight: 600,
              color: '#6b7280',
              textAlign: 'center',
            }}
          >
            … and {model.remainingCount} more record{model.remainingCount === 1 ? '' : 's'}
          </p>
        ) : null}
      </div>
    </div>
  );
});

export default ActivityReportShareCard;
