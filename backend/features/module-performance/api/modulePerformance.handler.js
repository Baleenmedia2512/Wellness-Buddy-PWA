/**
 * Module Performance Monitor use-cases.
 */
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { findByUserId } from '../../user/user.repository.js';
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

  const person = await findByUserId(parsed.value.userId, '"UserId"');
  if (!person) throw new ValidationError(404, 'User not found');

  const inserted = await repo.insertEvent(parsed.value);
  return {
    httpStatus: 201,
    body: { ok: true, id: inserted.id },
  };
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
