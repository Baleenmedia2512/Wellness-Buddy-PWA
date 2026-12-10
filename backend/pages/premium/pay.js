/**
 * Public Premium payment page opened from the iOS/Android app in Safari/Chrome.
 * Displays the Premium plan screen (matching the in-app UI), then starts
 * Cashfree checkout on wellnessvalley.in when the member taps Pay Now.
 */
import Head from 'next/head';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/router';

const SDK_SRC = 'https://sdk.cashfree.com/js/v3/cashfree.js';
const APP_PACKAGE = 'com.wellnessvalley.app';

const PLAN_POINTS = [
  '30-day Premium access for report and plan analysis',
  'Pay securely on wellnessvalley.in (UPI, card, or net banking)',
  'After payment, return to the app — Premium unlocks automatically',
];

function loadCashfreeScript() {
  if (typeof window !== 'undefined' && typeof window.Cashfree === 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cashfree-sdk="v3"]');
    const finish = () => {
      if (typeof window.Cashfree === 'function') resolve();
      else reject(new Error('Cashfree could not load'));
    };
    if (existing) {
      existing.addEventListener('load', finish, { once: true });
      existing.addEventListener('error', () => reject(new Error('Cashfree could not load')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.dataset.cashfreeSdk = 'v3';
    script.onload = finish;
    script.onerror = () => reject(new Error('Cashfree could not load'));
    document.body.appendChild(script);
  });
}

function formatAmount(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return '';
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function buildCancelAppLink() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android/i.test(ua)) {
    return `intent://premium/cancel#Intent;scheme=wellnessvalley;package=${APP_PACKAGE};end`;
  }
  return 'wellnessvalley://premium/cancel';
}

export default function PremiumPayPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const params = useMemo(() => {
    const q = router.query || {};
    return {
      paymentSessionId: String(q.payment_session_id || '').trim(),
      orderId: String(q.order_id || '').trim(),
      mode: String(q.mode || 'sandbox').trim() === 'production' ? 'production' : 'sandbox',
      baseAmountLabel: formatAmount(q.base_amount),
      totalAmountLabel: formatAmount(q.amount),
    };
  }, [router.query]);

  const linkReady = router.isReady && Boolean(params.paymentSessionId && params.orderId);
  const linkBroken = router.isReady && !linkReady;

  const onBack = () => {
    if (busy) return;
    try {
      window.location.href = buildCancelAppLink();
    } catch {
      if (typeof window !== 'undefined' && window.history.length > 1) {
        window.history.back();
      }
    }
  };

  const onPayNow = async () => {
    if (busy || !linkReady) return;
    setBusy(true);
    setErrorMessage('');
    try {
      await loadCashfreeScript();
      const cashfree = window.Cashfree({ mode: params.mode });
      const result = await cashfree.checkout({
        paymentSessionId: params.paymentSessionId,
        redirectTarget: '_self',
      });
      if (result?.error) {
        setErrorMessage(result.error.message || 'Payment could not open. Please try again.');
        setBusy(false);
      }
    } catch (error) {
      setErrorMessage(error?.message || 'Payment could not open. Please try again.');
      setBusy(false);
    }
  };

  const displayMessage = linkBroken
    ? 'This payment link is incomplete. Return to the Wellness Valley app and tap Go Premium again.'
    : errorMessage;

  return (
    <>
      <Head>
        <title>Premium plan — Wellness Valley</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
        <meta name="robots" content="noindex" />
      </Head>
      <div style={shell}>
        <header style={header}>
          <div style={headerRow}>
            <button
              type="button"
              onClick={onBack}
              disabled={busy}
              aria-label="Return to app"
              style={backBtn}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 12H5" />
                <path d="M12 19l-7-7 7-7" />
              </svg>
            </button>
            <h1 style={headerTitle}>Premium plan</h1>
          </div>
          <p style={headerSubtitle}>30-day Premium plan.</p>
        </header>

        <main style={content}>
          <div style={card}>
            <div style={cardTop}>
              <div style={cardTopRow}>
                <div style={crownBox}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" />
                    <path d="M5 21h14" />
                  </svg>
                </div>
                <span style={bestValuePill}>BEST VALUE</span>
              </div>

              <p style={planMeta}>Premium · 30 days</p>
              {params.baseAmountLabel ? (
                <p style={priceRow}>
                  <span style={priceMain}>₹{params.baseAmountLabel}</span>
                  <span style={priceUnit}>/ 30 days</span>
                  <span style={priceGst}>+18% GST</span>
                </p>
              ) : (
                <p style={priceRow}>
                  <span style={priceMain}>30-day plan</span>
                </p>
              )}
            </div>

            <ul style={pointsList}>
              {PLAN_POINTS.map((point) => (
                <li key={point} style={pointItem}>
                  <span style={checkCircle} aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  </span>
                  <span style={pointText}>{point}</span>
                </li>
              ))}
            </ul>
          </div>

          {displayMessage ? (
            <p style={errorText} role="alert">{displayMessage}</p>
          ) : (
            <p style={helperText}>Pay Now opens a secure payment page.</p>
          )}
        </main>

        <footer style={footer}>
          <button
            type="button"
            onClick={onPayNow}
            disabled={!linkReady || busy}
            style={{
              ...payBtn,
              opacity: !linkReady || busy ? 0.6 : 1,
              cursor: !linkReady || busy ? 'not-allowed' : 'pointer',
            }}
          >
            {busy
              ? 'Opening payment...'
              : params.totalAmountLabel
                ? `Pay Now - ₹${params.totalAmountLabel}`
                : 'Pay Now'}
          </button>
        </footer>
      </div>
    </>
  );
}

