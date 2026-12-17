import React, { forwardRef } from 'react';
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

const CELL = {
  padding: '6px 8px',
  verticalAlign: 'middle',
  overflow: 'visible',
  textAlign: 'left',
  lineHeight: '20px',
};

/**
 * WhatsApp share poster: Date header + # / NAME / Invited By|Sponsor / Entry Time.
 */
const ActivityReportShareCard = forwardRef(function ActivityReportShareCard({ model }, ref) {
  if (!model) return null;

  const groups = Array.isArray(model.groups) ? model.groups : [];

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
          padding: '20px 28px 24px 28px',
          boxSizing: 'border-box',
          backgroundColor: '#ffffff',
          fontFamily: "'Courier New', Courier, monospace",
          color: '#111827',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            paddingBottom: '12px',
            borderBottom: '2px solid #111827',
            marginBottom: '14px',
          }}
        >
          <div
            style={{
              fontFamily: 'Arial, Helvetica, sans-serif',
              fontSize: '22px',
              fontWeight: 800,
              lineHeight: '28px',
              color: '#14532d',
            }}
          >
            Activity Report — {model.activityLabel}
          </div>
          <img
            src={getLogoSrc()}
            alt="Wellness Valley"
            width={56}
            height={56}
            style={{ width: '56px', height: '56px', objectFit: 'contain', flexShrink: 0 }}
            crossOrigin="anonymous"
          />
        </header>

        {groups.map((group, groupIndex) => (
          <section
            key={`${group.date}-${groupIndex}`}
            style={{ marginTop: groupIndex === 0 ? 0 : '22px' }}
          >
            <div
              style={{
                fontSize: '18px',
                fontWeight: 700,
                lineHeight: '24px',
                marginBottom: '8px',
                overflow: 'visible',
              }}
            >
              Date : {group.date}
            </div>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                tableLayout: 'fixed',
              }}
            >
              <colgroup>
                <col style={{ width: '56px' }} />
                <col style={{ width: '280px' }} />
                <col style={{ width: '250px' }} />
                <col style={{ width: '126px' }} />
              </colgroup>
              <thead>
                <tr>
                  {['#', 'NAME', model.invitedByLabel, 'Entry Time'].map((label) => (
                    <th
                      key={label}
                      style={{
                        ...CELL,
                        fontSize: '15px',
                        fontWeight: 700,
                        borderBottom: '1px solid #111827',
                        paddingBottom: '8px',
                      }}
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr key={`${group.date}-${row.rankLabel}-${row.name}-${row.time}`}>
                    <td style={{ ...CELL, fontSize: '16px', fontWeight: 700 }}>{row.rankLabel}</td>
                    <td
                      style={{
                        ...CELL,
                        fontSize: '16px',
                        fontWeight: 700,
                        whiteSpace: 'normal',
                        wordBreak: 'break-word',
                      }}
                    >
                      {row.name}
                    </td>
                    <td
                      style={{
                        ...CELL,
                        fontSize: '16px',
                        fontWeight: 600,
                        whiteSpace: 'normal',
                        wordBreak: 'break-word',
                      }}
                    >
                      {row.invitedByName}
                    </td>
                    <td style={{ ...CELL, fontSize: '16px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                      {row.time}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}

        {model.remainingCount > 0 ? (
          <p
            style={{
              margin: '14px 0 0 0',
              fontSize: '14px',
              fontWeight: 600,
              color: '#6b7280',
              textAlign: 'left',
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
