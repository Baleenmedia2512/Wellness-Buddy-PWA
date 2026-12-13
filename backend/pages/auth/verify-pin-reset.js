/**
 * Email verification landing page for Forgot PIN / Reset PIN.
 *
 * 1. Verifies the single-use email token server-side (`email_verified_at`).
 * 2. Automatically redirects the user to the Wellness Valley Reset PIN screen:
 *    - Android: intent://auth/reset-pin?token=... (falls back to wellnessvalley://)
 *    - iOS:     wellnessvalley://auth/reset-pin?token=...
 *    - Web:     <returnUrl>?resetPinToken=...
 * 3. Provides explicit fallback buttons in case the browser blocks auto-redirect.
 */
import Head from 'next/head';
import { useEffect, useMemo, useState } from 'react';
import { verifyPinResetEmailLink } from '../../features/auth/pin.service.js';

const APP_PACKAGE = 'com.wellnessvalley.app';
const APP_STORE_ID = '6764327692';
const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${APP_PACKAGE}`;
const APP_STORE_URL = `https://apps.apple.com/in/app/wellness-valley/id${APP_STORE_ID}`;

function buildAppDeepLink(token) {
  const encoded = encodeURIComponent(String(token || '').trim());
  return `wellnessvalley://auth/reset-pin?token=${encoded}`;
}

function buildAndroidIntentLink(token) {
  const encoded = encodeURIComponent(String(token || '').trim());
  return `intent://auth/reset-pin?token=${encoded}#Intent;scheme=wellnessvalley;package=${APP_PACKAGE};end`;
}

function buildWebResetUrl(returnUrl, token) {
  if (!returnUrl) return null;
  const encoded = encodeURIComponent(String(token || '').trim());
  const sep = returnUrl.includes('?') ? '&' : '?';
  return `${returnUrl}${sep}resetPinToken=${encoded}`;
}

export async function getServerSideProps({ query }) {
  const token = String(query?.token || '').trim();
  if (!token || token.length < 16) {
    return {
      props: {
        verified: false,
        token: '',
        errorMessage: 'This verification link is invalid or incomplete. Please request a new PIN reset link.',
        maskedEmail: '',
        platform: 'web',
        webResetUrl: null,
      },
    };
  }

  try {
    const result = await verifyPinResetEmailLink({ token });
    if (result.httpStatus !== 200 || !result.body?.success) {
      return {
        props: {
          verified: false,
          token: '',
          errorMessage: result.body?.message || 'This verification link is invalid or has expired.',
          maskedEmail: '',
          platform: 'web',
          webResetUrl: null,
        },
      };
    }

    const defaultWebBase = String(
      process.env.WEB_APP_BASE_URL
      || process.env.NEXT_PUBLIC_WEB_APP_URL
      || '',
    ).trim().replace(/\/+$/, '');
    const effectiveWebBase = result.body.returnUrl || defaultWebBase || null;

    return {
      props: {
        verified: true,
        token,
        errorMessage: '',
        maskedEmail: result.body.maskedEmail || '',
        platform: result.body.platform || 'web',
        webResetUrl: buildWebResetUrl(effectiveWebBase, token),
      },
    };
  } catch {
    return {
      props: {
        verified: false,
        token: '',
        errorMessage: 'Unable to verify your email right now. Please try again.',
        maskedEmail: '',
        platform: 'web',
        webResetUrl: null,
      },
    };
  }
}

