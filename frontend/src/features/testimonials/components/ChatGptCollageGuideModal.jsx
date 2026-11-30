import React from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle, X } from 'lucide-react';
import {
  buildCollageChatGptPrompt,
  copyTransformCollagePrompt,
  openChatGptCollageWindow,
} from '../utils/transformationCollagePrompt.js';

/**
 * Step-by-step instruction popup shown before launching ChatGPT for collage creation.
 */
export default function ChatGptCollageGuideModal({
  isOpen,
  onClose,
  onOpenedChatGpt,
  memberName = '',
  beforeWeightKg,
  afterWeightKg,
  nowWeightKg,
  durationText = '',
  promptCopied = false,
  onPromptCopiedChange,
}) {
  if (!isOpen || typeof document === 'undefined') return null;

  const dynamicPrompt = buildCollageChatGptPrompt({
    memberName,
    beforeWeightKg,
    afterWeightKg,
    nowWeightKg,
    durationText,
  });

  const handleCopyPrompt = async () => {
    try {
      const ok = await copyTransformCollagePrompt(dynamicPrompt);
      onPromptCopiedChange?.(Boolean(ok));
      return Boolean(ok);
    } catch {
      onPromptCopiedChange?.(false);
      return false;
    }
  };

  const handleOpenChatGpt = async () => {
    if (!promptCopied) {
      await handleCopyPrompt();
    }
    openChatGptCollageWindow(dynamicPrompt);
    onOpenedChatGpt?.();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chatgpt-collage-guide-title"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-5 space-y-4 text-left"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-800">
              <CheckCircle className="h-3 w-3 shrink-0" />
              {promptCopied ? 'Prompt & ChatGPT link copied' : 'Copy prompt below before opening'}
            </span>
            <h3 id="chatgpt-collage-guide-title" className="text-base font-bold text-gray-900 mt-2">
              How to create your collage in ChatGPT
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100"
            aria-label="Close instructions"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="space-y-1.5 text-xs text-gray-700 list-decimal list-inside">
          <li>
            Upload 3 photos in order: <span className="font-semibold text-gray-900">BEFORE</span>,{' '}
            <span className="font-semibold text-gray-900">AFTER</span>,{' '}
            <span className="font-semibold text-gray-900">NOW</span>.
          </li>
          <li>Paste the copied prompt and send it.</li>
          <li>Download the collage image from ChatGPT.</li>
          <li>
            Upload it back in the <span className="font-semibold text-gray-900">Transformation photo box</span>.
          </li>
        </ol>

        <div className="rounded-xl border border-gray-200 bg-gray-50 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">
              Your custom prompt
            </span>
            <button
              type="button"
              onClick={() => { void handleCopyPrompt(); }}
              className="text-[11px] font-bold text-green-700 hover:text-green-800"
            >
              {promptCopied ? 'Copied' : 'Copy prompt'}
            </button>
          </div>
          <pre className="text-[11px] text-gray-700 whitespace-pre-wrap font-sans leading-relaxed max-h-32 overflow-y-auto">
            {dynamicPrompt}
          </pre>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-gray-300 text-gray-700 text-xs font-bold hover:bg-gray-50"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => { void handleOpenChatGpt(); }}
            className="flex-1 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-bold"
          >
            Open ChatGPT
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
