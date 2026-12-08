/**
 * Load Activity Report labels for Home Top-N filters.
 * Gate = feature flag + labels API (same as Activity Report manage access).
 * Members without label access get 403 → empty → no dropdown.
 */
import { useEffect, useState } from 'react';
import { isFlagEnabled } from '../../../config/featureFlags.js';
import { listActivityReportLabels } from '../../activity/services/activityReportLabels.api.js';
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

  useEffect(() => {
    if (!allowed || userId == null || userId === '') {
      setLabels([]);
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const data = await listActivityReportLabels(userId);
        if (cancelled) return;
        setLabels(Array.isArray(data?.labels) ? data.labels : []);
      } catch {
        // No Activity Report label access (typical member) → hide filter.
        if (!cancelled) setLabels([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [allowed, userId]);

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
  };
}