export default function VerifyPinResetPage({
  verified,
  token,
  errorMessage,
  maskedEmail,
  platform,
  webResetUrl,
}) {
  const appLink = useMemo(() => buildAppDeepLink(token), [token]);
  const androidIntentLink = useMemo(() => buildAndroidIntentLink(token), [token]);
  const [isAndroidClient, setIsAndroidClient] = useState(false);

  useEffect(() => {
    if (!verified || !token) return undefined;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isAndroid = /Android/i.test(ua);
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    setIsAndroidClient(isAndroid);

    let target = null;
    if (platform === 'web' && webResetUrl) {
      target = webResetUrl;
    } else if (isAndroid) {
      target = androidIntentLink;
    } else if (isIos) {
      target = appLink;
    } else if (webResetUrl) {
      target = webResetUrl;
    } else {
      target = appLink;
    }

    if (!target) return undefined;
    const timer = setTimeout(() => {
      try {
        window.location.href = target;
      } catch {
        // User can tap the button below manually.
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [verified, token, platform, webResetUrl, androidIntentLink, appLink]);

  const primaryHref = useMemo(() => {
    if (!verified || !token) return '#';
    if (platform === 'web' && webResetUrl) return webResetUrl;
    if (isAndroidClient || platform === 'android') {
      return androidIntentLink;
    }
    return appLink;
  }, [verified, token, platform, webResetUrl, isAndroidClient, androidIntentLink, appLink]);

  return (
    <>
      <Head>
        <title>{verified ? 'Email Verified — Reset PIN | Wellness Valley' : 'Invalid Link | Wellness Valley'}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
        <meta name="robots" content="noindex" />
      </Head>
      <main style={page}>
        <div style={card}>
          <p style={brand}>Wellness Valley</p>
          {verified ? (
            <>
              <div style={badgeOk}>Email Verified</div>
              <h1 style={title}>Open Reset PIN Screen</h1>
              <p style={body}>
                {maskedEmail
                  ? `Your email (${maskedEmail}) has been verified. Redirecting you to Wellness Valley to create a new 4-digit PIN.`
                  : 'Your email has been verified. Redirecting you to Wellness Valley to create a new 4-digit PIN.'}
              </p>
              <a href={primaryHref} style={primaryBtn}>
                Continue to Reset PIN
              </a>
              {platform !== 'web' && webResetUrl ? (
                <a href={webResetUrl} style={secondaryBtn}>
                  Continue in Web Browser
                </a>
              ) : null}
              {platform === 'web' ? (
                <a href={appLink} style={secondaryBtn}>
                  Open in Wellness Valley App
                </a>
              ) : null}
              <div style={storeRow}>
                <a href={PLAY_STORE_URL} style={storeLink}>Android App</a>
                <span style={dot}>•</span>
                <a href={APP_STORE_URL} style={storeLink}>iPhone App</a>
              </div>
            </>
          ) : (
            <>
              <div style={badgeErr}>Link Unavailable</div>
              <h1 style={title}>Could Not Verify Email</h1>
              <p style={body}>{errorMessage}</p>
              <p style={meta}>
                Return to the Wellness Valley login screen and tap &ldquo;Forgot PIN / Reset PIN&rdquo; to request a fresh verification link.
              </p>
            </>
          )}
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
const badgeOk = {
  display: 'inline-block',
  marginTop: 12,
  padding: '4px 12px',
  borderRadius: 999,
  background: '#d1fae5',
  color: '#065f46',
  fontSize: 12,
  fontWeight: 700,
};
const badgeErr = {
  display: 'inline-block',
  marginTop: 12,
  padding: '4px 12px',
  borderRadius: 999,
  background: '#fee2e2',
  color: '#991b1b',
  fontSize: 12,
  fontWeight: 700,
};
const title = {
  margin: '10px 0 12px',
  fontSize: 22,
  fontWeight: 800,
  color: '#064e3b',
};
const body = {
  margin: '0 0 20px',
  fontSize: 15,
  lineHeight: 1.5,
  color: '#374151',
};
const meta = {
  margin: '0',
  fontSize: 13,
  lineHeight: 1.5,
  color: '#6b7280',
};
const primaryBtn = {
  display: 'block',
  background: 'linear-gradient(90deg, #34d399, #2dd4bf)',
  color: '#fff',
  textAlign: 'center',
  padding: '13px 16px',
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
  fontWeight: 600,
  textDecoration: 'none',
  marginBottom: 10,
};
const storeRow = {
  marginTop: 14,
  fontSize: 13,
  color: '#6b7280',
};
const storeLink = {
  color: '#059669',
  textDecoration: 'none',
  fontWeight: 600,
};
const dot = {
  margin: '0 8px',
};
