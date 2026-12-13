import { randomUUID } from 'crypto';
import * as repo from './analysis.repository.js';
import { cache, cacheKeys } from '../../utils/cache.js';
// PR 6 — captures_table is the ONLY at-capture-time write. The per-vertical
// tables (food / weight / education / smartwatch) insert their own rows when
// AI classification completes and promote the capture via
// captures.updateTypeById (pending → terminal). The old speculative food row
// at createPendingCapture time was removed: it left orphan "Unknown Food /
// 0 kcal" rows whenever the capture turned out to be non-food.
import * as captures from '../captures/captures.service.js';
import {
  IMAGE_TYPE_FOOD,
} from '../captures/domain/image-types.js';
import {
  mergeLocationWithCapture,
  hasAnyLocationField,
} from '../captures/domain/location.fields.js';
import { nowUtc, addUtcDays, parseClientTimestampToUtc, normalizeStoredTimestampToUtcIso, utcInstantToLegacyIstWallStorage, IANA_IST } from '../../shared/lib/datetime/index.js';
import logger from '../../shared/lib/logger.js';
import { assertDiaryPostEditableOrDeletable } from '../../shared/lib/diaryPostLock.rules.js';
import { computeMealGlycemicIndex } from '../food-corrections/mealGlycemicIndex.js';
import { confirmPersisted, confirmFailed } from '../../shared/lib/ai-orchestration/AIAnalysisOrchestrator.js';
import { resolveNutritionSource } from './domain/nutrition-source.js';
import { applyDrySaladCatalog } from '../dry-salad/dry-salad.service.js';

const convertConfidenceToNumeric = (confidence) => {
  if (typeof confidence === 'number') return confidence;
  if (typeof confidence === 'string') {
    switch (confidence.toLowerCase()) {
      case 'high': return 0.9;
      case 'medium': return 0.7;
      case 'low': return 0.5;
      case 'very_high': return 0.95;
      case 'very_low': return 0.3;
      default: return 0.7;
    }
  }
  return null;
};

const SHARE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const DEFAULT_SHARE_CODE_LENGTH = 8;

function generateShareCode(length = DEFAULT_SHARE_CODE_LENGTH) {
  const size = Math.max(6, Math.min(10, Number(length) || DEFAULT_SHARE_CODE_LENGTH));
  let out = '';
  for (let i = 0; i < size; i += 1) {
    const idx = Math.floor(Math.random() * SHARE_CODE_CHARS.length);
    out += SHARE_CODE_CHARS[idx];
  }
  return out;
}

function isDuplicateShareCodeError(err) {
  const msg = `${err?.message || ''} ${err?.details || ''} ${err?.hint || ''}`;
  return msg.toLowerCase().includes('sharecode') && (msg.toLowerCase().includes('duplicate') || err?.code === '1062');
}

