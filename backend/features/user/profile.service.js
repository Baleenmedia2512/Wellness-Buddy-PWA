/**
 * profile.service.js — User feature: profile read/update + lifecycle ops.
 *
 * Owns: GET/UPDATE profile, snooze-profile-pic, delete-account.
 * Preserves response shapes byte-identical to the legacy handlers.
 */
import { cache, cacheKeys, invalidateUserAvatarCache } from '../../utils/cache.js';
import { clearUserProfileCache } from './profileCache.js';
import logger from '../../shared/lib/logger.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { nowUtc, addUtcDays, utcInstantToLegacyIstWallStorage, IANA_IST } from '../../shared/lib/datetime/index.js';
import { VALID_DIETS, VALID_GOAL_MODES } from './user.validators.js';
import { resolveBmrForDisplay, isValidWeightKg, computeKatchMcArdleBmr } from '../../utils/bmrCalculations.js';
import {
  buildTdeeBreakdown,
  isValidPhysicalActivityLevel,
  resolveCalorieTargetFromProfile,
} from '../../utils/tdeeCalculations.js';
import * as repo from './user.repository.js';
import {
  hasValidProfileName,
  hasValidBodyFatPercent,
  hasValidBodyFatSource,
  isProfileComplete,
} from './domain/profileCompleteness.js';
import {
  isBcmProfileReviewedRecorded,
  shouldPersistBcmProfileReviewed,
} from './domain/bcmProfileReview.rules.js';
import { buildProfileCardSyncPayload } from '../body-parameters-card/domain/sync.rules.js';
import { computeBmiFromHeightWeight } from '../body-parameters-card/domain/card.rules.js';
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { resolveLeadSeatForUser } from '../../utils/coachTeamSeats.js';
import { syncProfileCommunityIdToTeamAssignment } from './communityIdTeamAssignment.service.js';
import { buildTeamFieldsFromProfileCommunityId } from './domain/communityIdTeamAssignment.rules.js';
import { deriveWeightGoalMode } from '../../utils/weightValidation.js';
import { resolveProfileTimezone } from './domain/profileTimezone.js';
import { mapTeamRowToProfileBodyMetrics, mergeProfileBodyMetrics, mapCardToProfileBodyMetrics } from './domain/profileBodyMetrics.rules.js';
import { ageFromDateOfBirth } from './domain/dateOfBirth.rules.js';
import { mapTeamRecoveredHealthIssues } from './domain/recoveredHealthIssues.rules.js';
import {
  hasTransformationPhotoUpdates,
  mapTransformationPhotosForClient,
  shouldPreferTransformationR2Urls,
} from './domain/transformationPhotos.rules.js';
import { findLatestLinkedBodyMetricsCard } from '../body-parameters-card/data/card.repo.js';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { isConsentRecorded } from '../auth/domain/consent.rules.js';
import { resolveSponsorAndIdealCoach } from '../../utils/sponsorCoachResolution.js';
import * as weightRepo from '../weight/weight.repository.js';
import { resolveMarathonWeightComparison } from '../marathon/domain/marathonWeightComparison.service.js';
import { persistAvatarKey, avatarUrlForKey, r2AvatarsEnabled } from './avatar-storage.service.js';
import { isMileswebStorageEnabled } from '../../shared/lib/milesweb/config.js';
import {
  resolveIncomingAvatarDataUri,
  shouldSkipProfileImageBase64,
} from './domain/profileImageWrite.rules.js';
import {
  persistTransformationPhotosR2Orphan,
  transformationPhotoUrlForKey,
} from './transformation-photo-storage.service.js';
import { isHttpsImageUrl } from '../../shared/lib/images/dataUri.js';
import { getPublicPendingCommunityIdRequest, getCommunityIdLeadPair } from './communityIdApproval.service.js';
import { findUserIdentity as findCommunityApproverIdentity } from './communityIdApproval.repository.js';
import {
  COMMUNITY_ID_OTP_FLAG,
  shouldDeferCommunityIdToOtpFlow,
} from './domain/communityIdApproval.rules.js';
import {
  HEIGHT_CHANGE_OTP_FLAG,
  shouldDeferHeightChangeToOtp,
} from './domain/heightChange.rules.js';
import { getWorkingPhysicalCentre } from '../nutrition-centers/workingPhysicalCentre.service.js';
import { normalizeEventProfilePrefs } from './domain/eventProfilePrefs.rules.js';
import {
  defaultHerbalifeJoinedOn,
  herbalifeDateToSql,
  normalizeProfileIntroPatch,
} from './domain/profileIntro.rules.js';
import {
  COMMUNITY_POSITION_OTP_FLAG,
  DEFAULT_COMMUNITY_POSITION_CODE,
  hasVerifiedCommunityIdValue,
  shouldDeferCommunityPositionToOtp,
  validateCommunityPositionChange,
} from './domain/communityPosition.rules.js';
import {
  describeCommunityPosition,
  getPublicPendingCommunityPositionRequest,
} from './communityPosition.service.js';
import {
  PROFILE_CHANGE_OTP_FLAG,
  classifyProfileGatedChanges,
  existingSnapshotFromUser,
  extractGatedIncoming,
  isUnifiedProfileChangeOtpActive,
  stripGatedChangesFromInput,
} from './domain/profileChange.rules.js';
import {
  parseInitialWeightKg,
  resolveEffectiveInitialWeight,
  validateInitialWeightKg,
} from './domain/initialWeight.rules.js';

const notFound = () => ({ httpStatus: 404, body: { success: false, message: 'User not found' } });

/**
 * Display Initial Weight: coach-approved override wins; else weight at join / oldest log.
 * @param {number} userId
 * @param {string|null|undefined} herbalifeJoinedOn
 * @returns {Promise<{ weightKg: number|null, date: unknown }>}
 */
export async function loadEffectiveInitialWeightForGating(userId, herbalifeJoinedOn = null) {
  return loadEffectiveInitialWeight(userId, herbalifeJoinedOn);
}

async function loadEffectiveInitialWeight(userId, herbalifeJoinedOn = null) {
  const [overrideKg, initialWeightRow] = await Promise.all([
    repo.getInitialWeightOverrideKg(userId),
    repo.getInitialWeight(userId),
  ]);
  let computedKg = initialWeightRow?.Weight != null ? parseFloat(initialWeightRow.Weight) : null;
  let computedDate = initialWeightRow?.CreatedAt || null;

  const communityJoinDate = herbalifeDateToSql(herbalifeJoinedOn);
  if (communityJoinDate) {
    try {
      const joinedWeight = await repo.getWeightAtCommunityJoin(userId, communityJoinDate);
      if (joinedWeight?.weightKg != null) {
        computedKg = joinedWeight.weightKg;
        computedDate = joinedWeight.date;
      }
    } catch (err) {
      logger.warn('[profile] community join weight lookup failed', {
        userId,
        message: err?.message,
      });
    }
  }

  const resolved = resolveEffectiveInitialWeight({
    overrideKg,
    computedKg,
    computedDate,
  });
  return {
    weightKg: resolved.weightKg,
    date: resolved.date,
  };
}

/** Drop both email- and userId-keyed profile caches (clients often GET by userId). */
function clearProfileCaches({ email, userId } = {}) {
  clearUserProfileCache({ email, userId });
}

