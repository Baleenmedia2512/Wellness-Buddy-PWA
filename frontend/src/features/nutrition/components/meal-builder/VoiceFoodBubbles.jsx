/**
 * Live voice food chips — same state as selected meal items.
 * Compact horizontal strip so the Add Food page keeps one vertical scroll.
 */
import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { formatBilingualFoodName } from '../../domain/foodTranslations';
import useViewerFoodLang from '../../hooks/useViewerFoodLang';

function quantityLabel(item) {
  const unit = String(item?.measureUnit || item?.quantityUnit || '').toLowerCase();
  const qty = Number(item?.servings);
  const amount = Number.isFinite(qty) && qty > 0 ? qty : 1;
  if (unit === 'pcs') {
    return amount === 1 ? '1 pc' : `${amount} pcs`;
  }
  if (unit === 'ml') return `${amount} ml`;
  if (unit === 'g') return `${amount} g`;
  if (item?.portion) return String(item.portion);
  return '1 serving';
}

/**
 * @param {{
 *   items: Array<object>,
 *   listening?: boolean,
 *   resolving?: boolean,
 *   onRemove: (item: object) => void,
 * }} props
 */
export default function VoiceFoodBubbles({
  items,
  listening = false,
  resolving = false,
  langId,
  onRemove,
}) {
  const viewerLangId = useViewerFoodLang();
  const activeLangId = langId || viewerLangId;
  const list = Array.isArray(items) ? items : [];
  const scrollerRef = useRef(null);

  // Keep the newest chip in view while speaking.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || list.length === 0) return;
    el.scrollLeft = el.scrollWidth;
  }, [list.length]);

  return (
    <div
      className="rounded-xl border-2 border-green-200 bg-white px-3 py-2.5 space-y-1.5 shadow-sm"
      role="region"
      aria-label="Voice selected foods"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-gray-900">
          Voice foods
          {list.length > 0 ? (
            <span className="ml-1.5 text-xs font-medium text-green-700">({list.length})</span>
          ) : null}
        </p>
        {listening ? (
          <span className="text-[11px] font-medium text-red-600 animate-pulse">Listening…</span>
        ) : resolving ? (
          <span className="text-[11px] font-medium text-green-700">Matching…</span>
        ) : null}
      </div>

      {list.length === 0 ? (
        <p className="text-xs text-gray-500">
          {listening
            ? 'Say food names — bubbles appear here automatically'
            : 'No foods selected yet'}
        </p>
      ) : (
        <ul
          ref={scrollerRef}
          className="flex flex-nowrap gap-2 overflow-x-auto overscroll-x-contain pb-0.5 -mx-0.5 px-0.5 touch-pan-x"
          aria-live="polite"
        >
          {list.map((item) => {
            const name = item?.name || 'Food';
            const displayLabel = formatBilingualFoodName(item, activeLangId) || name;
            return (
              <li key={name} className="flex-shrink-0">
                <span
                  className="inline-flex items-center gap-1.5 max-w-[16rem] rounded-full border border-green-300 bg-green-50 pl-2.5 pr-1 py-1 text-sm text-green-900"
                >
                  <span className="font-medium truncate">{displayLabel}</span>
                  <span className="text-[10px] text-green-700/80 flex-shrink-0">
                    {quantityLabel(item)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemove?.(item)}
                    className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-green-800 hover:bg-green-200"
                    aria-label={`Remove ${displayLabel}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-[11px] text-gray-400">
        Swipe chips sideways · edit qty in Your Meal below
      </p>
    </div>
  );
}