function extractNutrition(analysisResult, deviceInfo) {
  let totalCalories = null, totalProtein = null, totalCarbs = null,
      totalFat = null, totalFiber = null, confidenceScore = null;
  let totalSugar = null, totalSodium = null, totalCholesterol = null;
  let totalGlycemicIndex = null;
  let micronutrients = {};
  let processedBy = 'manual_app';
  let source = null;

  // Source-of-truth list mirrors features/nutrition/domain/micronutrientRules.js
  // Maps the AI JSON snake_case keys → DB PascalCase column names.
  const MICRO_FIELDS = [
    ['vitamin_a',   'TotalVitaminA'],
    ['vitamin_c',   'TotalVitaminC'],
    ['vitamin_d',   'TotalVitaminD'],
    ['vitamin_e',   'TotalVitaminE'],
    ['vitamin_k',   'TotalVitaminK'],
    ['vitamin_b1',  'TotalVitaminB1'],
    ['vitamin_b2',  'TotalVitaminB2'],
    ['vitamin_b3',  'TotalVitaminB3'],
    ['vitamin_b6',  'TotalVitaminB6'],
    ['vitamin_b9',  'TotalVitaminB9'],
    ['vitamin_b12', 'TotalVitaminB12'],
    ['calcium',     'TotalCalcium'],
    ['iron',        'TotalIron'],
    ['magnesium',   'TotalMagnesium'],
    ['potassium',   'TotalPotassium'],
    ['zinc',        'TotalZinc'],
    ['phosphorus',  'TotalPhosphorus'],
  ];

  const pickMicros = (src) => {
    const out = {};
    if (!src) return out;
    for (const [jsonKey, dbCol] of MICRO_FIELDS) {
      out[dbCol] = src[jsonKey] != null ? src[jsonKey] : null;
    }
    return out;
  };

  try {
    const analysis = typeof analysisResult === 'string'
      ? JSON.parse(analysisResult) : analysisResult;

    if (analysis.foods && analysis.foods.length > 0 && analysis.total) {
      totalCalories = analysis.total.calories || null;
      totalProtein = analysis.total.protein || null;
      totalCarbs = analysis.total.carbs || null;
      totalFat = analysis.total.fat || null;
      totalFiber = analysis.total.fiber || null;
      totalSugar = analysis.total.sugar != null ? analysis.total.sugar : null;
      totalSodium = analysis.total.sodium != null ? analysis.total.sodium : null;
      totalCholesterol = analysis.total.cholesterol != null ? analysis.total.cholesterol : null;
      // Prefer available-carb weighted meal GI from foods (never trust a summed total)
      totalGlycemicIndex = computeMealGlycemicIndex(analysis.foods)
        ?? (analysis.total.glycemic_index != null ? analysis.total.glycemic_index : null);
      micronutrients = pickMicros(analysis.total);
      confidenceScore = convertConfidenceToNumeric(analysis.confidence);
      processedBy = typeof deviceInfo === 'string' && deviceInfo.includes('Android Background Service')
        ? 'background_service' : 'manual_app';
    } else if (analysis.nutrition) {
      totalCalories = analysis.nutrition.calories || null;
      totalProtein = analysis.nutrition.protein || null;
      totalCarbs = analysis.nutrition.carbs || null;
      totalFat = analysis.nutrition.fat || null;
      totalFiber = analysis.nutrition.fiber || null;
      totalSugar = analysis.nutrition.sugar != null ? analysis.nutrition.sugar : null;
      totalSodium = analysis.nutrition.sodium != null ? analysis.nutrition.sodium : null;
      totalCholesterol = analysis.nutrition.cholesterol != null ? analysis.nutrition.cholesterol : null;
      totalGlycemicIndex = analysis.nutrition.glycemic_index != null ? analysis.nutrition.glycemic_index : null;
      micronutrients = pickMicros(analysis.nutrition);
      confidenceScore = convertConfidenceToNumeric(analysis.confidence);
      processedBy = 'manual_app';
    } else if (analysis.foods && analysis.foods.length > 0) {
      const firstFood = analysis.foods[0];
      if (firstFood.nutrition) {
        totalCalories = firstFood.nutrition.calories || null;
        totalProtein = firstFood.nutrition.protein || null;
        totalCarbs = firstFood.nutrition.carbs || null;
        totalFat = firstFood.nutrition.fat || null;
        totalFiber = firstFood.nutrition.fiber || null;
        totalSugar = firstFood.nutrition.sugar != null ? firstFood.nutrition.sugar : null;
        totalSodium = firstFood.nutrition.sodium != null ? firstFood.nutrition.sodium : null;
        totalCholesterol = firstFood.nutrition.cholesterol != null ? firstFood.nutrition.cholesterol : null;
        totalGlycemicIndex = computeMealGlycemicIndex(analysis.foods)
          ?? (firstFood.nutrition.glycemic_index != null ? firstFood.nutrition.glycemic_index : null);
        micronutrients = pickMicros(firstFood.nutrition);
      }
      confidenceScore = convertConfidenceToNumeric(firstFood.confidence || analysis.confidence);
      processedBy = 'background_service';
    }

    // Client may send an explicit preset (water_preset, afresh_preset, shake_calculator).
    // Must override device-derived manual_app / background_service for report beverage pills.
    if (analysis?.processedBy) {
      processedBy = String(analysis.processedBy).toLowerCase().trim();
    }
    source = resolveNutritionSource(analysis, processedBy);
  } catch (err) {
    logger.warn('extractNutrition: failed to parse analysisResult', { error: err?.message });
  }

  return {
    totalCalories, totalProtein, totalCarbs, totalFat, totalFiber,
    totalSugar, totalSodium, totalCholesterol, totalGlycemicIndex,
    micronutrients,
    confidenceScore, processedBy, source,
  };
}

