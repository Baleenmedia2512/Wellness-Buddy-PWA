import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Download, Loader2, Share2, X } from 'lucide-react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';

/**
 * Portal modal showing 0-100% progress while preparing a share image on demand,
 * plus clean Ready (web gesture fallback) and Error recovery states.
 *
 * @param {{
 *   isOpen: boolean,
 *   phase: 'generating'|'ready'|'error',
 *   percent: number,
 *   message?: string,
 *   detail?: string,
 *   errorMessage?: string|null,
 *   onCancel?: () => void,
 *   onRetry?: () => void,
 *   onShareReady?: () => void,
 *   onDownloadReady?: () => void,
 *   onClose?: () => void,
 * }} props
 */
export default function ShareImageProgressModal({
  isOpen,
  phase = 'generating',
  percent = 0,
  message = 'Preparing image for share...',
  detail = '',
  errorMessage = null,
  onCancel,
  onRetry,
  onShareReady,
  onDownloadReady,
  onClose,
}) {
  const safePercent = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      if (phase === 'generating') onCancel?.();
      else onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, phase, onCancel, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const content = (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wv-share-progress-title"
      onClick={(e) => {
        e.stopPropagation();
        if (phase !== 'generating') onClose?.();
      }}
    >
      <div
        className="w-full max-w-[320px] rounded-2xl bg-white shadow-2xl border border-emerald-100 p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {phase === 'generating' && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                  {safePercent >= 100 ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : (
                    <Loader2 className="h-5 w-5 text-emerald-600 animate-spin" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3
                    id="wv-share-progress-title"
                    className="text-sm font-bold text-gray-900 leading-snug"
                  >
                    {message || 'Preparing image for share...'}
                  </h3>
                  {detail ? (
                    <p className="text-xs text-gray-500 mt-0.5 truncate">{detail}</p>
                  ) : null}
                </div>
              </div>
              <span
                className="text-sm font-extrabold text-emerald-700 tabular-nums shrink-0 pt-0.5"
                data-testid="share-progress-percent"
              >
                {safePercent}%
              </span>
            </div>

            <div className="space-y-1.5">
              <div
                className="w-full h-2.5 rounded-full bg-emerald-100 overflow-hidden"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={safePercent}
                aria-label={message || 'Preparing image for share'}
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-green-600 transition-[width] duration-150 ease-out"
                  style={{ width: `${safePercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-gray-400">
                <span>Generating share card</span>
                <span className="tabular-nums">{safePercent} / 100%</span>
              </div>
            </div>

            {typeof onCancel === 'function' && (
              <button
                type="button"
                onClick={onCancel}
                className="w-full py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 active:bg-gray-100 transition-colors"
              >
                Cancel
              </button>
            )}
          </>
        )}

        {phase === 'ready' && (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="wv-share-progress-title"
                    className="text-sm font-bold text-gray-900"
                  >
                    Image ready to share
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    100% ready — tap below to open your share sheet.
                  </p>
                </div>
              </div>
              {typeof onClose === 'function' && (
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-full text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex gap-2">
              {typeof onDownloadReady === 'function' && (
                <TouchFeedbackButton
                  type="button"
                  onClick={onDownloadReady}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-gray-200 bg-white text-gray-700 text-xs font-bold"
                >
                  <Download className="h-4 w-4" />
                  Save
                </TouchFeedbackButton>
              )}
              {typeof onShareReady === 'function' && (
                <TouchFeedbackButton
                  type="button"
                  onClick={onShareReady}
                  className="flex-[1.5] flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-green-600 text-white text-xs font-bold shadow-sm"
                >
                  <Share2 className="h-4 w-4" />
                  Share Now
                </TouchFeedbackButton>
              )}
            </div>
          </>
        )}

        {phase === 'error' && (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-10 w-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                  <AlertCircle className="h-5 w-5 text-red-600" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="wv-share-progress-title"
                    className="text-sm font-bold text-gray-900"
                  >
                    Could not prepare image
                  </h3>
                  <p className="text-xs text-red-700 mt-0.5 leading-relaxed">
                    {errorMessage || 'Image generation failed. Please try again.'}
                  </p>
                </div>
              </div>
              {typeof onClose === 'function' && (
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-full text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex gap-2">
              {typeof onClose === 'function' && (
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Close
                </button>
              )}
              {typeof onRetry === 'function' && (
                <TouchFeedbackButton
                  type="button"
                  onClick={onRetry}
                  className="flex-1 py-2.5 rounded-xl bg-green-600 text-white text-xs font-bold"
                >
                  Try Again
                </TouchFeedbackButton>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