export async function getProfile({ email, userId = null, appVersion = null, bypassCache = false }) {
  const preferTransformR2 = shouldPreferTransformationR2Urls({ appVersion });
  const cacheKeyBase = email
    ? cacheKeys.userProfile(String(email || '').toLowerCase())
    : cacheKeys.userProfile(`id:${userId}`);
  const cacheKey = `${cacheKeyBase}:tp-${preferTransformR2 ? 'r2' : 'legacy'}`;
  if (!bypassCache) {
    try {
      const cached = cache.get(cacheKey);
      if (cached) return cached;
    } catch { /* non-fatal */ }
  }

  const user = userId
    ? await repo.getProfileByUserId(userId)
    : await repo.getProfile(email);
  if (!user) return notFound();

  const [latestWeight, latestBodyMetricsCard, sponsorIdeal, latestWeightBodyFatResolved, teamCodeFields, bcmReviewFields] = await Promise.all([
    repo.getLatestWeight(user.UserId),
    findLatestLinkedBodyMetricsCard(user.UserId),
    resolveSponsorAndIdealCoach(user.UserId, { viewerUserId: user.UserId }),
    repo.getLatestWeightBodyFat(user.UserId),
    repo.getTeamCodeFields(user.UserId),
    repo.getBcmReviewFields(user.UserId),
  ]);
  const entryUser = bcmReviewFields?.EntryUser ?? user.EntryUser ?? null;
  const bcmProfileReviewed = isBcmProfileReviewedRecorded(
    bcmReviewFields?.BcmProfileReviewedAt,
  );
  const leadSeat = await resolveLeadSeatForUser(
    getMysqlClient(),
    user.UserId,
    user.CommunityId || teamCodeFields?.TeamId || null,
  );
  const teamId = teamCodeFields?.TeamId || leadSeat.teamId || null;
  const coachTeamId = teamCodeFields?.CoachTeamId || null;
  const teamSeat = leadSeat.seat || null;
  const canClaimTeamCode = !!user.CoachId && !teamId && !teamSeat;
  const cardMetrics = mapCardToProfileBodyMetrics(latestBodyMetricsCard);
  const teamMetrics = mapTeamRowToProfileBodyMetrics(user);
  try {
    const dobIso = await repo.getDateOfBirth(user.UserId);
    if (dobIso) {
      teamMetrics.dateOfBirth = dobIso;
      const derivedAge = ageFromDateOfBirth(dobIso);
      if (derivedAge != null) teamMetrics.age = derivedAge;
    }
  } catch (err) {
    logger.warn('[profile] DateOfBirth lookup failed', {
      userId: user.UserId,
      message: err?.message,
    });
  }
  const cardHeight = latestBodyMetricsCard?.height_cm != null
    ? parseFloat(latestBodyMetricsCard.height_cm)
    : null;
  const parsedTeamHeight = user.Height != null && user.Height !== ''
    ? parseFloat(user.Height)
    : NaN;
  const height = Number.isFinite(parsedTeamHeight) && parsedTeamHeight > 0
    ? parsedTeamHeight
    : (Number.isFinite(cardHeight) ? cardHeight : null);
  const weightFromRecord = latestWeight?.Weight != null && latestWeight.Weight !== ''
    ? parseFloat(latestWeight.Weight)
    : NaN;
  const cardWeight = latestBodyMetricsCard?.weight_kg != null
    ? parseFloat(latestBodyMetricsCard.weight_kg)
    : null;
  const latestWeightKg = Number.isFinite(weightFromRecord) && weightFromRecord > 0
    ? weightFromRecord
    : (Number.isFinite(cardWeight) ? cardWeight : null);
  const latestWeightBodyFat = hasValidBodyFatPercent(latestWeightBodyFatResolved)
    ? latestWeightBodyFatResolved
    : (latestWeight?.BodyFat != null ? parseFloat(latestWeight.BodyFat) : null);
  const resolvedWeightBodyFat = hasValidBodyFatPercent(latestWeightBodyFat) ? latestWeightBodyFat : null;
  const weightBmi = latestWeight?.Bmi != null ? parseFloat(latestWeight.Bmi) : null;
  const bodyMetrics = mergeProfileBodyMetrics({
    cardMetrics,
    teamMetrics,
    weightFatPercent: resolvedWeightBodyFat,
    weightBmi: Number.isFinite(weightBmi) ? weightBmi : null,
  });
  const derivedGoalMode = deriveWeightGoalMode({ heightCm: height, currentWeightKg: latestWeightKg });
  const dietType = user.DietType || null;
  const phoneNumber = user.PhoneNumber || null;
  const bodyGender = bodyMetrics?.gender;
  const gender = user.Gender
    || (bodyGender === 'Male' || bodyGender === 'Female' ? bodyGender : null)
    || null;
  let avatarUrl = (r2AvatarsEnabled() && user.ProfileImageKey)
    ? avatarUrlForKey(user.ProfileImageKey)
    : null;
  if (!avatarUrl && user.ProfileImageKey) {
    try {
      const { isMileswebStorageEnabled } = await import('../../shared/lib/milesweb/config.js');
      if (isMileswebStorageEnabled()) {
        const { resolveStoredImageUrl } = await import('../../shared/lib/milesweb/storedImage.js');
        const { isMileswebServedUrl } = await import('../../shared/lib/milesweb/objectKey.js');
        const stored = await resolveStoredImageUrl(user.ProfileImageKey);
        if (isMileswebServedUrl(stored)) avatarUrl = stored;
      }
    } catch (err) {
      logger.warn('[profile] avatar file lookup skipped', {
        message: err?.message || String(err),
      });
    }
  }
  const profileImage = avatarUrl
    || (isHttpsImageUrl(user.ProfileImage) ? user.ProfileImage : null);
  const resolvedBodyFatForBmr = hasValidBodyFatPercent(resolvedWeightBodyFat)
    ? resolvedWeightBodyFat
    : (bodyMetrics?.fatPercent ?? null);
  const latestBmr = resolveBmrForDisplay({
    storedBmr: user.Bmr,
    weightKg: latestWeightKg,
    bodyFatPercent: resolvedBodyFatForBmr,
    cardWeightKg: latestBodyMetricsCard?.weight_kg,
    cardFatPercent: latestBodyMetricsCard?.fat_percent,
    cardBmr: latestBodyMetricsCard?.bmr,
  });
  const resolvedProfileBodyFat = hasValidBodyFatPercent(bodyMetrics?.fatPercent)
    ? Number(bodyMetrics.fatPercent)
    : resolvedWeightBodyFat;
  const needsBodyFat = !hasValidBodyFatSource({
    latestWeightBodyFat: resolvedWeightBodyFat,
    bodyMetrics,
    bodyFat: resolvedProfileBodyFat,
  });
  const physicalActivityLevel = user.PhysicalActivityLevel || null;
  const calorieTarget = resolveCalorieTargetFromProfile({
    bmr: latestBmr,
    physicalActivityLevel,
  });

  let communityIdRequest = null;
  let communityIdPair = null;
  let sponsorEmail = null;
  try {
    communityIdRequest = await getPublicPendingCommunityIdRequest(user.UserId);
  } catch (err) {
    logger.warn('[profile] pending Community ID lookup failed', {
      userId: user.UserId,
      message: err?.message,
    });
  }
  if (teamSeat && teamId) {
    try {
      communityIdPair = await getCommunityIdLeadPair(teamId);
    } catch (err) {
      logger.warn('[profile] Community ID pair lookup failed', {
        userId: user.UserId,
        message: err?.message,
      });
    }
  }
  // Sponsor email for Community ID OTP banner (name + email).
  sponsorEmail = String(communityIdRequest?.approverEmail || '').trim() || null;
  if ((!sponsorEmail || !sponsorEmail.includes('@')) && user.CoachId) {
    try {
      const coach = await findCommunityApproverIdentity(user.CoachId);
      const email = String(coach?.Email || '').trim();
      if (email.includes('@')) {
        sponsorEmail = email;
        if (communityIdRequest && !communityIdRequest.approverEmail) {
          communityIdRequest = { ...communityIdRequest, approverEmail: email };
        }
      }
    } catch (err) {
      logger.warn('[profile] sponsor email lookup failed', {
        userId: user.UserId,
        message: err?.message,
      });
    }
  }
  const tdeeBreakdown = buildTdeeBreakdown({ bmr: latestBmr, physicalActivityLevel });
  const sponsorName = sponsorIdeal.sponsorName || null;
  // Backward-compatible alias: coachName remains the direct parent (sponsor).
  const coachName = sponsorName;
  const profileTimezone = resolveProfileTimezone(user.timezone_iana);
  const marathonWeightComparison = await resolveMarathonWeightComparison({
    userId: user.UserId,
    timezoneIana: profileTimezone,
  });

  let workingPhysicalCentre = { id: null, name: null, options: [] };
  try {
    const preferredCentreId = await repo.getWorkingPhysicalCentrePreference(user.UserId);
    workingPhysicalCentre = await getWorkingPhysicalCentre(user.UserId, preferredCentreId);
  } catch (err) {
    logger.warn('[profile] working physical centre lookup failed', {
      userId: user.UserId,
      message: err?.message,
    });
  }

  let eventProfilePrefs = {
    eventTranslation: null,
    eventYourCity: null,
    eventLevel: null,
  };
  try {
    eventProfilePrefs = await repo.getEventProfilePreferences(user.UserId);
  } catch (err) {
    logger.warn('[profile] event profile prefs lookup failed', {
      userId: user.UserId,
      message: err?.message,
    });
  }

  const effectiveEventLevel = eventProfilePrefs.eventLevel || DEFAULT_COMMUNITY_POSITION_CODE;
  let communityPosition = null;
  let communityPositionRequest = null;
  try {
    const rawLevel = eventProfilePrefs.eventLevel;
    const resolvedLevel = (rawLevel && String(rawLevel).trim()) || 'GUEST';
    communityPosition = await describeCommunityPosition(resolvedLevel);
    communityPositionRequest = await getPublicPendingCommunityPositionRequest(user.UserId);
  } catch (err) {
    logger.warn('[profile] community position lookup failed', {
      userId: user.UserId,
      message: err?.message,
    });
  }

  let profileIntro = {
    professionalTitle: '',
    instagram: '',
    youtube: '',
    linkedin: '',
    herbalifeJoinedOn: '',
    aboutMe: '',
    qualification: '',
    languages: [],
  };
  try {
    profileIntro = await repo.getProfileIntro(user.UserId);
  } catch (err) {
    logger.warn('[profile] profile intro lookup failed', {
      userId: user.UserId,
      message: err?.message,
    });
  }

  let entryDateTime = user.EntryDateTime || null;
  if (!entryDateTime) {
    try {
      const entryRow = await repo.findByUserId(user.UserId, '"EntryDateTime"');
      entryDateTime = entryRow?.EntryDateTime || null;
    } catch (err) {
      logger.warn('[profile] EntryDateTime lookup failed', {
        userId: user.UserId,
        message: err?.message,
      });
    }
  }
  const herbalifeJoinedOnDefault = defaultHerbalifeJoinedOn({
    stored: profileIntro?.herbalifeJoinedOn,
    entryDateTime,
  });

  const effectiveInitial = await loadEffectiveInitialWeight(
    user.UserId,
    profileIntro?.herbalifeJoinedOn,
  );
  const initialWeightKg = effectiveInitial.weightKg;
  const initialWeightDate = effectiveInitial.date;

  // Onboarding identity uses team_table.UserName only. A BCM card name must
  // not skip the name gate for users who still have a placeholder login name.
  const persistedUserName = user.UserName;
  const nameComplete = hasValidProfileName(persistedUserName, {
    email: user.Email,
    phoneNumber,
  });
  const resolvedUserName = persistedUserName;

  let resolveTransformUrl = transformationPhotoUrlForKey;
  if (preferTransformR2) {
    try {
      const { isMileswebStorageEnabled } = await import('../../shared/lib/milesweb/config.js');
      if (isMileswebStorageEnabled()) {
        const { resolveTransformationPhotoUrls } = await import('./transformation-photo-storage.service.js');
        resolveTransformUrl = await resolveTransformationPhotoUrls(user.transformation_photos);
      }
    } catch (err) {
      logger.warn('[profile] transformation photo url lookup skipped', {
        message: err?.message || String(err),
      });
    }
  }

  const result = {
    httpStatus: 200,
    body: {
      success: true,
      data: {
        userId: user.UserId,
        userName: resolvedUserName,
        email: user.Email,
        height, dietType, phoneNumber, gender,
        weightGoalMode: derivedGoalMode || user.WeightGoalMode || 'loss',
        weightGoalModeAuto: derivedGoalMode != null,
        profileComplete: isProfileComplete({
          height,
          dietType,
          phoneNumber,
          userName: resolvedUserName,
          email: user.Email,
          gender,
          bodyMetrics,
          profileImage,
          latestWeightBodyFat: resolvedWeightBodyFat,
          bodyFat: resolvedProfileBodyFat,
          bodyFatRequired: true,
        }),
        needsName: !nameComplete,
        needsBodyFat,
        // Still prompt to confirm weight when only BCM card has it (no weight row yet).
        needsCurrentWeight: !Number.isFinite(weightFromRecord) || weightFromRecord <= 0,
        profileImage,
        avatarUrl,
        coachId: user.CoachId || null,
        coachName,
        sponsorName,
        sponsorEmail,
        idealCoachId: sponsorIdeal.idealCoachId || null,
        idealCoachName: sponsorIdeal.idealCoachName || null,
        teamId,
        coachTeamId,
        teamSeat,
        canClaimTeamCode,
        profilePicSnooze: user.profile_pic_snooze || null,
        latestWeight: latestWeightKg,
        initialWeight: Number.isFinite(initialWeightKg) ? initialWeightKg : null,
        initialWeightDate: initialWeightDate || null,
        latestWeightBodyFat: resolvedWeightBodyFat,
        bodyFat: resolvedProfileBodyFat,
        latestBmr,
        physicalActivityLevel,
        communityId: user.CommunityId ?? null,
        workingPhysicalCentre,
        eventTranslation: eventProfilePrefs.eventTranslation,
        eventYourCity: eventProfilePrefs.eventYourCity,
        eventLevel: (eventProfilePrefs.eventLevel && String(eventProfilePrefs.eventLevel).trim()) || 'GUEST',
        ...profileIntro,
        herbalifeJoinedOnDefault,
        communityPosition,
        communityPositionRequest,
        communityIdRequest: communityIdRequest || null,
        communityIdPair: communityIdPair || null,
        timezone: profileTimezone,
        consentAccepted: isConsentRecorded(user),
        consentRequired: isEnabled('ff.consent-gate') && !isConsentRecorded(user),
        consentVersion: user.ConsentVersion || null,
        calorieTarget,
        tdeeBreakdown,
        weightRecordDate: latestWeight?.CreatedAt || null,
        marathonWeightComparison,
        bodyMetrics,
        dateOfBirth: bodyMetrics?.dateOfBirth || null,
        recoveredHealthIssues: mapTeamRecoveredHealthIssues(user.recovered_health_issues),
        transformationPhotos: mapTransformationPhotosForClient(user.transformation_photos, {
          preferR2: preferTransformR2,
          resolveR2Url: resolveTransformUrl,
        }),
        // Phone lead created from coach BCM — Complete Profile should open once for review.
        isBcmLead: String(entryUser || '') === 'Body Parameters Card'
          || Boolean(latestBodyMetricsCard?.id),
        // Server-side; survives APK reinstall (localStorage bcmProfileReviewed_* is cache only).
        bcmProfileReviewed,
      },
    },
  };

  // Short TTL — profile is also cached client-side; update path already deletes this key
  try { cache.set(cacheKey, result, 60_000); } catch { /* non-fatal */ }
  return result;
}