// ─── save ────────────────────────────────────────────────────────────────────
export async function save(input) {
  const {
    userId, imagePath, analysisResult: clientAnalysisResult, deviceInfo, ImageBase64, clientTimestamp,
    captureId,
    preserveOriginalTimestamp = false,
    city, village, centerName, nutritionCenterId, attendanceType, latitude, longitude,
  } = input;

  const saveStart = Date.now();
  logger.info('analysis.save: started', {
    userId: userId?.toString(),
    captureId: captureId ?? null,
    endpoint: 'background-analysis/save',
    hasImage: !!ImageBase64,
    hasClientTimestamp: !!clientTimestamp,
  });

  // Prefer request location; fill gaps from capture-time GPS/club fields.
  let loc = {
    city, village, centerName, nutritionCenterId, attendanceType, latitude, longitude,
  };
  if (captureId) {
    try {
      const captureRow = await captures.findById(captureId);
      loc = mergeLocationWithCapture(loc, captureRow);
    } catch (err) {
      logger.warn('analysis.save: failed to load capture location', {
        captureId, userId: userId?.toString(), err: err?.message,
      });
    }
  }
  const {
    city: locCity,
    village: locVillage,
    centerName: locCenterName,
    nutritionCenterId: locNutritionCenterId,
    attendanceType: locAttendanceType,
    latitude: locLatitude,
    longitude: locLongitude,
  } = loc;

  const hasSaveCoords = locLatitude != null && locLongitude != null;
  if (!hasSaveCoords) {
    logger.warn('analysis.save: food row will have NO coordinates', {
      userId: userId?.toString(),
      captureId: captureId ?? null,
      hasCity: !!locCity,
      attendanceType: locAttendanceType || null,
      reason:
        'Neither request body nor captures_table had lat/lng — check createPendingCapture location logs for this captureId',
    });
  } else {
    logger.info('analysis.save: location attached to food row', {
      userId: userId?.toString(),
      captureId: captureId ?? null,
      hasCity: !!locCity,
      attendanceType: locAttendanceType || null,
      hasClubId: locNutritionCenterId != null,
    });
  }

  // Target Nutrition (mealKind 'dry-salad'): catalog values only, never master table.
  const analysisResult = await applyDrySaladCatalog(clientAnalysisResult);
  const nutrition = extractNutrition(analysisResult, deviceInfo);
  const {
    totalCalories, totalProtein, totalCarbs, totalFat, totalFiber,
    totalSugar, totalSodium, totalCholesterol, totalGlycemicIndex,
    micronutrients,
    confidenceScore, processedBy, source,
  } = nutrition;

  const imageBase64ToSave = ImageBase64 && ImageBase64.trim() !== '' ? ImageBase64 : null;
  const analysisDataJson = typeof analysisResult === 'string'
    ? analysisResult : JSON.stringify(analysisResult);
  const currentTime = nowUtc();

  if (preserveOriginalTimestamp && !clientTimestamp) {
    return {
      httpStatus: 422,
      body: {
        success: false,
        message: 'Original capture timestamp is required — Manual Log must not change entry time.',
        error: { code: 'MISSING_CAPTURE_TIMESTAMP' },
      },
    };
  }

  let utcInstant;
  if (clientTimestamp) {
    utcInstant = parseClientTimestampToUtc(clientTimestamp).utcIso;
  } else if (captureId) {
    try {
      const capture = await captures.findById(captureId);
      if (capture?.CreatedAt) {
        utcInstant = normalizeStoredTimestampToUtcIso(capture.CreatedAt);
      }
    } catch (err) {
      logger.warn('analysis.save: failed to resolve capture CreatedAt', {
        captureId, userId: userId?.toString(), err: err?.message,
      });
    }
  }
  if (!utcInstant) {
    utcInstant = currentTime;
  }

  const createdAtLegacy = utcInstantToLegacyIstWallStorage(utcInstant, IANA_IST);
  const updatedAtLegacy = utcInstantToLegacyIstWallStorage(currentTime, IANA_IST);

  const analysisPayload = {
    ImagePath: imagePath,
    AnalysisData: analysisDataJson,
    ConfidenceScore: confidenceScore,
    TotalCalories: totalCalories,
    TotalProtein: totalProtein,
    TotalCarbs: totalCarbs,
    TotalFat: totalFat,
    TotalFiber: totalFiber,
    TotalSugar: totalSugar,
    TotalSodium: totalSodium,
    TotalCholesterol: totalCholesterol,
    ...(micronutrients || {}),
    GlycemicIndex: totalGlycemicIndex,
    // ImageType was dropped from food_nutrition_data_table by
    // drop_legacy_share_columns_from_food.sql (PR 5). The type discriminator
    // now lives on captures_table and is promoted via captures.updateTypeById
    // below. Including it here would cause MySQL to reject the INSERT/UPDATE.
    ProcessedBy: processedBy,
    DeviceInfo: deviceInfo
      || (processedBy === 'background_service' ? 'Android Background Service' : 'Wellness Valley Web App'),
    ImageBase64: imageBase64ToSave,
    ...(source ? { Source: source } : {}),
  };

  // PR 6 — idempotent upsert keyed by CaptureID. The speculative pre-insert
  // is gone, so the first save for a capture INSERTs (carrying CaptureID as
  // FK); a retry or background-service replay finds the existing row and
  // UPDATEs in place. Without this guard, retries would duplicate meal rows.
  let data;
  const upsertMode = captureId ? 'with-capture' : 'no-capture';
  try {
    if (captureId) {
      const existing = await repo.findFoodByCaptureId(captureId, userId.toString());
      if (existing) {
        logger.info('analysis.save: updating existing food row (idempotent retry)', {
          captureId,
          userId: userId.toString(),
          existingId: existing.ID,
          preserveOriginalTimestamp,
          // CreatedAt on the existing row is never modified — see updateWithAnalysisResult.
        });
        data = await repo.updateWithAnalysisResult(existing.ID, userId.toString(), analysisPayload);
      } else {
        logger.info('analysis.save: inserting new food row', { captureId, userId: userId.toString() });
        data = await repo.insertAnalysis({
          UserID: userId.toString(),
          CaptureID: captureId,
          ...analysisPayload,
          CreatedAt: createdAtLegacy,
          UpdatedAt: updatedAtLegacy,
          City: locCity || null,
          Village: locVillage || null,
          CenterName: locCenterName || null,
          NutritionCenterId: locNutritionCenterId || null,
          AttendanceType: locAttendanceType || null,
          Latitude: locLatitude || null,
          Longitude: locLongitude || null,
        });
      }
    } else {
      data = await repo.insertAnalysis({
        UserID: userId.toString(),
        ...analysisPayload,
        CreatedAt: createdAtLegacy,
        UpdatedAt: updatedAtLegacy,
        City: locCity || null,
        Village: locVillage || null,
        CenterName: locCenterName || null,
        NutritionCenterId: locNutritionCenterId || null,
        AttendanceType: locAttendanceType || null,
        Latitude: locLatitude || null,
        Longitude: locLongitude || null,
      });
    }
  } catch (error) {
    let errorMessage = 'Failed to save analysis';
    if (error.code === 'ETIMEDOUT' || error.message?.includes('timeout')) {
      errorMessage = 'Database connection timeout. Please try again.';
    } else if (error.message?.includes('Connection terminated')) {
      errorMessage = 'Database connection was terminated. Retrying...';
    } else if (error.code === 'ECONNREFUSED') {
      errorMessage = 'Database connection refused. Please check if database is accessible.';
    } else if (error.code === '1062') {
      errorMessage = 'Duplicate key error: The database sequence needs to be reset. Please contact support.';
    }

    // Signal to the orchestrator that persistence failed so the capture
    // status transitions to FAILED rather than staying in ANALYZING.
    // Never mark a capture FAST_COMPLETE without a persisted domain row.
    if (captureId) {
      confirmFailed(captureId, error.code ?? 'SAVE_FAILED', {
        errorMessage,
        userId: userId?.toString(),
      });
    }

    return {
      httpStatus: 500,
      body: {
        success: false,
        message: errorMessage,
        error: process.env.NODE_ENV === 'development' ? error.message : undefined,
      },
    };
  }

  // Promote the capture pending → food. Retried on transient failure so the
  // diary feed does not show both a food row and a stale pending card.
  if (captureId) {
    const PROMOTION_MAX_ATTEMPTS = 3;
    for (let attempt = 1; attempt <= PROMOTION_MAX_ATTEMPTS; attempt++) {
      try {
        const promotionResult = await captures.updateTypeById({
          captureId,
          userId: userId.toString(),
          toType: IMAGE_TYPE_FOOD,
        });
        if (promotionResult.changed) {
          logger.info('analysis.save: capture promoted to food', {
            captureId, userId: userId.toString(), foodRowId: data?.ID || data?.id,
          });
        } else {
          logger.debug('analysis.save: capture promotion no-op', {
            captureId, userId: userId.toString(), reason: promotionResult.reason,
          });
        }
        break;
      } catch (err) {
        if (attempt < PROMOTION_MAX_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
          continue;
        }
        logger.warn('analysis.save: failed to promote capture to food — consistency risk', {
          captureId, userId: userId.toString(), foodRowId: data?.ID || data?.id,
          err: err.message,
          attempts: PROMOTION_MAX_ATTEMPTS,
        });
      }
    }

    // Signal to the orchestrator that the food row is now persisted.
    // This transitions the capture analysisStatus from ANALYZING → FAST_COMPLETE.
    // Must be called AFTER the food row is in the DB and the capture is promoted.
    confirmPersisted(captureId, { foodRowId: data?.ID || data?.id });
  }

  await repo.touchLastActive(userId);
  cache.delete(cacheKeys.nutritionMeals(userId));

  // Prefer dual-write to R2 even when request ImageBase64 is empty: Manual Log /
  // promoteUnknownToFood often runs after capture R2 persist has cleared
  // captures_table.ImageBase64 and only ImageKey remains. Weight/education still
  // send client bytes; food promote only passes capture.ImageBase64.
  if (data?.ID && (imageBase64ToSave || captureId)) {
    try {
      const { persistFoodImageKey } = await import('../food-corrections/food-image-storage.service.js');
      await persistFoodImageKey(userId.toString(), data.ID, imageBase64ToSave, { captureId });
    } catch (err) {
      logger.warn('analysis.save: food R2 persist skipped', {
        userId: userId?.toString(),
        mealId: data.ID,
        captureId: captureId ?? null,
        message: err?.message || String(err),
      });
    }
  }

  // ADR-0005 — grow master nutrition catalog from successful AI / saved foods.
  try {
    const parsed = typeof analysisResult === 'string'
      ? JSON.parse(analysisResult)
      : analysisResult;
    if (parsed && typeof parsed === 'object') {
      const { recordAiFoodCandidate } = await import('../nutrition-knowledge/index.js');
      await recordAiFoodCandidate(parsed);
    }
  } catch (err) {
    logger.warn('analysis.save: nutrition-knowledge candidate skipped', {
      err: err?.message,
      userId: userId?.toString(),
    });
  }

  // Meal Builder pair stats (frequency-v1) — never fails the meal save.
  try {
    const { recordMealFoodPairs } = await import('../food-suggestions/index.js');
    const parsedForPairs = typeof analysisResult === 'string'
      ? JSON.parse(analysisResult)
      : analysisResult;
    await recordMealFoodPairs({
      userId: userId?.toString(),
      analysisData: parsedForPairs,
    });
  } catch (err) {
    logger.warn('analysis.save: food pair stats skipped', {
      err: err?.message,
      userId: userId?.toString(),
    });
  }

  const totalLatencyMs = Date.now() - saveStart;
  logger.info('analysis.save: completed', {
    userId: userId?.toString(),
    captureId: captureId ?? null,
    foodRowId: data?.ID || data?.id,
    totalLatencyMs,
    upsertMode,
    confidenceScore,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      id: data?.ID || data?.id,
      message: 'Analysis saved successfully',
      data: {
        userId,
        imagePath: imagePath.substring(imagePath.lastIndexOf('/') + 1),
        nutrition: {
          calories: totalCalories,
          protein: totalProtein,
          carbs: totalCarbs,
          fat: totalFat,
          fiber: totalFiber,
        },
        confidence: confidenceScore,
        timestamp: nowUtc(),
      },
    },
  };
}

