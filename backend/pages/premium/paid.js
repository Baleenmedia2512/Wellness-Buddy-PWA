/**
 * Cashfree return page after Premium payment on the website.
 * Confirms nothing itself — the app verifies the order securely with the backend
 * when it resumes — and automatically hands the member back into the installed app.
 */
import Head from 'next/head';
import { useEffect, useMemo } from 'react';
import { useRouter } from 'next/router';

const APP_PACKAGE = 'com.wellnessvalley.app';
const APP_STORE_ID = '6764327692';
const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${APP_PACKAGE}`;
const APP_STORE_URL = `https://apps.apple.com/in/app/wellness-valley/id${APP_STORE_ID}`;

function buildAppLink(orderId) {
  const id = encodeURIComponent(String(orderId || '').trim());
  return `wellnessvalley://premium/paid?order_id=${id}`;
}

function buildAndroidIntent(orderId) {
  const id = encodeURIComponent(String(orderId || '').trim());
  return `intent://premium/paid?order_id=${id}#Intent;scheme=wellnessvalley;package=${APP_PACKAGE};end`;
}

export default function PremiumPaidPage() {
  const router = useRouter();
  const orderId = useMemo(
    () => String(router.query?.order_id || '').trim(),
    [router.query],
  );

  useEffect(() => {
    if (!router.isReady) return undefined;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isAndroid = /Android/i.test(ua);
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    if (!isAndroid && !isIos) return undefined;

    const target = isAndroid ? buildAndroidIntent(orderId) : buildAppLink(orderId);
    const timer = setTimeout(() => {
      try {
        window.location.href = target;
      } catch {
        // Member can tap Return to Wellness Valley manually.
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [router.isReady, orderId]);

  const primaryHref = useMemo(() => {
    if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')) {
      return buildAndroidIntent(orderId);
    }
    return buildAppLink(orderId);
  }, [orderId]);

  return (
    <>
      <Head>
        <title>Returning to Wellness Valley</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
        <meta name="robots" content="noindex" />
      </Head>
      <main style={page}>
        <div style={card}>
          <p style={brand}>Wellness Valley</p>
          <h1 style={title}>Returning to the app</h1>
          <p style={body}>
            We are taking you back to Wellness Valley to verify your payment status and activate Premium.
          </p>
          {orderId ? <p style={meta}>Order {orderId}</p> : null}
          <a href={primaryHref} style={primaryBtn}>
            Return to Wellness Valley
          </a>
          <a href={PLAY_STORE_URL} style={secondaryBtn}>
            Get the Android app
          </a>
          <a href={APP_STORE_URL} style={secondaryBtn}>
            Get the iPhone app
          </a>
        </div>
      </main>
    </>
  );
}

const page = {
  minHeight: '100vh',
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  background: 'linear-gradient(180deg, #ecfdf5 0%, #f9fafb 55%, #ffffff 100%)',
  fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
};
const card = {
  width: '100%',
  maxWidth: 420,
  background: '#fff',
  borderRadius: 20,
  padding: '28px 24px',
  boxShadow: '0 12px 40px rgba(16, 185, 129, 0.12)',
  border: '1px solid #d1fae5',
  textAlign: 'center',
};
const brand = {
  margin: 0,
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
  color: '#059669',
};
const title = {
  margin: '8px 0 12px',
  fontSize: 24,
  fontWeight: 800,
  color: '#064e3b',
};
const body = {
  margin: '0 0 16px',
  fontSize: 15,
  lineHeight: 1.5,
  color: '#374151',
};
const meta = {
  margin: '0 0 16px',
  fontSize: 12,
  color: '#9ca3af',
  wordBreak: 'break-all',
};
const primaryBtn = {
  display: 'block',
  background: '#059669',
  color: '#fff',
  textAlign: 'center',
  padding: '12px 16px',
  borderRadius: 12,
  fontSize: 15,
  fontWeight: 700,
  textDecoration: 'none',
  marginBottom: 10,
};
const secondaryBtn = {
  display: 'block',
  background: '#f3f4f6',
  color: '#111827',
  textAlign: 'center',
  padding: '12px 16px',
  borderRadius: 12,
  fontSize: 14,
  fontWeight: 500,
  textDecoration: 'none',
  marginBottom: 10,
};