function buildProfileUpdate({
  name, height, dietType, phoneNumber, profileImage, gender, weightGoalMode, physicalActivityLevel, communityId, timezoneIana,
  age, dateOfBirth, visceralFat, bodyAge, chestCm, waistCm, hipCm, recoveredHealthIssues,
  transformationPhotos, existingTransformationPhotos,
  initialWeight = undefined,
  skipProfileImageBase64 = false,
}) {
  const updateData = {};
  let cleanedPhoneNumber;
  let avatarDataUri = null;
  if (name != null) updateData.UserName = name;
  if (height != null) updateData.Height = parseFloat(height);
  if (initialWeight !== undefined) {
    const kg = parseInitialWeightKg(initialWeight);
    if (kg != null) updateData.InitialWeightKg = kg;
  }
  if (dietType != null && VALID_DIETS.includes(dietType)) updateData.DietType = dietType;
  if (gender != null && ['Male', 'Female'].includes(gender)) {
    updateData.Gender = gender;
  }
  if (weightGoalMode != null && VALID_GOAL_MODES.includes(weightGoalMode)) {
    updateData.WeightGoalMode = weightGoalMode;
  }
  if (physicalActivityLevel != null && isValidPhysicalActivityLevel(physicalActivityLevel)) {
    updateData.PhysicalActivityLevel = physicalActivityLevel;
  }
  if (communityId !== undefined) updateData.CommunityId = communityId;
  if (timezoneIana !== undefined) updateData.timezone_iana = timezoneIana;
  if (phoneNumber != null && String(phoneNumber).trim() !== '') {
    const cleaned = String(phoneNumber).trim().replace(/[\s\-()]/g, '');
    if (/^\+?[0-9]{10,15}$/.test(cleaned)) { updateData.PhoneNumber = cleaned; cleanedPhoneNumber = cleaned; }
  }

  // Only an explicit profileImage may update the profile avatar.
  // Transformation photos are saved independently.
  const avatarIncoming = resolveIncomingAvatarDataUri({
    profileImage,
  });

  if (avatarIncoming) {
    if (skipProfileImageBase64) {
      // 3.5.1+: R2 avatar only — do not write multi-MB ProfileImage base64.
      avatarDataUri = avatarIncoming;
      updateData.profile_pic_snooze = null;
    } else {
      updateData.ProfileImage = avatarIncoming;
      updateData.profile_pic_snooze = null;
    }
  }
  if (age !== undefined) updateData.Age = age;
  if (dateOfBirth !== undefined) updateData.DateOfBirth = dateOfBirth || null;
  if (visceralFat !== undefined) updateData.VisceralFat = visceralFat;
  if (bodyAge !== undefined) updateData.BodyAge = bodyAge;
  if (chestCm !== undefined) updateData.ChestCm = chestCm;
  if (waistCm !== undefined) updateData.WaistCm = waistCm;
  if (hipCm !== undefined) updateData.HipCm = hipCm;
  if (recoveredHealthIssues !== undefined) {
    updateData.recovered_health_issues = Array.isArray(recoveredHealthIssues)
      ? recoveredHealthIssues
      : [];
  }
  // transformation_photos handled separately (R2 keys + orphan slots) — not in updateData.
  void existingTransformationPhotos;
  return { updateData, cleanedPhoneNumber, avatarDataUri };
}