// ─── list ────────────────────────────────────────────────────────────────────
export async function list(input) {
  const { userId, limit, offset } = input;
  const { rows, count } = await repo.listAnalyses({ userId, limit, offset });
  return {
    httpStatus: 200,
    body: {
      success: true,
      data: rows,
      pagination: {
        total: count,
        limit,
        offset,
        hasMore: (offset + limit) < count,
      },
    },
  };
}

// ─── delete ──────────────────────────────────────────────────────────────────
export async function deleteAnalysis({ id, userId }) {
  const record = await repo.findAnalysisRecord(id, userId);
  if (!record || record.IsDeleted) {
    return {
      httpStatus: 403,
      body: { success: false, message: 'Unauthorized or analysis not found' },
    };
  }
  const lockCheck = await assertDiaryPostEditableOrDeletable(record.CreatedAt, userId, 'delete');
  if (!lockCheck.allowed) {
    return lockCheck.errorResponse;
  }
  const data = await repo.softDeleteAnalysis(id, userId);
  if (data.length === 0) {
    return {
      httpStatus: 403,
      body: { success: false, message: 'Unauthorized or analysis not found' },
    };
  }
  cache.delete(cacheKeys.nutritionMeals(userId));
  return {
    httpStatus: 200,
    body: { success: true, message: 'Analysis deleted successfully', deletedId: id },
  };
}

