import React, { forwardRef } from 'react';
import { ClipboardList } from 'lucide-react';
import { ACTIVITY_REPORT_SHARE_CARD_WIDTH } from '../utils/activityReportShareImage.js';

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
  if (rank === 1) return { backgroundColor: '#eab308', color: '#ffffff' };
  if (rank === 2) return { backgroundColor: '#9ca3af', color: '#111827' };
  if (rank === 3) return { backgroundColor: '#f97316', color: '#ffffff' };
  return { backgroundColor: '#16a34a', color: '#ffffff' };
}

const CELL = {
  padding: '12px 8px',
  verticalAlign: 'middle',
  overflow: 'visible',
  borderBottom: '1px solid #f0fdf4',
};

/**
 * Off-screen poster captured for Activity Report Category share.
 * Uses a table + overflow:visible so html2canvas does not clip or overlap names.
 */
const ActivityReportShareCard = forwardRef(function ActivityReportShareCard({ model }, ref) {
  if (!model) return null;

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
        boxSizing: 'border-box',
        overflow: 'visible',
        backgroundColor: '#ffffff',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          width: ACTIVITY_REPORT_SHARE_CARD_WIDTH,
          padding: '16px 24px 24px 24px',
          boxSizing: 'border-box',
          backgroundColor: '#ffffff',
          fontFamily: "Arial, Helvetica, sans-serif",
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
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <span
              style={{
                display: 'flex',
                width: '56px',
                height: '56px',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: '16px',
                backgroundColor: '#dcfce7',
                flexShrink: 0,
              }}
            >
              <ClipboardList style={{ width: '32px', height: '32px', color: '#15803d' }} />
            </span>
            <div>
              <h3
                style={{
                  fontSize: '26px',
                  fontWeight: 800,
                  color: '#14532d',
                  margin: 0,
                  lineHeight: '32px',
                }}
              >
                Activity Report — {model.activityLabel}
              </h3>
              <p
                style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  color: '#166534',
                  margin: '6px 0 0 0',
                  lineHeight: '20px',
                }}
              >
                {metaParts.join(' · ')}
              </p>
            </div>
          </div>
          <img
            src={getLogoSrc()}
            alt="Wellness Valley"
            width={84}
            height={84}
            style={{ width: '84px', height: '84px', objectFit: 'contain', flexShrink: 0 }}
            crossOrigin="anonymous"
          />
        </header>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            marginTop: '8px',
            tableLayout: 'fixed',
          }}
        >
          <colgroup>
            <col style={{ width: '48px' }} />
            <col style={{ width: '230px' }} />
            <col style={{ width: '230px' }} />
            <col style={{ width: '120px' }} />
            <col style={{ width: '92px' }} />
          </colgroup>
          <thead>
            <tr>
              {['#', 'Name', model.invitedByLabel, 'Date', 'Entry Time'].map((label) => (
                <th
                  key={label}
                  style={{
                    ...CELL,
                    textAlign: 'left',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: '#6b7280',
                    textTransform: 'uppercase',
                    borderBottom: '1px solid #ecfdf5',
                    paddingTop: '12px',
                    paddingBottom: '8px',
                  }}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => (
              <tr key={`${row.rank}-${row.name}-${row.date}-${row.time}`}>
                <td style={CELL}>
                  <span
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '16px',
                      display: 'inline-block',
                      textAlign: 'center',
                      lineHeight: '32px',
                      fontSize: '14px',
                      fontWeight: 800,
                      ...rankBadgeStyle(row.rank),
                    }}
                  >
                    {row.rank}
                  </span>
                </td>
                <td
                  style={{
                    ...CELL,
                    fontSize: '17px',
                    fontWeight: 700,
                    color: '#111827',
                    lineHeight: '22px',
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                  }}
                >
                  {row.name}
                </td>
                <td
                  style={{
                    ...CELL,
                    fontSize: '14px',
                    fontWeight: 600,
                    color: '#374151',
                    lineHeight: '20px',
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                  }}
                >
                  <div style={{ overflow: 'visible', lineHeight: '20px' }}>{row.invitedByName}</div>
                </td>
                <td
                  style={{
                    ...CELL,
                    fontSize: '13px',
                    fontWeight: 600,
                    color: '#111827',
                    lineHeight: '18px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {row.date}
                </td>
                <td style={CELL}>
                  <span
                    style={{
                      display: 'inline-block',
                      fontSize: '13px',
                      fontWeight: 800,
                      color: '#166534',
                      backgroundColor: '#ecfdf5',
                      borderRadius: '10px',
                      padding: '6px 8px',
                      lineHeight: '16px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {row.time}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {model.remainingCount > 0 ? (
          <p
            style={{
              margin: '12px 0 0 0',
              fontSize: '14px',
              fontWeight: 600,
              color: '#6b7280',
              textAlign: 'center',
              lineHeight: '20px',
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
