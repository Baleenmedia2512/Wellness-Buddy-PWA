/**
 * Module Performance Monitor use-cases.
 */
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import * as repo from '../data/modulePerformance.repo.js';
import { assertCanViewModulePerformance } from '../domain/permissions/modulePerformance.policy.js';
import {
  MODULE_PERFORMANCE_FLAG,
  buildDurationSummary,
  normalizeListEventsQuery,
  normalizeRecordEventInput,
} from '../domain/modulePerformance.rules.js';

function assertFeature() {
  if (!isEnabled(MODULE_PERFORMANCE_FLAG)) {
    throw new ValidationError(404, 'Feature not enabled');
  }
}

/**
 * POST — record one client latency sample (fire-and-forget friendly).
 */
export async function recordModulePerformanceEvent(body) {
  assertFeature();
  const parsed = normalizeRecordEventInput(body);
  if (!parsed.ok) throw new ValidationError(400, parsed.message);

  // Telemetry must stay soft: accept the sample even if the user row is gone
  // (stale session id). Never 404/500 the camera path over a missing row.
  try {
    const inserted = await repo.insertEvent(parsed.value);
    return {
      httpStatus: 201,
      body: { ok: true, id: inserted.id },
    };
  } catch (err) {
    // Soft-fail so a schema glitch cannot trip the global network error banner.
    return {
      httpStatus: 202,
      body: {
        ok: false,
        message: err?.message ? String(err.message).slice(0, 200) : 'record skipped',
      },
    };
  }
}

/**
 * GET — list latency events for a member (self / downline / admin).
 */
export async function listModulePerformanceEvents(query) {
  assertFeature();
  const parsed = normalizeListEventsQuery(query);
  if (!parsed.ok) throw new ValidationError(400, parsed.message);

  const {
    viewerUserId,
    targetUserId,
    moduleKey,
    actionKey,
    fromIso,
    toIso,
    limit,
  } = parsed.value;

  await assertCanViewModulePerformance(viewerUserId, targetUserId);

  const events = await repo.listEvents({
    targetUserId,
    moduleKey,
    actionKey,
    fromIso,
    toIso,
    limit,
  });

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        events,
        summary: buildDurationSummary(events),
      },
    },
  };
}