// ─── undo ────────────────────────────────────────────────────────────────────
export async function undoDelete({ id, userId }) {
  if (userId) {
    const owns = await repo.checkOwnership(id, userId);
    if (!owns) {
      return {
        httpStatus: 403,
        body: { success: false, message: 'You do not have permission to restore this item.' },
      };
    }
    const record = await repo.findAnalysisRecord(id, userId);
    if (record) {
      const lockCheck = await assertDiaryPostEditableOrDeletable(record.CreatedAt, userId, 'delete');
      if (!lockCheck.allowed) {
        return lockCheck.errorResponse;
      }
    }
  }
  const data = await repo.restoreAnalysis(id);
  if (data.length === 0) {
    return {
      httpStatus: 404,
      body: { success: false, message: 'Analysis not found or already active' },
    };
  }
  if (userId) cache.delete(cacheKeys.nutritionMeals(userId));
  return {
    httpStatus: 200,
    body: { success: true, message: 'Analysis restored successfully', restoredId: id },
  };
}
// ─── updateCaptureType ───────────────────────────────────────────────────────
// Called by the frontend after AI determines the image is weight/education/
// smartwatch/unknown. PR 6 — `id` is now the CaptureID directly.
// createPendingCapture returns captures.id as `id` in its response, the FE
// round-trips it on the PATCH, and we delegate straight to
// captures.updateTypeById. The previous food-table indirection
// (findCaptureIdForOwner) is gone now that no speculative food row exists.
export async function updateCaptureType({ id, userId, imageType }) {
  const result = await captures.updateTypeById({
    captureId: id,
    userId,
    toType: imageType,
  });

  if (!result.changed && result.reason === 'NOT_FOUND_OR_NOT_OWNER') {
    return {
      httpStatus: 404,
      body: { ok: false, error: { code: 'CAPTURE_NOT_FOUND' } },
    };
  }

  // For smartwatch captures the domain row (activity) is written separately
  // and does not carry a captureId. The PATCH to update the capture type IS
  // the persistence event for the orchestrator — signal FAST_COMPLETE now.
  // Weight and education call confirmPersisted() in their own service layers
  // (after the domain row write), so this guard avoids a double-signal.
  if (imageType === 'smartwatch' && id) {
    confirmPersisted(String(id));
  }

  return { httpStatus: 200, body: { ok: true, data: result } };
}

