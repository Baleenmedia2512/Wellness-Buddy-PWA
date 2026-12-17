/**
 * Diary tap target for Good Habit — single photo.
 * Coach viewing a member: Reject stays on this sheet and disables after success (no page redirect).
 */
import React, { useEffect, useState } from 'react';
import { Loader2, Star, X } from 'lucide-react';
import {
  formatBusinessTime,
  DEFAULT_BUSINESS_TIMEZONE,
} from '../../../shared/utils/datetimeUtils';
import { useGoodHabitDetailImages } from '../hooks/useGoodHabitDetailImages';
import { activityPhotoTemplate, handleActivityPhotoError } from '../../../shared/assets/activityPhotoTemplates';
import { deleteGoodHabit } from '../services/goodHabitApi';

function PhotoSlot({ src, loading, onOpen }) {
  const displaySrc = src || activityPhotoTemplate('good-habit');
  const canOpen = Boolean(displaySrc) && typeof onOpen === 'function';
  return (
    <button
      type="button"
      disabled={!canOpen}
      onClick={() => onOpen({ src: displaySrc, label: 'Task by Coach' })}
      className="flex h-56 w-full items-center justify-center overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/60 disabled:cursor-default"
      aria-label={canOpen ? 'View Task by Coach photo full size' : 'Task by Coach photo'}
    >
      {displaySrc ? (
        <img
          src={displaySrc}
          alt="Task by Coach photo"
          className="h-full w-full object-cover"
          onError={(e) => handleActivityPhotoError(e, 'good-habit')}
        />
      ) : loading ? (
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" aria-label="Loading photo" />
      ) : (
        <Star className="h-8 w-8 text-emerald-300" aria-hidden />
      )}
    </button>
  );
}

function FullScreenPhoto({ src, label, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95 p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`${label} photo full size`}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className="absolute right-3 z-[101] rounded-full bg-white/15 p-2.5 text-white backdrop-blur-sm active:bg-white/25"
        style={{ top: 'max(0.75rem, calc(env(safe-area-inset-top, 0px) + 0.35rem))' }}
        aria-label="Close full size photo"
      >
        <X className="h-6 w-6" strokeWidth={2.5} aria-hidden />
      </button>
      <img
        src={src}
        alt={`${label} photo full size`}
        className="max-h-full max-w-full object-contain"
        onClick={(e) => e.stopPropagation()}
        onError={(e) => handleActivityPhotoError(e, 'good-habit')}
      />
    </div>
  );
}

export default function GoodHabitDetailModal({
  entry,
  ownerUserId,
  timezoneIana = DEFAULT_BUSINESS_TIMEZONE,
  /** Coach reviewing a member diary — show Reject (disable after success, stay on sheet). */
  canReject = false,
  onRejected,
  onClose,
}) {
  const p = entry?.payload || {};
  const habitId = p.id;
  const { src, loading, error } = useGoodHabitDetailImages({
    userId: ownerUserId,
    habitId,
  });
  const [expanded, setExpanded] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [rejected, setRejected] = useState(false);
  const [rejectError, setRejectError] = useState(null);
  const timeLabel = entry?.capturedAt
    ? formatBusinessTime(entry.capturedAt, timezoneIana)
    : null;

  const handleReject = async () => {
    if (!canReject || !habitId || !ownerUserId || rejecting || rejected) return;
    setRejecting(true);
    setRejectError(null);
    try {
      await deleteGoodHabit({ userId: ownerUserId, id: habitId });
      setRejected(true);
      onRejected?.({ id: habitId, userId: ownerUserId });
    } catch (err) {
      setRejectError(
        err?.code === 'DIARY_POST_LOCKED'
          ? 'This task can be rejected only on the same day it was posted (before 11:59 PM IST). It is from a previous day, so it cannot be rejected now.'
          : err?.message || "Couldn't reject this task",
      );
    } finally {
      setRejecting(false);
    }
  };

  if (!entry) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="relative w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="good-habit-detail-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between px-4 pb-2 pt-4">
          <div>
            <p id="good-habit-detail-title" className="text-sm font-bold text-emerald-900">
              Task by Coach
            </p>
            {timeLabel && (
              <p className="mt-0.5 text-[11px] text-emerald-700/70">{timeLabel}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 hover:bg-emerald-50"
            aria-label="Close"
          >
            <X className="h-4 w-4 text-emerald-600/60" />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 pb-5">
          {(error || rejectError) && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {rejectError || error}
            </p>
          )}
          <PhotoSlot src={src} loading={loading} onOpen={setExpanded} />
          {canReject ? (
            <button
              type="button"
              disabled={rejecting || rejected}
              onClick={handleReject}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-700 py-3 text-sm font-bold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-60"
            >
              {rejecting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {rejected ? 'Rejected' : rejecting ? 'Rejecting…' : 'Reject'}
            </button>
          ) : null}
          {rejected ? (
            <p className="text-center text-[11px] text-slate-500">
              Task removed — member score for today no longer includes it.
            </p>
          ) : null}
        </div>
      </div>
      {expanded?.src && (
        <FullScreenPhoto
          src={expanded.src}
          label={expanded.label}
          onClose={() => setExpanded(null)}
        />
      )}
    </div>
  );
}
