import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Check, Copy, Download, ExternalLink, Printer, QrCode, X } from 'lucide-react';
import { getApiBaseUrl } from '../../../config/api.config';

const DEFAULT_FALLBACK_ORIGIN = 'https://wellnessvalley.in';

export function getAttendanceQrUrl() {
  const configured = String(getApiBaseUrl() || '').trim().replace(/\/+$/, '');
  if (configured) return `${configured}/coach/attendance`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/, '')}/coach/attendance`;
  }
  return `${DEFAULT_FALLBACK_ORIGIN}/coach/attendance`;
}

function buildPrintablePosterHtml(qrDataUrl, qrUrl) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Wellness Valley — Club Attendance QR</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 20px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #ffffff;
      color: #111827;
      display: flex;
      justify-content: center;
    }
    .poster {
      width: 100%;
      max-width: 460px;
      border: 2px solid #16a34a;
      border-radius: 24px;
      padding: 32px 28px;
      text-align: center;
    }
    .brand {
      font-size: 26px;
      font-weight: 800;
      color: #14532d;
      margin: 0 0 6px;
    }
    .sub {
      font-size: 16px;
      font-weight: 700;
      color: #16a34a;
      margin: 0 0 24px;
    }
    .qrFrame {
      display: inline-block;
      padding: 16px;
      border: 1px solid #d1fae5;
      border-radius: 18px;
      background: #ffffff;
    }
    .qrFrame img {
      display: block;
      width: 280px;
      height: 280px;
    }
    .hint {
      margin: 22px 0 8px;
      font-size: 15px;
      font-weight: 600;
      color: #1f2937;
    }
    .url {
      margin: 0;
      font-size: 12px;
      color: #6b7280;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div class="poster">
    <h1 class="brand">Wellness Valley</h1>
    <p class="sub">Club Attendance Check-In</p>
    <div class="qrFrame">
      <img src="${qrDataUrl}" alt="Club Attendance QR Code" />
    </div>
    <p class="hint">Scan this QR code to mark your daily club attendance</p>
    <p class="url">${qrUrl}</p>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;
}

/**
 * Small clickable QR code tile placed in the Activity Report Filters header.
 */
export function AttendanceQrPreviewButton({ onClick }) {
  const [miniDataUrl, setMiniDataUrl] = useState('');
  const qrUrl = getAttendanceQrUrl();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const QRCode = (await import('qrcode')).default;
        const url = await QRCode.toDataURL(qrUrl, {
          width: 112,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#111827', light: '#FFFFFF' },
        });
        if (!cancelled) setMiniDataUrl(url);
      } catch {
        /* fallback icon stays visible */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qrUrl]);

  return (
    <button
      type="button"
      onClick={onClick}
      title="View Attendance QR Code"
      aria-label="Open Attendance QR Code"
      className="group inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white p-1 shadow-sm transition-colors hover:border-green-500 hover:bg-green-50/40 focus:outline-none focus:ring-2 focus:ring-green-500/30"
    >
      {miniDataUrl ? (
        <img
          src={miniDataUrl}
          alt="Attendance QR"
          className="h-7 w-7 rounded-sm object-contain"
        />
      ) : (
        <QrCode className="h-6 w-6 text-gray-700 group-hover:text-green-700" />
      )}
    </button>
  );
}

/**
 * Expanded Attendance QR modal with scannable QR, copy link, PNG download & print poster.
 */
export default function ActivityReportAttendanceQrModal({ isOpen, onClose }) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const qrUrl = getAttendanceQrUrl();

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const QRCode = (await import('qrcode')).default;
        const url = await QRCode.toDataURL(qrUrl, {
          width: 512,
          margin: 2,
          errorCorrectionLevel: 'M',
          color: { dark: '#0f172a', light: '#FFFFFF' },
        });
        if (!cancelled) setQrDataUrl(url);
      } catch {
        /* handled gracefully */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, qrUrl]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(qrUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore clipboard denial */
    }
  };

  const handleOpen = async () => {
    if (!qrUrl) return;
    if (Capacitor.isNativePlatform()) {
      try {
        await App.openUrl({ url: qrUrl });
        return;
      } catch {
        /* fall through to window.open */
      }
    }
    window.open(qrUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = 'wellness-valley-club-attendance-qr.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrint = () => {
    if (!qrDataUrl) return;
    const win = window.open('', '_blank', 'width=640,height=760');
    if (!win) return;
    win.document.open();
    win.document.write(buildPrintablePosterHtml(qrDataUrl, qrUrl));
    win.document.close();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Club Attendance QR Code"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">Club Attendance QR</h3>
            <p className="mt-0.5 text-xs text-gray-500">
              Scan to open the attendance form in browser
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col items-center rounded-xl border border-green-100 bg-green-50/40 p-4">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Club Attendance QR Code"
              className="h-60 w-60 rounded-lg border border-white bg-white p-2 shadow-sm"
            />
          ) : (
            <div className="flex h-60 w-60 items-center justify-center rounded-lg bg-white text-xs text-gray-400">
              Generating QR…
            </div>
          )}

          <div className="mt-3 flex w-full items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5">
            <span className="min-w-0 flex-1 truncate text-xs text-gray-600">{qrUrl}</span>
            <button
              type="button"
              onClick={handleOpen}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-green-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-green-700"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-[11px] font-semibold text-gray-700 hover:bg-gray-200"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!qrDataUrl}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50"
          >
            <Download className="h-4 w-4 text-green-600" />
            Download PNG
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={!qrDataUrl}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-green-600 px-3 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            Print Poster
          </button>
        </div>
      </div>
    </div>
  );
}