const shell = {
  minHeight: '100vh',
  display: 'flex',
  flexDirection: 'column',
  background: '#f9fafb',
  fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
};
const header = {
  background: 'linear-gradient(90deg, #16a34a 0%, #15803d 100%)',
  padding: '16px 16px 64px',
  color: '#ffffff',
};
const headerRow = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
};
const backBtn = {
  border: 'none',
  background: 'transparent',
  color: '#ffffff',
  padding: 8,
  marginLeft: -8,
  borderRadius: 999,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
};
const headerTitle = {
  margin: 0,
  fontSize: 18,
  fontWeight: 700,
  color: '#ffffff',
};
const headerSubtitle = {
  margin: '12px 0 0 4px',
  fontSize: 14,
  color: '#f0fdf4',
};
const content = {
  flex: 1,
  padding: '0 16px 24px',
  marginTop: -40,
  maxWidth: 560,
  width: '100%',
  marginLeft: 'auto',
  marginRight: 'auto',
  boxSizing: 'border-box',
};
const card = {
  background: '#ffffff',
  borderRadius: 16,
  border: '1px solid #dcfce7',
  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.06)',
  overflow: 'hidden',
};
const cardTop = {
  padding: '20px 20px 16px',
  borderBottom: '1px solid #f3f4f6',
};
const cardTopRow = {
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: 12,
};
const crownBox = {
  width: 48,
  height: 48,
  borderRadius: 16,
  background: 'linear-gradient(135deg, #fbbf24 0%, #d97706 100%)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxShadow: '0 2px 6px rgba(217, 119, 6, 0.25)',
};
const bestValuePill = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
  color: '#15803d',
  background: '#f0fdf4',
  padding: '4px 10px',
  borderRadius: 999,
};
const planMeta = {
  margin: '16px 0 0',
  fontSize: 14,
  fontWeight: 600,
  color: '#6b7280',
};
const priceRow = {
  margin: '6px 0 0',
  display: 'flex',
  alignItems: 'baseline',
  gap: 6,
  flexWrap: 'wrap',
};
const priceMain = {
  fontSize: 36,
  fontWeight: 700,
  color: '#111827',
  lineHeight: 1.1,
};
const priceUnit = {
  fontSize: 14,
  color: '#9ca3af',
};
const priceGst = {
  fontSize: 14,
  fontWeight: 600,
  color: '#6b7280',
};
const pointsList = {
  listStyle: 'none',
  margin: 0,
  padding: '16px 20px',
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};
const pointItem = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 12,
};
const checkCircle = {
  marginTop: 2,
  width: 20,
  height: 20,
  borderRadius: 999,
  background: '#f0fdf4',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};
const pointText = {
  fontSize: 14,
  lineHeight: 1.45,
  color: '#374151',
};
const helperText = {
  margin: '16px 4px 0',
  fontSize: 12,
  color: '#9ca3af',
};
const errorText = {
  margin: '16px 4px 0',
  fontSize: 13,
  color: '#dc2626',
  fontWeight: 500,
};
const footer = {
  padding: 16,
  background: '#ffffff',
  borderTop: '1px solid #f3f4f6',
  position: 'sticky',
  bottom: 0,
};
const payBtn = {
  display: 'block',
  width: '100%',
  maxWidth: 528,
  margin: '0 auto',
  border: 'none',
  borderRadius: 12,
  background: 'linear-gradient(90deg, #16a34a 0%, #15803d 100%)',
  color: '#ffffff',
  padding: '14px 16px',
  fontSize: 14,
  fontWeight: 600,
  boxShadow: '0 4px 12px rgba(21, 128, 61, 0.25)',
};
