import React from 'react';
import { createPortal } from 'react-dom';
import { Images, X } from 'lucide-react';

const STEPS = [
  'Tap "Create transformation image through ChatGPT".',
  'Enter Before weight, After weight, and Duration, then tap "Create ChatGPT Image Button".',
  'ChatGPT opens with your prompt ready.',
  'Upload 2 photos (Before & After) and send.',
  'Download the result image and upload it here.',
];

/**
 * Simple visual guide showing a sample collage and short steps for ChatGPT.
 * Primary action opens the ChatGPT collage flow (replaces former "Got it").
 */
export default function HowToCreateCollageModal({
  isOpen,
  onClose,
  onCreateChatGpt = null,
}) {
  if (!isOpen || typeof document === 'undefined') return null;

  const handlePrimary = () => {
    if (typeof onCreateChatGpt === 'function') {
      onCreateChatGpt();
      return;
    }
    onClose?.();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-to-create-collage-title"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-4 text-left"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h3 id="how-to-create-collage-title" className="text-base font-bold text-gray-900">
            To Create Image Like this, Follow the Instructions Given Below
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100"
            aria-label="Close help"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-2.5 flex flex-col items-center">
          <span className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-1.5">
            Sample image
          </span>
          <img
            src="/transformation-collage-sample.jpg"
            alt="Sample transformation collage"
            className="max-h-64 w-auto rounded-xl object-contain shadow-sm"
          />
        </div>

        <p className="text-sm font-bold text-gray-900">Instructions</p>

        <ol className="space-y-2">
          {STEPS.map((step, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-xs text-gray-700 leading-snug">
              <span className="h-5 w-5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold flex items-center justify-center shrink-0">
                {idx + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>

        <div className="space-y-2">
          <button
            type="button"
            onClick={handlePrimary}
            className="w-full py-2.5 px-3 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 text-center transition-colors"
          >
            <Images className="h-3.5 w-3.5 shrink-0" />
            Create transformation image through ChatGPT
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-3 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-bold transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