async function persistAvatarWithFallback(
  userId,
  avatarSource,
  { skipProfileImageBase64 = false, hasProfileImageColumnWrite = false } = {},
) {
  const savedKey = await persistAvatarKey(userId, avatarSource, {
    clearProfileImage: skipProfileImageBase64,
  });
  if (!savedKey && skipProfileImageBase64 && !hasProfileImageColumnWrite) {
    try {
      await repo.updateUserById(userId, { ProfileImage: avatarSource });
      logger.warn('[profile/update] avatar key persist skipped; saved ProfileImage fallback', { userId });
    } catch (fallbackErr) {
      logger.warn('[profile/update] ProfileImage fallback write failed', {
        userId,
        message: fallbackErr?.message || String(fallbackErr),
      });
    }
  }
  try {
    invalidateUserAvatarCache(userId);
  } catch { /* non-fatal */ }
}

function verifySaved(verifyRow, { cleanedPhoneNumber, height, dietType, gender, updateData, communityId, timezoneIana }) {
  if (cleanedPhoneNumber && verifyRow.PhoneNumber !== cleanedPhoneNumber) {
    throw new Error('Phone number was not saved. Please try again.');
  }
  if (height != null) {
    const reqH = parseFloat(height);
    const savedH = verifyRow.Height ? parseFloat(verifyRow.Height) : null;
    if (!Number.isNaN(reqH) && savedH !== reqH) throw new Error('Height was not saved. Please try again.');
  }
  if (dietType != null && updateData.DietType && verifyRow.DietType !== updateData.DietType) {
    throw new Error('Diet preference was not saved. Please try again.');
  }
  if (gender != null && updateData.Gender && verifyRow.Gender !== updateData.Gender) {
    throw new Error('Gender was not saved. Please try again.');
  }
  if (communityId !== undefined) {
    const expected = updateData.CommunityId ?? null;
    const saved = verifyRow.CommunityId ?? null;
    if (saved !== expected) throw new Error('Community ID was not saved. Please try again.');
  }
  if (timezoneIana !== undefined) {
    const expected = updateData.timezone_iana;
    const saved = verifyRow.timezone_iana ?? null;
    if (saved !== expected) throw new Error('Timezone was not saved. Please try again.');
  }
}

/** True when the client only sent identity + photos (onboarding transform save). */
function isPhotoOnlyProfileUpdate(input) {
  if (!input || typeof input !== 'object') return false;
  const keys = [
    'name', 'height', 'bmr', 'dietType', 'phoneNumber', 'gender',
    'weightGoalMode', 'physicalActivityLevel', 'communityId', 'timezoneIana',
    'bodyFat', 'currentWeight', 'age', 'dateOfBirth', 'visceralFat', 'bodyAge',
    'chestCm', 'waistCm', 'hipCm', 'recoveredHealthIssues',
  ];
  return keys.every((key) => input[key] === undefined || input[key] === null);
}