// retryPromotionToFood moved to ./diary.service.js (PR-B refactor of ADR-0003).

// ─── createPendingCapture ─────────────────────────────────────────────────────

/**
 * Pre-create a "pending" capture row so the user can share a link
 * immediately after food detection, before Gemini analysis completes.
 * Returns { id, token } — the caller constructs the full viewUrl.
 */
export async function createPendingCapture({
  userId,
  imageBase64,
  token: clientToken,
  shareCode: clientShareCode,
  latitude = null,
  longitude = null,
  city = null,
  village = null,
  attendanceType = null,
  nutritionCenterId = null,
  centerName = null,
  locationStatus = null,
  locationErrorCode = null,
  locationErrorDetail = null,
  locationLatencyMs = null,
  geocodeOk = null,
  gpsAccuracyM = null,
}) {
  const token = clientToken || randomUUID();
  let shareCode = clientShareCode || generateShareCode();
  const shareExpiresAt = addUtcDays(nowUtc(), 30);

  // PR 6 — captures_table is the ONLY at-capture-time write. No speculative
  // food row: that previously polluted the nutrition feed with "Unknown Food
  // / 0 kcal" cards whenever the capture turned out to be weight / education
  // / smartwatch. The vertical that owns the final classification (food via
  // analysis.save, weight via weight.saveWeight, etc.) is responsible for
  // inserting its own row with CaptureID = id and promoting the capture via
  // captures.updateTypeById.
  // Location/club fields are stored here at photo time so a later domain save
  // can still get city/village/attendance even if GPS fails on the second pass.
  const locationPayload = {
    latitude,
    longitude,
    city,
    village,
    attendanceType,
    nutritionCenterId,
    centerName,
  };
  const shouldWriteLocation = hasAnyLocationField(locationPayload);
  const hasCoords = latitude != null && longitude != null;
  const resolvedStatus =
    locationStatus ||
    (hasCoords ? (geocodeOk === false ? 'partial' : 'success') : 'failed');

  // Vercel-visible log — never include raw lat/lng (PII). Use this to diagnose
  // why a capture has no location/club/city.
  const locationLog = {
    userId: userId?.toString(),
    locationStatus: resolvedStatus,
    locationErrorCode: locationErrorCode || (hasCoords ? null : 'MISSING_COORDS'),
    locationErrorDetail:
      locationErrorDetail ||
      (hasCoords
        ? null
        : 'Client did not send latitude/longitude with capture create'),
    locationLatencyMs,
    gpsAccuracyM,
    geocodeOk,
    hasCoords,
    hasCity: !!city,
    hasVillage: !!village,
    attendanceType: attendanceType || null,
    hasClubId: nutritionCenterId != null,
    hasCenterName: !!centerName,
    willPersistLocationColumns: shouldWriteLocation,
  };

  if (resolvedStatus === 'failed' || !hasCoords) {
    logger.warn('createPendingCapture: location NOT taken', locationLog);
  } else if (resolvedStatus === 'partial') {
    logger.warn('createPendingCapture: location partial (GPS OK, city/village missing)', locationLog);
  } else {
    logger.info('createPendingCapture: location captured', locationLog);
  }

  const MAX_SHARE_CODE_ATTEMPTS = 6;
  let capture = null;
  let locationWriteFailed = false;
  for (let attempt = 0; attempt < MAX_SHARE_CODE_ATTEMPTS; attempt += 1) {
    try {
      capture = await captures.recordPending({
        userId: userId.toString(),
        publicShareToken: token,
        shareCode,
        shareExpiresAt,
        imageBase64: imageBase64 || null,
        imagePath: 'instant-share',
        deviceInfo: 'Wellness Valley Web App',
        processedBy: 'manual_app',
        ...(shouldWriteLocation && !locationWriteFailed ? locationPayload : {}),
      });
      break;
    } catch (err) {
      const msg = err?.message || '';
      // Rollout safety: if location columns are not migrated yet, retry once
      // without them so photo capture still succeeds.
      if (
        shouldWriteLocation &&
        !locationWriteFailed &&
        /Latitude|Longitude|City|Village|AttendanceType|NutritionCenterId|CenterName|column/i.test(msg)
      ) {
        locationWriteFailed = true;
        logger.warn('createPendingCapture: location columns missing — retrying without location', {
          userId: userId?.toString(),
          err: msg,
        });
        attempt -= 1;
        continue;
      }
      if (!isDuplicateShareCodeError(err) || attempt === MAX_SHARE_CODE_ATTEMPTS - 1) {
        throw err;
      }
      shareCode = generateShareCode();
    }
  }

  if (locationWriteFailed) {
    logger.warn('createPendingCapture: location columns not persisted (migration pending)', {
      userId: userId?.toString(),
      captureId: capture?.id ?? null,
      locationStatus: resolvedStatus,
      locationErrorCode,
    });
  } else if (shouldWriteLocation) {
    logger.info('createPendingCapture: location fields written to captures_table', {
      userId: userId?.toString(),
      captureId: capture?.id ?? null,
      locationStatus: resolvedStatus,
      attendanceType: attendanceType || null,
      hasCoords,
      hasCity: !!city,
      hasClubId: nutritionCenterId != null,
    });
  }

  // The `id` returned here is the captures_table primary key. The FE round-
  // trips it as both the `captureId` payload field on the save endpoints and
  // the `id` field on the PATCH /api/background-analysis/captures route.
  return {
    httpStatus: 201,
    body: {
      ok: true,
      data: {
        id: capture.id,
        token,
        shareCode: capture.shareCode || shareCode,
      },
    },
  };
}

