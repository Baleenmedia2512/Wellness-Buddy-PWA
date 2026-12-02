/**
 * Shared upline coach approval domain transitions.
 * Reused by both the centralized email Approve/Reject workflow and the legacy
 * OTP validation route so there is zero duplicated team-assignment logic.
 */
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import logger from '../../shared/lib/logger.js';
import { assignLeadSeat, resolveMemberCoachTeamId } from '../../utils/coachTeamSeats.js';

export async function completeUplineCoachApproval({
  requestId = null,
  requesterId,
  uplineCoachId,
} = {}) {
  const db = getMysqlClient();
  const uid = Number(requesterId);
  const cid = Number(uplineCoachId);
  if (!Number.isFinite(uid) || uid <= 0) throw new Error('Invalid requesterId');
  if (!Number.isFinite(cid) || cid <= 0) throw new Error('Invalid uplineCoachId');

  const { data: requesterData, error: requesterError } = await db
    .from('team_table')
    .select('UserName, Email, TeamId, Role')
    .eq('UserId', uid);
  if (requesterError) throw requesterError;

  let requesterTeamId = requesterData?.[0]?.TeamId || null;
  let teamSeat = null;
  if (requesterTeamId) {
    const seatResult = await assignLeadSeat(db, requesterTeamId, uid);
    if (!seatResult.ok) {
      logger.warn('[upline] Lead seat unavailable; clearing TeamId and continuing as member', {
        requesterId: uid,
        teamId: requesterTeamId,
        error: seatResult.error,
      });
      const { error: clearTeamError } = await db
        .from('team_table')
        .update({ TeamId: null })
        .eq('UserId', uid);
      if (clearTeamError) throw clearTeamError;
      requesterTeamId = null;
      teamSeat = null;
    } else {
      teamSeat = seatResult.seat;
    }
  }

  const { data: coachData, error: coachDataError } = await db
    .from('team_table')
    .select('TeamId, CoachTeamId')
    .eq('UserId', cid);
  if (coachDataError) throw coachDataError;

  const coachTeamIdValue = resolveMemberCoachTeamId({
    claimedTeamId: requesterTeamId,
    guide: coachData?.[0] || null,
  });

  const reactivatedAt = nowUtc();
  const { error: statusUpdateError } = await db
    .from('team_table')
    .update({
      CoachId: cid,
      CoachTeamId: coachTeamIdValue,
      Status: 'Active',
      LastActiveAt: reactivatedAt,
    })
    .eq('UserId', uid);
  if (statusUpdateError) throw statusUpdateError;

  if (requestId != null && Number.isFinite(Number(requestId))) {
    await db
      .from('approval_requests_table')
      .update({ Status: 'approved', ProcessedAt: nowUtc() })
      .eq('Id', Number(requestId));
  }

  try {
    const { purgeBcmCardsForActivatedMember } = await import(
      '../body-parameters-card/data/card.repo.js'
    );
    await purgeBcmCardsForActivatedMember(uid);
  } catch (bcmPurgeErr) {
    logger.warn('[upline] BCM card purge after activation failed', {
      userId: uid,
      message: bcmPurgeErr?.message,
    });
  }

  const { data: coachDetails } = await db
    .from('team_table')
    .select('UserName, Email')
    .eq('UserId', cid);

  return {
    memberName: requesterData?.[0]?.UserName || 'Member',
    coach: {
      name: coachDetails?.[0]?.UserName || null,
      email: coachDetails?.[0]?.Email || null,
    },
    teamSeat,
    coachTeamId: coachTeamIdValue || null,
  };
}

export async function rejectUplineCoachApproval({ requestId = null, requesterId = null } = {}) {
  const db = getMysqlClient();
  const processedAt = nowUtc();
  if (requestId != null && Number.isFinite(Number(requestId))) {
    await db
      .from('approval_requests_table')
      .update({ Status: 'rejected', ProcessedAt: processedAt })
      .eq('Id', Number(requestId));
  } else if (requesterId != null && Number.isFinite(Number(requesterId))) {
    await db
      .from('approval_requests_table')
      .update({ Status: 'rejected', ProcessedAt: processedAt })
      .eq('RequesterId', Number(requesterId))
      .eq('Status', 'pending');
  }
}