export async function updateProfile(input) {
  let {
    email, userId: inputUserId, name, height, bmr, dietType, profileImage, phoneNumber, gender,
    weightGoalMode, physicalActivityLevel, communityId, timezoneIana, bodyFat,
    currentWeight, transformationPhotos, bcmProfileReviewed = undefined,
    workingPhysicalCentreId = undefined,
    eventTranslation = undefined,
    eventYourCity = undefined,
    eventLevel = undefined,
    profileIntro = undefined,
    recoveredHealthIssues = undefined,
    initialWeight = undefined,
    appVersion = null,
    skipOtp = false,
  } = input;

  const unifiedProfileChange = isUnifiedProfileChangeOtpActive({
    flagEnabled: isEnabled(PROFILE_CHANGE_OTP_FLAG),
    appVersion,
  });

  // Legacy per-field OTP defer — skipped when unified Save OTP is active (3.5.8+).
  const deferCommunityId = !skipOtp && !unifiedProfileChange && shouldDeferCommunityIdToOtpFlow({
    flagEnabled: isEnabled(COMMUNITY_ID_OTP_FLAG),
    appVersion,
  });
  let appliedCommunityId = deferCommunityId ? undefined : communityId;
  const deferCommunityPosition = !skipOtp && !unifiedProfileChange && shouldDeferCommunityPositionToOtp({
    flagEnabled: isEnabled(COMMUNITY_POSITION_OTP_FLAG),
    appVersion,
  });
  let appliedEventLevel = deferCommunityPosition ? undefined : eventLevel;

  logger.info('[profile/update] incoming request', {
    email: email || null,
    userId: inputUserId || null,
    receivedCommunityId: communityId !== undefined,
    deferredCommunityIdOtp: deferCommunityId,
    deferredCommunityPositionOtp: deferCommunityPosition,
    unifiedProfileChange,
    receivedBodyFat: bodyFat !== undefined,
    receivedCurrentWeight: currentWeight !== undefined,
  });
  if (communityId !== undefined) {
    logger.info('[profile/update] CommunityId validation result', {
      email: email || null,
      userId: inputUserId || null,
      valid: true,
      communityId: communityId ?? null,
    });
  }

  let user;
  // Do not SELECT AvatarKey here — many environments lack the R2 column.
  // recovered_health_issues / event / transformation cols are additive with fallbacks.
  const photoCols = '"UserId", "Email", "PhoneNumber", "Height", "CommunityId", "EventLevel", "EventTranslation", "ProfileImage", recovered_health_issues, transformation_photos';
  const colsNoTransform = '"UserId", "Email", "PhoneNumber", "Height", "CommunityId", "EventLevel", "EventTranslation", "ProfileImage", recovered_health_issues';
  const colsMinimal = '"UserId", "Email", "PhoneNumber", "Height", "CommunityId", "ProfileImage"';
  try {
    // Prefer userId when present (matches GET profile). Email alone is for
    // legacy clients; email+userId used to resolve the wrong account and drop Fat %.
    if (inputUserId) {
      user = await repo.findByUserId(inputUserId, photoCols);
    } else if (email) {
      user = await repo.findByEmail(email, photoCols);
    }
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (!/transformation_photos|recovered_health_issues|EventLevel|EventTranslation/i.test(msg)) throw err;
    try {
      if (inputUserId) {
        user = await repo.findByUserId(inputUserId, colsNoTransform);
      } else if (email) {
        user = await repo.findByEmail(email, colsNoTransform);
      }
    } catch (err2) {
      const msg2 = String(err2?.message || err2 || '');
      if (!/recovered_health_issues|EventLevel|EventTranslation/i.test(msg2)) throw err2;
      if (inputUserId) {
        user = await repo.findByUserId(inputUserId, colsMinimal);
      } else if (email) {
        user = await repo.findByEmail(email, colsMinimal);
      }
    }
  }
  if (!user) return notFound();
  const userId = user.UserId;
  const accountEmail = email || user.Email || null;

  if (eventLevel !== undefined && !deferCommunityPosition) {
    let teamCodeFields = null;
    try {
      teamCodeFields = await repo.getTeamCodeFields(userId);
    } catch {
      teamCodeFields = null;
    }
    let leadSeat = null;
    try {
      leadSeat = await resolveLeadSeatForUser(
        getMysqlClient(),
        userId,
        user.CommunityId || teamCodeFields?.TeamId || null,
      );
    } catch {
      leadSeat = null;
    }
    // Prefer the Community ID being saved in this same request (coach-approved
    // first fill / change). Old ID first blocked co-applying position + new ID.
    const communityIdForPosition = (
      appliedCommunityId !== undefined
      && appliedCommunityId != null
      && String(appliedCommunityId).trim() !== ''
    )
      ? appliedCommunityId
      : user.CommunityId;
    const hasVerifiedCommunityId = hasVerifiedCommunityIdValue({
      teamSeat: leadSeat?.seat,
      communityId: communityIdForPosition,
      teamId: teamCodeFields?.TeamId,
    });
    const positionCheck = validateCommunityPositionChange({
      existingCode: user.EventLevel,
      requestedCode: eventLevel,
      hasVerifiedCommunityId,
    });
    if (!positionCheck.ok) {
      throw new ValidationError(400, positionCheck.message);
    }
  }

  // Initial weight edits require unified Save coach approval (or skipOtp after approve).
  // Older clients that somehow send the key without the unified path are ignored.
  let appliedInitialWeight = undefined;
  if (initialWeight !== undefined) {
    const check = validateInitialWeightKg(initialWeight);
    if (!check.valid) {
      throw new ValidationError(400, check.message);
    }
    if (unifiedProfileChange || skipOtp) {
      appliedInitialWeight = check.value;
    } else {
      logger.info('[profile/update] ignored initialWeight without unified coach approval path', {
        userId,
        appVersion: appVersion || null,
      });
    }
  }

  let deferredGatedChangeKeys = [];
  if (unifiedProfileChange && !skipOtp) {
    let existingIntro = {};
    try {
      existingIntro = await repo.getProfileIntro(userId);
    } catch {
      existingIntro = {};
    }
    const existingInitial = await loadEffectiveInitialWeight(
      userId,
      existingIntro?.herbalifeJoinedOn ?? profileIntro?.herbalifeJoinedOn,
    );
    const existing = existingSnapshotFromUser(user, {
      profileIntro: existingIntro,
      hasProfileImage: Boolean(user.ProfileImage),
      initialWeight: existingInitial.weightKg,
    });
    const incoming = extractGatedIncoming({
      phoneNumber,
      height,
      recoveredHealthIssues,
      communityId,
      eventLevel,
      eventTranslation,
      profileIntro,
      profileImage,
      professionalTitle: profileIntro?.professionalTitle,
      herbalifeJoinedOn: profileIntro?.herbalifeJoinedOn,
      aboutMe: profileIntro?.aboutMe,
      qualification: profileIntro?.qualification,
      initialWeight: appliedInitialWeight,
    });
    // While-entering / first fills save immediately on this POST.
    // Profile UI still batches first fills + later changes into coach approval
    // (request-otp). Only locked-field *changes* are stripped here.
    const classified = classifyProfileGatedChanges({
      existing,
      incoming,
      requireOtpForFirstFill: false,
    });
    deferredGatedChangeKeys = classified.changedKeys;
    if (classified.needsOtp) {
      const stripped = stripGatedChangesFromInput({
        phoneNumber,
        height,
        recoveredHealthIssues,
        communityId,
        eventLevel,
        eventTranslation,
        profileIntro,
        profileImage,
        professionalTitle: profileIntro?.professionalTitle,
        herbalifeJoinedOn: profileIntro?.herbalifeJoinedOn,
        aboutMe: profileIntro?.aboutMe,
        qualification: profileIntro?.qualification,
        initialWeight: appliedInitialWeight,
      }, classified.changedKeys);
      phoneNumber = stripped.phoneNumber;
      height = stripped.height;
      recoveredHealthIssues = stripped.recoveredHealthIssues;
      communityId = stripped.communityId;
      appliedCommunityId = stripped.communityId;
      eventLevel = stripped.eventLevel;
      appliedEventLevel = stripped.eventLevel;
      eventTranslation = stripped.eventTranslation;
      profileIntro = stripped.profileIntro;
      profileImage = stripped.profileImage;
      appliedInitialWeight = stripped.initialWeight;
      logger.info('[profile/update] deferred gated profile changes to unified OTP', {
        userId,
        changedKeys: classified.changedKeys,
      });
    } else {
      appliedCommunityId = communityId;
      appliedEventLevel = eventLevel;
    }
  }

  const deferHeight = !unifiedProfileChange && shouldDeferHeightChangeToOtp({
    flagEnabled: isEnabled(HEIGHT_CHANGE_OTP_FLAG),
    appVersion,
    existingHeight: user.Height,
    newHeight: height,
  });
  const appliedHeight = deferHeight ? undefined : height;
  if (deferHeight) {
    logger.info('[profile/update] deferred height change to OTP flow', {
      userId,
      existingHeight: user.Height ?? null,
      requestedHeight: height ?? null,
    });
  }

  const skipProfileImageBase64 = shouldSkipProfileImageBase64({
    r2Enabled: r2AvatarsEnabled() || isMileswebStorageEnabled(),
    appVersion,
  });
  const { updateData, cleanedPhoneNumber, avatarDataUri } = buildProfileUpdate({
    ...input,
    phoneNumber,
    height: appliedHeight,
    communityId: appliedCommunityId,
    recoveredHealthIssues,
    profileImage,
    initialWeight: appliedInitialWeight,
    existingTransformationPhotos: user.transformation_photos,
    skipProfileImageBase64,
  });

  const teamFieldsFromCommunityId = buildTeamFieldsFromProfileCommunityId(appliedCommunityId);
  if (teamFieldsFromCommunityId) {
    Object.assign(updateData, teamFieldsFromCommunityId);
  }

  let savedPhysicalActivityLevel = null;
  if (physicalActivityLevel != null && isValidPhysicalActivityLevel(physicalActivityLevel)) {
    savedPhysicalActivityLevel = physicalActivityLevel;
  }

  const hasTransformPhotoIncoming = hasTransformationPhotoUpdates(transformationPhotos);

  let savedCommunityId;
  if (Object.keys(updateData).length > 0) {
    try {
      await repo.updateUserById(userId, updateData);
    } catch (colErr) {
      const msg = String(colErr?.message || colErr || '');
      const missingDob = /DateOfBirth/i.test(msg) && updateData.DateOfBirth !== undefined;
      const missingInitialWeight = /InitialWeightKg/i.test(msg)
        && updateData.InitialWeightKg !== undefined;
      if (!/Unknown column|1054|column/i.test(msg) || (!missingDob && !missingInitialWeight)) {
        throw colErr;
      }
      // Pre-migration: still save other fields when optional columns are absent.
      const {
        DateOfBirth: _omitDob,
        InitialWeightKg: _omitInitial,
        ...withoutOptional
      } = updateData;
      if (Object.keys(withoutOptional).length === 0) {
        logger.warn('[profile/update] optional column missing; field not saved', {
          userId,
          missingDob,
          missingInitialWeight,
        });
      } else {
        await repo.updateUserById(userId, withoutOptional);
        logger.warn('[profile/update] optional column missing; saved other fields', {
          userId,
          missingDob,
          missingInitialWeight,
        });
      }
    }
    logger.info('[profile/update] database update result', {
      userId,
      updatedFields: Object.keys(updateData),
      communityIdSaved: updateData.CommunityId ?? null,
      teamIdSaved: updateData.TeamId ?? null,
      coachTeamIdSaved: updateData.CoachTeamId ?? null,
    });
    const avatarSource = updateData.ProfileImage || avatarDataUri;
    if (avatarSource) {
      await persistAvatarWithFallback(userId, avatarSource, {
        skipProfileImageBase64,
        hasProfileImageColumnWrite: Boolean(updateData.ProfileImage),
      });
    }
    try { await repo.updateUserById(userId, { LastActiveAt: nowUtc() }); } catch { /* non-fatal */ }
    const verifyRow = await repo.verifyProfile(userId);
    if (!verifyRow) throw new Error(`Unable to verify profile update for UserId ${userId}`);
    verifySaved(verifyRow, {
      cleanedPhoneNumber, height: appliedHeight, dietType, gender, updateData,
      communityId: appliedCommunityId, timezoneIana,
    });
    if (appliedCommunityId !== undefined) savedCommunityId = appliedCommunityId;
  } else if (avatarDataUri) {
    await persistAvatarWithFallback(userId, avatarDataUri, {
      skipProfileImageBase64,
      hasProfileImageColumnWrite: false,
    });
  }

  // Optional Working Physical Centre preference — old clients omit → leave unchanged.
  if (workingPhysicalCentreId !== undefined) {
    if (workingPhysicalCentreId != null) {
      const { findCenterById } = await import('../nutrition-centers/centers.repository.js');
      const { data: centreRow, error: centreErr } = await findCenterById(workingPhysicalCentreId);
      if (centreErr || !centreRow) {
        throw new Error('Invalid Working Physical Centre. Please choose a valid club.');
      }
    }
    const savedPref = await repo.setWorkingPhysicalCentrePreference(userId, workingPhysicalCentreId);
    if (!savedPref) {
      logger.warn('[profile/update] WorkingPhysicalCentreId column missing; preference not saved', {
        userId,
        workingPhysicalCentreId,
      });
    }
  }

  // Optional event registration prefs — old clients omit → leave unchanged.
  if (
    eventTranslation !== undefined
    || eventYourCity !== undefined
    || appliedEventLevel !== undefined
  ) {
    const normalized = normalizeEventProfilePrefs({
      eventTranslation,
      eventYourCity,
      eventLevel: appliedEventLevel,
    });
    const toSave = {};
    if (eventTranslation !== undefined) {
      if (eventTranslation != null && String(eventTranslation).trim() !== '' && normalized.eventTranslation == null) {
        throw new Error('Invalid Translation. Choose a listed language.');
      }
      toSave.eventTranslation = normalized.eventTranslation;
    }
    if (eventYourCity !== undefined) {
      if (eventYourCity != null && String(eventYourCity).trim() !== '' && normalized.eventYourCity == null) {
        throw new Error('Living city must be 40 characters or fewer.');
      }
      toSave.eventYourCity = normalized.eventYourCity;
    }
    if (appliedEventLevel !== undefined) {
      if (appliedEventLevel != null && String(appliedEventLevel).trim() !== '' && normalized.eventLevel == null) {
        throw new Error('Invalid Community Position. Choose a listed option.');
      }
      toSave.eventLevel = normalized.eventLevel || DEFAULT_COMMUNITY_POSITION_CODE;
    }
    const savedEventPrefs = await repo.setEventProfilePreferences(userId, toSave);
    if (!savedEventPrefs) {
      logger.warn('[profile/update] event profile pref columns missing; not saved', {
        userId,
        keys: Object.keys(toSave),
      });
      if (toSave.eventLevel !== undefined) {
        throw new Error('Community Position could not be saved. Add EventLevel on the profile table and try again.');
      }
    }
  }

  if (profileIntro && typeof profileIntro === 'object') {
    const normalizedIntro = normalizeProfileIntroPatch(profileIntro);
    if (!normalizedIntro.ok) throw new Error(normalizedIntro.message);
    const savedIntro = await repo.setProfileIntro(userId, normalizedIntro.value);
    if (!savedIntro) {
      throw new Error('Profile details could not be saved. Run the profile intro migration and try again.');
    }
  }

  if (hasTransformPhotoIncoming) {
    try {
      // R2 keys only — front/left/right base64 left as orphan history.
      const orphanRecord = await persistTransformationPhotosR2Orphan(
        userId,
        user.transformation_photos,
        transformationPhotos,
      );
      if (orphanRecord) {
        await repo.updateUserById(userId, { transformation_photos: orphanRecord });
        try { invalidateUserAvatarCache(userId); } catch { /* non-fatal */ }
      }
    } catch (photoErr) {
      const msg = String(photoErr?.message || photoErr || '');
      if (!/transformation_photos|column/i.test(msg) && !/Failed to upload transformation/i.test(msg)) {
        throw photoErr;
      }
      if (/Failed to upload transformation/i.test(msg)) throw photoErr;
      logger.warn('[profile/update] transformation_photos column missing; skipped', { userId });
    }
  }

  // Profile page loads by userId; must clear id: cache or Left/Centre/Right look stale for ~60s.
  clearProfileCaches({ email: accountEmail, userId });

  let latestWeightRow = await repo.getLatestWeight(userId);
  const latestBodyMetricsCard = await findLatestLinkedBodyMetricsCard(userId);

  // Fat % is an independent profile field on team_table.BodyFat (already existed).
  // When a weight row exists (or is created), Fat % is also mirrored for BMR/history.
  const incomingBodyFat = bodyFat !== undefined && hasValidBodyFatPercent(bodyFat)
    ? parseFloat(bodyFat)
    : null;
  const incomingWeight = currentWeight !== undefined && currentWeight !== null && isValidWeightKg(currentWeight)
    ? parseFloat(currentWeight)
    : null;

  let savedBodyFat = null;
  let bodyFatError = null;
  let savedCurrentWeight = null;

  if (incomingBodyFat != null) {
    try {
      await repo.updateUserById(userId, { BodyFat: incomingBodyFat });
      savedBodyFat = incomingBodyFat;
      logger.info('[profile/update] saved BodyFat on team_table', {
        userId,
        bodyFat: incomingBodyFat,
      });
    } catch (fatErr) {
      const msg = String(fatErr?.message || fatErr || '');
      if (/BodyFat|column/i.test(msg)) {
        bodyFatError = 'Could not save Fat %. Please try again.';
        logger.error('[profile/update] team_table.BodyFat update failed', {
          userId,
          message: msg,
        });
      } else {
        throw fatErr;
      }
    }
  }

  let existingTeamFat = savedBodyFat;
  if (existingTeamFat == null) {
    try {
      const fatRow = await repo.findByUserId(userId, '"BodyFat"');
      if (hasValidBodyFatPercent(fatRow?.BodyFat)) {
        existingTeamFat = parseFloat(fatRow.BodyFat);
      }
    } catch (fatReadErr) {
      logger.warn('[profile/update] team BodyFat read skipped', {
        userId,
        message: fatReadErr?.message || String(fatReadErr),
      });
    }
  }

  if (incomingWeight != null && !latestWeightRow?.ID) {
    const profileHeightRow = appliedHeight == null
      ? await repo.findByUserId(userId, '"Height"')
      : null;
    const effectiveHeightForBmi = appliedHeight != null
      ? parseFloat(appliedHeight)
      : (profileHeightRow?.Height ? parseFloat(profileHeightRow.Height) : null);
    const bmi = computeBmiFromHeightWeight(effectiveHeightForBmi, incomingWeight);
    const fatForWeight = incomingBodyFat ?? existingTeamFat;
    const weightBmr = computeKatchMcArdleBmr(incomingWeight, fatForWeight);
    const wallNow = utcInstantToLegacyIstWallStorage(nowUtc(), IANA_IST);
    try {
      const inserted = await weightRepo.insertEntry({
        UserId: parseInt(userId, 10),
        Weight: incomingWeight,
        Bmi: bmi,
        BodyFat: fatForWeight,
        Bmr: weightBmr,
        CreatedAt: wallNow,
        UpdatedAt: wallNow,
      });
      latestWeightRow = {
        ID: inserted?.ID,
        Weight: incomingWeight,
        BodyFat: fatForWeight,
        Bmi: bmi,
        Bmr: weightBmr,
        CreatedAt: wallNow,
      };
      savedCurrentWeight = incomingWeight;
      if (fatForWeight != null && savedBodyFat == null) {
        savedBodyFat = fatForWeight;
      }
      if (weightBmr != null) {
        await repo.updateUserById(userId, { Bmr: weightBmr });
      }
      logger.info('[profile/update] created weight record (Weight + BodyFat)', {
        userId,
        weightId: inserted?.ID,
        weightKg: incomingWeight,
        bodyFat: fatForWeight,
      });
    } catch (weightErr) {
      logger.error('[profile/update] failed to save weight record', {
        userId,
        message: weightErr?.message,
      });
      throw weightErr;
    }
  } else if (incomingBodyFat != null && latestWeightRow?.ID && savedBodyFat != null) {
    // Mirror profile Fat % onto the latest weight row for BMR (non-fatal if it fails).
    const weightKg = latestWeightRow.Weight ? parseFloat(latestWeightRow.Weight) : null;
    const weightBmr = weightKg != null
      ? computeKatchMcArdleBmr(weightKg, incomingBodyFat)
      : null;
    const updated = await repo.updateLatestWeightBodyFat(userId, incomingBodyFat, weightBmr);
    if (updated) {
      latestWeightRow = {
        ...latestWeightRow,
        BodyFat: incomingBodyFat,
        Bmr: weightBmr ?? latestWeightRow.Bmr ?? null,
      };
      if (weightBmr != null) {
        await repo.updateUserById(userId, { Bmr: weightBmr });
      }
      logger.info('[profile/update] mirrored team BodyFat onto weight record', {
        userId,
        weightId: updated.ID,
        bodyFat: incomingBodyFat,
      });
    } else {
      logger.warn('[profile/update] BodyFat saved on profile; weight mirror returned no row', {
        userId,
        weightId: latestWeightRow.ID,
        bodyFat: incomingBodyFat,
      });
    }
    if (incomingWeight != null) {
      savedCurrentWeight = parseFloat(latestWeightRow.Weight);
      logger.info('[profile/update] currentWeight ignored; weight record already exists', {
        userId,
        existingWeightId: latestWeightRow.ID,
      });
    }
  } else if (savedBodyFat == null) {
    if (hasValidBodyFatPercent(existingTeamFat)) {
      savedBodyFat = existingTeamFat;
    } else if (latestWeightRow?.BodyFat != null) {
      const existing = parseFloat(latestWeightRow.BodyFat);
      if (hasValidBodyFatPercent(existing)) savedBodyFat = existing;
    }
  }

  let savedBmr = null;
  if (bmr != null) {
    const bmrValue = parseFloat(bmr);
    if (!isNaN(bmrValue) && bmrValue > 0) {
      await repo.updateUserById(userId, { Bmr: bmrValue });
      savedBmr = bmrValue;
    }
  } else {
    const calculatedBmr = resolveBmrForDisplay({
      storedBmr: null,
      weightKg: latestWeightRow?.Weight ? parseFloat(latestWeightRow.Weight) : null,
      bodyFatPercent: savedBodyFat
        ?? (latestWeightRow?.BodyFat ? parseFloat(latestWeightRow.BodyFat) : null),
      cardWeightKg: latestBodyMetricsCard?.weight_kg,
      cardFatPercent: latestBodyMetricsCard?.fat_percent,
      cardBmr: latestBodyMetricsCard?.bmr,
    });
    if (calculatedBmr !== null) {
      await repo.updateUserById(userId, { Bmr: calculatedBmr });
      savedBmr = calculatedBmr;
    }
  }

  const profileHeightRow = await repo.findByUserId(userId, '"Height"');
  const effectiveHeight = appliedHeight != null
    ? parseFloat(appliedHeight)
    : (profileHeightRow?.Height ? parseFloat(profileHeightRow.Height) : null);
  const derivedGoalMode = deriveWeightGoalMode({
    heightCm: effectiveHeight,
    currentWeightKg: latestWeightRow?.Weight ? parseFloat(latestWeightRow.Weight) : null,
  });
  if (derivedGoalMode) {
    await repo.updateUserById(userId, { WeightGoalMode: derivedGoalMode });
  }

  // Profile → latest Body Parameters Card (direct DB patch — no BPC handler — prevents loops).
  try {
    let dbProfile;
    try {
      dbProfile = await repo.findByUserId(
        userId,
        '"UserName", "Height", "Bmr", "Gender", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm", recovered_health_issues',
      );
    } catch (colErr) {
      const msg = String(colErr?.message || colErr || '');
      if (!/column|Age|BodyFat|VisceralFat|recovered_health/i.test(msg)) throw colErr;
      dbProfile = await repo.findByUserId(
        userId,
        '"UserName", "Height", "Bmr", "Gender"',
      );
    }
    const numOrNull = (v) => {
      if (v == null || v === '') return null;
      const n = parseFloat(v);
      return Number.isNaN(n) ? null : n;
    };
    const cardSync = buildProfileCardSyncPayload(
      {
        name: dbProfile?.UserName ?? name,
        height: dbProfile?.Height != null
          ? parseFloat(dbProfile.Height)
          : (appliedHeight != null ? parseFloat(appliedHeight) : null),
        bmr: savedBmr ?? (dbProfile?.Bmr != null ? parseFloat(dbProfile.Bmr) : bmr),
        gender: gender ?? dbProfile?.Gender ?? null,
        age: numOrNull(dbProfile?.Age),
        fatPercent: savedBodyFat ?? numOrNull(dbProfile?.BodyFat),
        visceralFat: numOrNull(dbProfile?.VisceralFat),
        bodyAge: numOrNull(dbProfile?.BodyAge),
        chestCm: numOrNull(dbProfile?.ChestCm),
        waistCm: numOrNull(dbProfile?.WaistCm),
        hipCm: numOrNull(dbProfile?.HipCm),
        recoveredHealthIssues: Array.isArray(dbProfile?.recovered_health_issues)
          ? dbProfile.recovered_health_issues
          : undefined,
      },
      { savedBmr, latestWeight: latestWeightRow },
    );

    if (Object.keys(cardSync).length > 0) {
      const syncResult = await repo.syncProfileToLatestBodyParamsCard(userId, cardSync);
      if (syncResult.synced) {
        logger.info('[profile/update] synced to latest body-params card', {
          userId,
          fields: syncResult.fields,
        });
      } else if (syncResult.error) {
        logger.warn('[profile/update] body-params card sync failed (non-fatal)', {
          userId,
          message: syncResult.error,
          attemptedFields: Object.keys(cardSync),
        });
      } else {
        logger.info('[profile/update] body-params card sync skipped', {
          userId,
          attemptedFields: Object.keys(cardSync),
        });
      }
    }
  } catch (syncErr) {
    // Non-fatal — profile fields are already saved; card sync is best-effort.
    logger.error('[profile/update] body-params card sync failed (non-fatal)', {
      userId,
      message: syncErr?.message,
    });
  }

  let teamCodeSync = null;
  try {
    const teamRow = await repo.getTeamCodeFields(userId);
    const communityIdInRequest = appliedCommunityId !== undefined;
    const communityForSync = communityIdInRequest
      ? appliedCommunityId
      : (teamRow?.CommunityId ?? null);
    teamCodeSync = await syncProfileCommunityIdToTeamAssignment(userId, communityForSync, {
      communityIdExplicitlyUpdated: communityIdInRequest,
    });
  } catch (syncErr) {
    logger.error('[profile/update] Community ID team assignment failed', {
      userId,
      message: syncErr?.message,
    });
    throw syncErr;
  }

  clearProfileCaches({ email: accountEmail, userId });

  const refreshedUser = accountEmail
    ? await repo.getProfile(accountEmail)
    : await repo.getProfileByUserId(userId);
  const effectiveBmr = savedBmr ?? (refreshedUser?.Bmr ? parseFloat(refreshedUser.Bmr) : null);
  const effectiveActivity = savedPhysicalActivityLevel
    ?? refreshedUser?.PhysicalActivityLevel
    ?? null;
  const calorieTarget = resolveCalorieTargetFromProfile({
    bmr: effectiveBmr,
    physicalActivityLevel: effectiveActivity,
  });

  const refreshedHeight = appliedHeight != null
    ? parseFloat(appliedHeight)
    : (refreshedUser?.Height != null ? parseFloat(refreshedUser.Height) : null);
  const refreshedDiet = dietType || refreshedUser?.DietType || null;
  const refreshedGender = gender || refreshedUser?.Gender || null;
  const refreshedName = name || refreshedUser?.UserName || null;
  const profileCompleteAfterSave = isProfileComplete({
    height: refreshedHeight,
    dietType: refreshedDiet,
    userName: refreshedName,
    email: accountEmail,
    phoneNumber: cleanedPhoneNumber || refreshedUser?.PhoneNumber || null,
    gender: refreshedGender,
    latestWeightBodyFat: savedBodyFat,
    bodyFatRequired: true,
  });
  // Persist BCM/BPC review so APK reinstall does not re-prompt (column may be
  // missing pre-migration — repository soft-no-ops in that case).
  if (shouldPersistBcmProfileReviewed({
    bcmProfileReviewed: bcmProfileReviewed === true,
    profileComplete: profileCompleteAfterSave,
  })) {
    try {
      await repo.markBcmProfileReviewedIfNeeded(userId, nowUtc());
    } catch (reviewErr) {
      logger.warn('[profile/update] bcm profile reviewed stamp failed', {
        userId,
        message: reviewErr?.message,
      });
    }
  }

  const responseBody = {
    success: true,
    message: deferredGatedChangeKeys.length > 0
      ? 'Some profile fields need coach approval before they can be saved.'
      : 'User profile updated successfully',
    data: {
      email,
      name: name || undefined,
      height: appliedHeight != null ? parseFloat(appliedHeight) : (
        refreshedUser?.Height != null ? parseFloat(refreshedUser.Height) : undefined
      ),
      bmr: savedBmr || undefined,
      dietType: dietType || undefined,
      phoneNumber: cleanedPhoneNumber || undefined,
      gender: gender || undefined,
      weightGoalMode: derivedGoalMode || weightGoalMode || undefined,
      physicalActivityLevel: savedPhysicalActivityLevel || undefined,
      communityId: savedCommunityId !== undefined
        ? savedCommunityId
        : refreshedUser?.CommunityId ?? undefined,
      timezone: resolveProfileTimezone(refreshedUser?.timezone_iana),
      calorieTarget: calorieTarget || undefined,
      profileImageUpdated: !!(
        profileImage
        || (transformationPhotos && typeof transformationPhotos === 'object'
          && transformationPhotos.front)
      ),
      bodyFat: savedBodyFat || undefined,
      bodyFatSaved: incomingBodyFat != null ? savedBodyFat != null : undefined,
      bodyFatError: bodyFatError || undefined,
      currentWeight: savedCurrentWeight || undefined,
      teamId: teamCodeSync?.teamId || undefined,
      teamSeat: teamCodeSync?.teamSeat || undefined,
      coachTeamId: teamCodeSync?.coachTeamId || undefined,
      teamCodeSynced: !!(teamCodeSync?.synced),
      needsProfileChangeOtp: deferredGatedChangeKeys.length > 0,
      deferredProfileChangeKeys: deferredGatedChangeKeys.length > 0
        ? deferredGatedChangeKeys
        : undefined,
    },
  };

  logger.info('[profile/update] response sent', {
    email,
    httpStatus: 200,
    communityId: responseBody.data.communityId ?? null,
  });

  return {
    httpStatus: 200,
    body: responseBody,
  };
}

