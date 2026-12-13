/**
 * Load Activity Report labels for Home Top-N filters.
 * Gate = feature flag + labels API (same as Activity Report manage access).
 * Members without label access get 403 → empty → no dropdown.
 *
 * Refetches when Activity Report creates/edits/deletes a label so Home
 * keep-alive tiles update without restarting the app.
 */
import { useCallback, useEffect, useState } from 'react';
import { isFlagEnabled } from '../../../config/featureFlags.js';
import {
  ACTIVITY_REPORT_LABELS_UPDATED_EVENT,
  listActivityReportLabels,
} from '../../activity/services/activityReportLabels.api.js';
import {
  ACTIVITY_REPORT_NO_LABEL_VALUE,
  buildActivityReportLabelSelectOptions,
} from '../../activity/domain/activityReportLabels.rules.js';

/**
 * @param {string|null|undefined} [_role] unused — kept for call-site compat
 * @returns {boolean}
 */
export function canUseLeaderboardLabelFilter(_role) {
  return isFlagEnabled('ff.activity-report-labels');
}

/**
 * @param {{ userId?: number|string|null, role?: string|null, enabled?: boolean }} args
 */
export default function useActivityReportLeaderboardLabels({
  userId = null,
  role = null,
  enabled = true,
} = {}) {
  void role;
  const allowed = Boolean(enabled) && canUseLeaderboardLabelFilter();
  const [labels, setLabels] = useState([]);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!allowed || userId == null || userId === '') {
      setLabels([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await listActivityReportLabels(userId);
      setLabels(Array.isArray(data?.labels) ? data.labels : []);
    } catch {
      // No Activity Report label access (typical member) → hide filter.
      setLabels([]);
    } finally {
      setLoading(false);
    }
  }, [allowed, userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!allowed || userId == null || userId === '') return undefined;
    if (typeof window === 'undefined') return undefined;

    const onLabelsUpdated = () => {
      void reload();
    };
    window.addEventListener(ACTIVITY_REPORT_LABELS_UPDATED_EVENT, onLabelsUpdated);
    return () => {
      window.removeEventListener(ACTIVITY_REPORT_LABELS_UPDATED_EVENT, onLabelsUpdated);
    };
  }, [allowed, userId, reload]);

  const options = buildActivityReportLabelSelectOptions(labels);
  // Only show once this viewer has at least one saved label.
  const showFilter = allowed && labels.length > 0;

  return {
    allowed,
    showFilter,
    loading,
    labels,
    options,
    noLabelValue: ACTIVITY_REPORT_NO_LABEL_VALUE,
    reload,
  };
}
