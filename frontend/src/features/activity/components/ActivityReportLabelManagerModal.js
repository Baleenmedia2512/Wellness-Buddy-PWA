import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import CustomAlertModal from '../../../shared/components/CustomAlertModal';
import {
  createActivityReportLabel,
  deleteActivityReportLabel,
  getActivityReportLabel,
  listEligibleActivityReportLabelMembers,
  updateActivityReportLabel,
} from '../services/activityReportLabels.api';
import { ACTIVITY_REPORT_LABEL_NAME_MAX } from '../domain/activityReportLabels.rules';

/**
 * Create / edit Activity Report label — multi-select from Full Team pool.
 */
export default function ActivityReportLabelManagerModal({
  open,
  userId,
  mode = 'create',
  labelId = null,
  onClose,
  onSaved,
  onDeleted,
}) {
  const [name, setName] = useState('');
  const [members, setMembers] = useState([]);
  const [shortcuts, setShortcuts] = useState({ allIds: [], directIds: [], fullIds: [] });
  const [selected, setSelected] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const reset = useCallback(() => {
    setName('');
    setMembers([]);
    setShortcuts({ allIds: [], directIds: [], fullIds: [] });
    setSelected(new Set());
    setSearch('');
    setError('');
    setDeleteConfirmOpen(false);
  }, []);

  useEffect(() => {
    if (!open || !userId) return undefined;
    let cancelled = false;
    setLoading(true);
    setError('');

    (async () => {
      try {
        const eligible = await listEligibleActivityReportLabelMembers(userId);
        if (cancelled) return;
        setMembers(Array.isArray(eligible.members) ? eligible.members : []);
        setShortcuts({
          allIds: eligible.shortcuts?.allIds || [],
          directIds: eligible.shortcuts?.directIds || [],
          fullIds: eligible.shortcuts?.fullIds || eligible.shortcuts?.allIds || [],
        });

        if (mode === 'edit' && labelId) {
          const detail = await getActivityReportLabel(userId, labelId);
          if (cancelled) return;
          setName(detail.label?.name || '');
          setSelected(new Set(
            (detail.label?.memberIds || []).map(Number).filter((id) => Number.isFinite(id)),
          ));
        } else {
          // Create mode: default-select All (same pool as the All shortcut).
          const defaultIds = eligible.shortcuts?.allIds?.length
            ? eligible.shortcuts.allIds
            : (eligible.members || []).map((m) => m.userId);
          setName('');
          setSelected(new Set(
            defaultIds.map(Number).filter((id) => Number.isFinite(id)),
          ));
        }
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Failed to load members');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [open, userId, mode, labelId]);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => String(m.memberName || '').toLowerCase().includes(q));
  }, [members, search]);

  /** True when `selected` matches the shortcut id list (order-independent). */
  const selectionMatches = useCallback((ids) => {
    const want = (Array.isArray(ids) ? ids : [])
      .map(Number)
      .filter((id) => Number.isFinite(id));
    if (want.length === 0) return false;
    if (selected.size !== want.length) return false;
    return want.every((id) => selected.has(id));
  }, [selected]);

  const allActive = selectionMatches(shortcuts.allIds);
  const directActive = selectionMatches(shortcuts.directIds);
  const fullActive = selectionMatches(shortcuts.fullIds)
    && !allActive; // if All === Full pool, prefer highlighting All

  const shortcutClass = (active) => (
    active
      ? 'rounded-lg border border-green-600 bg-green-600 px-2.5 py-1.5 text-xs font-semibold text-white'
      : 'rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:border-green-400'
  );

  const toggleMember = (userIdToToggle) => {
    const id = Number(userIdToToggle);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyShortcut = (ids) => {
    setSelected(new Set(
      (Array.isArray(ids) ? ids : []).map(Number).filter((id) => Number.isFinite(id)),
    ));
  };

  const handleSave = async () => {
    if (!userId) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Label name is required');
      return;
    }
    const memberIds = [...selected];
    if (memberIds.length === 0) {
      setError('Select at least one member');
      return;
    }

    setSaving(true);
    setError('');
    try {
      if (mode === 'edit' && labelId) {
        const result = await updateActivityReportLabel(userId, labelId, {
          name: trimmed,
          memberIds,
        });
        onSaved?.(result.label);
      } else {
        const result = await createActivityReportLabel(userId, {
          name: trimmed,
          memberIds,
        });
        onSaved?.(result.label);
      }
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Failed to save label');
    } finally {
      setSaving(false);
    }
  };

  const requestDelete = () => {
    if (!userId || !labelId || mode !== 'edit' || saving) return;
    setDeleteConfirmOpen(true);
  };

  const confirmDelete = async () => {
    if (!userId || !labelId || mode !== 'edit') return;
    setDeleteConfirmOpen(false);
    setSaving(true);
    setError('');
    try {
      await deleteActivityReportLabel(userId, labelId);
      onDeleted?.(labelId);
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Failed to delete label');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <>
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'edit' ? 'Edit label' : 'Create label'}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h2 className="text-base font-bold text-gray-900">
            {mode === 'edit' ? 'Edit label' : 'Create label'}
          </h2>
          <TouchFeedbackButton
            type="button"
            onClick={onClose}
            disabled={saving}
            ariaLabel="Close"
            className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"
          >
            <X className="h-5 w-5" />
          </TouchFeedbackButton>
        </div>

        <div className="space-y-3 overflow-y-auto px-4 py-3">
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
          )}

          <label className="block">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-gray-500">
              Label name
            </span>
            <input
              type="text"
              value={name}
              maxLength={ACTIVITY_REPORT_LABEL_NAME_MAX}
              disabled={loading || saving}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Morning batch"
              className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm focus:border-green-500 focus:outline-none focus:ring-2 focus:ring-green-500/30"
            />
            <span className="mt-1 block text-right text-[10px] font-medium text-gray-400">
              {Math.min(name.length, ACTIVITY_REPORT_LABEL_NAME_MAX)}/{ACTIVITY_REPORT_LABEL_NAME_MAX}
            </span>
          </label>

          <div className="flex flex-wrap gap-1.5">
            <TouchFeedbackButton
              type="button"
              disabled={loading || saving}
              onClick={() => applyShortcut(shortcuts.allIds)}
              aria-pressed={allActive}
              className={shortcutClass(allActive)}
            >
              All
            </TouchFeedbackButton>
            <TouchFeedbackButton
              type="button"
              disabled={loading || saving}
              onClick={() => applyShortcut(shortcuts.directIds)}
              aria-pressed={directActive}
              className={shortcutClass(directActive)}
            >
              Select all Direct
            </TouchFeedbackButton>
            <TouchFeedbackButton
              type="button"
              disabled={loading || saving}
              onClick={() => applyShortcut(shortcuts.fullIds)}
              aria-pressed={fullActive}
              className={shortcutClass(fullActive)}
            >
              Select all Full
            </TouchFeedbackButton>
            <TouchFeedbackButton
              type="button"
              disabled={loading || saving}
              onClick={() => setSelected(new Set())}
              className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold text-gray-500 hover:border-gray-400"
            >
              Clear
            </TouchFeedbackButton>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                Members
              </span>
              <span className="text-[10px] font-medium text-gray-400">
                {selected.size} selected
              </span>
            </div>
            <input
              type="search"
              value={search}
              disabled={loading || saving}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search members"
              className="mb-2 h-9 w-full rounded-lg border border-gray-200 px-3 text-sm focus:border-green-500 focus:outline-none focus:ring-2 focus:ring-green-500/30"
            />
            <div className="max-h-64 overflow-y-auto rounded-lg border border-gray-200">
              {loading ? (
                <p className="px-3 py-6 text-center text-sm text-gray-400">Loading…</p>
              ) : filteredMembers.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-gray-400">No members found</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {filteredMembers.map((member) => {
                    const id = Number(member.userId);
                    const checked = selected.has(id);
                    return (
                      <li key={id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-green-50/60">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={saving}
                            onChange={() => toggleMember(id)}
                            className="h-4 w-4 rounded border-gray-300 text-green-600 focus:ring-green-500"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-gray-900">
                              {member.memberName}
                              {member.isSelf ? ' (You)' : ''}
                            </span>
                            <span className="block text-[10px] text-gray-400">
                              {member.isDirect ? 'Direct' : 'Full'}
                              {member.level != null ? ` · L${member.level}` : ''}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-4 py-3">
          {mode === 'edit' ? (
            <TouchFeedbackButton
              type="button"
              disabled={saving || loading}
              onClick={requestDelete}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-50"
            >
              Delete
            </TouchFeedbackButton>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <TouchFeedbackButton
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-700"
            >
              Cancel
            </TouchFeedbackButton>
            <TouchFeedbackButton
              type="button"
              disabled={saving || loading}
              onClick={handleSave}
              className="rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save label'}
            </TouchFeedbackButton>
          </div>
        </div>
      </div>
    </div>

    <CustomAlertModal
      isOpen={deleteConfirmOpen}
      onClose={() => setDeleteConfirmOpen(false)}
      title={name.trim() ? `Delete label "${name.trim()}"?` : 'Delete label?'}
      message="Coaches sharing this seat will lose it too."
      type="warning"
      confirmText="Delete"
      cancelText="Cancel"
      onConfirm={confirmDelete}
      onCancel={() => setDeleteConfirmOpen(false)}
    />
    </>
  );
}