export async function snoozeProfilePic({ userId }) {
  if (userId === 'null' || userId === null || userId === 'DEMO_USER') {
    return { httpStatus: 200, body: { success: true } };
  }
  const row = await repo.getSnoozeRow(userId);
  if (!row) return notFound();
  const existing = row.profile_pic_snooze || {};
  const newSnooze = {
    until: addUtcDays(nowUtc(), 1),
    count: (existing.count ?? 0) + 1,
    max: existing.max ?? 5,
  };
  await repo.setSnooze(userId, newSnooze);
  return { httpStatus: 200, body: { success: true, snooze: newSnooze } };
}

export async function deleteAccount({ email = null, userId: inputUserId = null } = {}) {
  let user = null;
  if (inputUserId != null && String(inputUserId).trim() !== '') {
    user = await repo.findByUserId(inputUserId, '"UserId", "Email"');
  } else if (email) {
    user = await repo.findByEmail(email, '"UserId", "Email"');
  }
  if (!user) return notFound();

  const userId = user.UserId;
  const accountEmail = String(user.Email || email || '').trim().toLowerCase() || null;

  await repo.purgeUserData(userId, accountEmail);
  await repo.deleteTeamRow(userId);

  try {
    cache.delete(cacheKeys.nutritionMeals(userId));
    cache.delete(cacheKeys.nutritionMeals(userId.toString()));
    bustUserProfileCache(`id:${userId}`);
    if (accountEmail) {
      bustUserProfileCache(String(accountEmail).toLowerCase());
    }
    cache.delete(cacheKeys.userContext(userId));
    cache.delete(cacheKeys.userContext(userId.toString()));
  } catch { /* non-fatal */ }

  return { httpStatus: 200, body: { success: true, message: 'Account and all associated data have been permanently deleted.' } };
}