// resolvePublicCapture moved to ./diary.service.js (PR-B refactor of ADR-0003).

// ─── getPublicCapture ─────────────────────────────────────────────────────

/**
 * Fetch publicly shareable nutrition data by token.
 * Returns { pending: true } when analysis is not yet complete.
 */
export async function getPublicCapture({ token }) {
  const row = await repo.findPublicByToken(token);
  if (!row) {
    return { httpStatus: 404, body: { ok: false, error: { code: 'NOT_FOUND', message: 'Share link not found or expired' } } };
  }
  if (row.ShareExpiresAt && new Date(row.ShareExpiresAt) < new Date()) {
    return { httpStatus: 410, body: { ok: false, error: { code: 'EXPIRED', message: 'This share link has expired' } } };
  }
  if (!row.AnalysisData) {
    return { httpStatus: 200, body: { ok: true, data: { pending: true, imageBase64: row.ImageBase64 || null } } };
  }
  let analysisData;
  try {
    analysisData = typeof row.AnalysisData === 'string' ? JSON.parse(row.AnalysisData) : row.AnalysisData;
  } catch (_) {
    analysisData = null;
  }
  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        pending: false,
        analysis: analysisData,
        nutrition: {
          calories: row.TotalCalories,
          protein: row.TotalProtein,
          carbs: row.TotalCarbs,
          fat: row.TotalFat,
          fiber: row.TotalFiber,
          sugar: row.TotalSugar ?? null,
          sodium: row.TotalSodium ?? null,
          cholesterol: row.TotalCholesterol ?? null,
        },
        createdAt: row.CreatedAt,
        imageBase64: row.ImageBase64 || null,
      },
    },
  };
}