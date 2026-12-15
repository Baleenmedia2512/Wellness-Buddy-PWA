/**
 * Member display-consent SMS OTP for upline coach websites (What We Say / What We Do).
 */
import bcrypt from 'bcryptjs';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import logger from '../../shared/lib/logger.js';
import { generateOtpForContactType, isValidSmsOtp } from '../auth/domain/otp-length.rules.js';
import { buildMdtOtpMessage } from '../auth/domain/otp-message.rules.js';
import { getMdtSmsConfigGaps, maskPhoneForLog } from '../auth/domain/mdt-phone.rules.js';
import { DEMO_LOGIN_OTP, isDemoPhone } from '../auth/domain/demo-account.rules.js';
import { sendMdtSms } from '../auth/data/mdt-sms.client.js';
import * as authRepo from '../auth/auth.repository.js';
import { findByUserId } from '../user/user.repository.js';
import { bustPortfolioTeamMediaCache } from '../coach-portfolio/api/public-team-media.service.js';
import * as repo from './testimonials.repository.js';
import {
  WEBSITE_DISPLAY_CONSENT_FLAG,
  WEBSITE_DISPLAY_OTP_CONTACT_TYPE,
  WEBSITE_DISPLAY_OTP_MINUTES,
  websiteDisplayOtpRecipientKey,
  canRequestDisplayConsent,
  hasWebsiteDisplayConsent,
  maskPhoneForDisplay,
  normalizeMemberPhoneToE164,
  parseWebsiteDisplayAgreed,
} from './domain/websiteDisplayConsent.rules.js';

function featureDisabled() {
  throw new ValidationError(404, 'Feature not enabled');
}

function otpExpiryIst(minutesFromNow) {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const expiresAt = new Date(now.getTime() + istOffset + minutesFromNow * 60 * 1000);
  return expiresAt.toISOString().replace('T', ' ').replace('Z', '').substring(0, 23);
}

function requirePositiveUserId(raw) {
  const userId = Number(raw);
  if (!Number.isFinite(userId) || userId <= 0) {
    throw new ValidationError(400, 'userId is required');
  }
  return userId;
}

/**
 * Bust portfolio team-media cache for every upline of this member (CoachId walk).
 * @param {number|string} memberUserId
 * @param {number|string|null} [knownCoachId]
 */
export async function bustUplinePortfolioCaches(memberUserId, knownCoachId = null) {
  // Owner gate: this user's own /coach page also depends on their consent_at.
  bustPortfolioTeamMediaCache(memberUserId);

  const startCoach = Number(knownCoachId);
  if (Number.isFinite(startCoach) && startCoach > 0) {
    bustPortfolioTeamMediaCache(startCoach);
  }

  let current = Number(memberUserId);
  const seen = new Set();
  for (let i = 0; i < 40 && Number.isFinite(current) && current > 0; i += 1) {
    if (seen.has(current)) break;
    seen.add(current);
    let coachId = null;
    try {
      const info = await repo.findCoachIdForUser(current);
      coachId = Number(info?.coachId);
    } catch {
      break;
    }
    if (!Number.isFinite(coachId) || coachId <= 0) break;
    bustPortfolioTeamMediaCache(coachId);
    current = coachId;
  }
}

  async function deliverMemberDisplayConsentOtp({ userId, testimonialId, memberPhone }) {
    const e164 = normalizeMemberPhoneToE164(memberPhone);
    if (!e164) {
      throw new ValidationError(400, 'Add a mobile number on your profile to receive the consent OTP.');
    }
    const isDemo = isDemoPhone(e164);
    if (!isDemo) {
      const configGaps = getMdtSmsConfigGaps();
      if (configGaps.length > 0) {
        throw new ValidationError(503, `SMS service misconfigured: set ${configGaps.join(', ')} in backend env.`);
      }
    }

    const recipientKey = websiteDisplayOtpRecipientKey(userId, testimonialId);
    await authRepo.deactivateActiveOtps(recipientKey, WEBSITE_DISPLAY_OTP_CONTACT_TYPE);
    const otp = isDemo ? DEMO_LOGIN_OTP : generateOtpForContactType('phone');
    const otpHash = await bcrypt.hash(otp, 10);
    await authRepo.insertOtpToken({
      Recipient: recipientKey,
      OTPHash: otpHash,
      ExpiresAt: otpExpiryIst(WEBSITE_DISPLAY_OTP_MINUTES),
      ContactType: WEBSITE_DISPLAY_OTP_CONTACT_TYPE,
      IsActive: true,
      CreatedAt: nowUtc(),
    });

      if(!isDemo) {
        await sendMdtSms({ e164, message: buildMdtOtpMessage(otp) });
      }
  logger.info('[testimonials.display-consent] OTP SMS dispatched', {
        userId,
        testimonialId,
        phoneHint: maskPhoneForLog(e164),
        isDemo,
      });

      return { maskedPhone: maskPhoneForDisplay(e164), isDemo };
    }

/**
 * After coach content verify — if member already agreed, send display-consent SMS OTP.
 * Best-effort; never throws to callers.
 * @param {object} row testimonials row after verify
 */
export async function maybeAutoSendDisplayConsentOtp(row) {
      if (!isEnabled(WEBSITE_DISPLAY_CONSENT_FLAG)) return;
      if (!row || hasWebsiteDisplayConsent(row)) return;
      if (!canRequestDisplayConsent(row)) return;
      if (!(row.website_display_agreed === true || row.website_display_agreed === 1)) return;

      try {
        const userId = Number(row.user_id);
          const user = await findByUserId(userId, '"UserId", "UserName", "PhoneNumber"');
          const e164 = normalizeMemberPhoneToE164(user?.PhoneNumber);
          if (!e164) {
            logger.warn('[testimonials.display-consent] auto-send skipped — no member mobile number', { userId });
            return;
          }
          await deliverMemberDisplayConsentOtp({
            userId,
            testimonialId: row.id,
            memberPhone: e164,
          });
            logger.info('[testimonials.display-consent] auto SMS OTP sent to member', {
              userId,
              testimonialId: row.id,
            });
          } catch (err) {
            logger.warn('[testimonials.display-consent] auto-send failed', {
              testimonialId: row?.id,
              message: err?.message || String(err),
            });
          }
        }

        /**
         * Member requests (or re-requests) display-consent mobile SMS OTP.
         */
        export async function requestWebsiteDisplayConsentOtp(rawBody = {}) {
          if (!isEnabled(WEBSITE_DISPLAY_CONSENT_FLAG)) featureDisabled();
          const userId = requirePositiveUserId(rawBody.userId);
          const agreed = parseWebsiteDisplayAgreed(rawBody.websiteDisplayAgreed ?? true);

          const row = await repo.findByUserId(userId);
          if (!row) throw new ValidationError(404, 'Testimonial not found');
          if (!canRequestDisplayConsent(row)) {
            throw new ValidationError(
              422,
              'Your Transformation must be verified by your coach before website display consent.',
            );
          }
          const isRevoke = String(rawBody.action || '').trim().toLowerCase() === 'revoke';
          if (isRevoke) {
            if (!hasWebsiteDisplayConsent(row)) {
              throw new ValidationError(409, 'Consent is not currently active.');
            }
          } else {
            if (hasWebsiteDisplayConsent(row)) {
              throw new ValidationError(409, 'Already consented — your Transformation can show on upline websites.');
            }
            if (!agreed) {
              throw new ValidationError(
                400,
                'Tick the agreement checkbox to display on all your Upline websites.',
              );
            }

            if (!(row.website_display_agreed === true || row.website_display_agreed === 1)) {
              await repo.updateTestimonial(row.id, {
                websiteDisplayAgreed: true,
                websiteDisplayConsentRevokedAt: null,
              });
            }
          }

            const user = await findByUserId(userId, '"UserId", "UserName", "PhoneNumber"');
            const e164 = normalizeMemberPhoneToE164(user?.PhoneNumber);
            if (!e164) {
              throw new ValidationError(400, 'Add a mobile number on your profile to receive the consent OTP.');
            }

              const { maskedPhone, isDemo } = await deliverMemberDisplayConsentOtp({
                userId,
                testimonialId: row.id,
                memberPhone: e164,
              });

              return {
                httpStatus: 200,
                body: {
                  success: true,
                  otpSent: true,
                  channel: 'sms',
                  maskedPhone,
                  isDemo,
                  expiresInMinutes: WEBSITE_DISPLAY_OTP_MINUTES,
                  message: `We sent a 4-digit OTP via SMS to ${maskedPhone}. Enter it to show your Transformation on all upline websites.`,
                },
              };
            }

/**
 * Member verifies display-consent SMS OTP → sets consent_at.
 */
export async function verifyWebsiteDisplayConsentOtp(rawBody = {}) {
              if (!isEnabled(WEBSITE_DISPLAY_CONSENT_FLAG)) featureDisabled();
              const userId = requirePositiveUserId(rawBody.userId);
              const code = String(rawBody.otp || '').trim();
                if (!isValidSmsOtp(code)) {
                  throw new ValidationError(400, 'Enter the 4-digit OTP sent to your mobile number');
                }

                const row = await repo.findByUserId(userId);
                if (!row) throw new ValidationError(404, 'Testimonial not found');
                if (!canRequestDisplayConsent(row)) {
                  throw new ValidationError(422, 'Coach verification is required before website consent.');
                }
                const isRevoke = String(rawBody.action || '').trim().toLowerCase() === 'revoke';
                if (!isRevoke && hasWebsiteDisplayConsent(row)) {
                  return {
                    httpStatus: 200,
                    body: {
                      success: true,
                      alreadyConsented: true,
                      websiteDisplayConsentAt: row.website_display_consent_at,
                      message: 'Already consented.',
                    },
                  };
                }
                if (isRevoke && !hasWebsiteDisplayConsent(row)) {
                  return {
                    httpStatus: 200,
                    body: {
                      success: true,
                      revoked: true,
                      message: 'Consent already removed.',
                    },
                  };
                }

                const otpData = await authRepo.fetchActiveOtp(
                  websiteDisplayOtpRecipientKey(userId, row.id),
                  WEBSITE_DISPLAY_OTP_CONTACT_TYPE,
                );
                if (!otpData) {
                  throw new ValidationError(422, 'No active code found. Tap Resend OTP to send a new SMS.');
                }
                const now = new Date();
                const istOffset = 5.5 * 60 * 60 * 1000;
                const currentIST = new Date(now.getTime() + istOffset);
                const expiresAt = new Date(`${otpData.ExpiresAt}Z`);
                if (currentIST > expiresAt) {
                  throw new ValidationError(422, 'OTP expired. Tap Resend OTP to send a new SMS.');
                }
                const valid = await bcrypt.compare(code, otpData.OTPHash);
                if (!valid) throw new ValidationError(422, 'Invalid OTP. Check the SMS sent to your mobile and try again.');
                await authRepo.markOtpVerified(otpData.ID);

                if (isRevoke) {
                  const revokedAt = nowUtc();
                  await repo.updateTestimonial(row.id, {
                    websiteDisplayAgreed: false,
                    websiteDisplayConsentAt: null,
                    websiteDisplayConsentRevokedAt: revokedAt,
                  });
                  await bustUplinePortfolioCaches(userId, row.coach_id);
                  logger.info('[testimonials.display-consent] revoked via otp', {
                    userId,
                    testimonialId: row.id,
                  });
                  return {
                    httpStatus: 200,
                    body: {
                      success: true,
                      revoked: true,
                      websiteDisplayConsentAt: null,
                      websiteDisplayConsentRevokedAt: revokedAt,
                      message: 'Consent removed.',
                    },
                  };
                }

                const consentAt = nowUtc();
                await repo.updateTestimonial(row.id, {
                  websiteDisplayAgreed: true,
                  websiteDisplayConsentAt: consentAt,
                  websiteDisplayConsentRevokedAt: null,
                });

                await bustUplinePortfolioCaches(userId, row.coach_id);

                logger.info('[testimonials.display-consent] consented', {
                  userId,
                  testimonialId: row.id,
                });

                return {
                  httpStatus: 200,
                  body: {
                    success: true,
                    websiteDisplayConsentAt: consentAt,
                    message: 'Consent saved. Your Transformation can now appear on all upline websites.',
                  },
                };
              }

              /**
               * Member revokes website display — immediate hide on upline sites.
               */
              export async function revokeWebsiteDisplayConsent(rawBody = {}) {
                if (!isEnabled(WEBSITE_DISPLAY_CONSENT_FLAG)) featureDisabled();
                const userId = requirePositiveUserId(rawBody.userId);

                const row = await repo.findByUserId(userId);
                if (!row) throw new ValidationError(404, 'Testimonial not found');

                await repo.updateTestimonial(row.id, {
                  websiteDisplayAgreed: false,
                  websiteDisplayConsentAt: null,
                  websiteDisplayConsentRevokedAt: nowUtc(),
                });

                try {
                  await authRepo.deactivateActiveOtps(
                    websiteDisplayOtpRecipientKey(userId, row.id),
                    WEBSITE_DISPLAY_OTP_CONTACT_TYPE,
                  );
                } catch {
                  /* non-fatal */
                }

                await bustUplinePortfolioCaches(userId, row.coach_id);

                return {
                  httpStatus: 200,
                  body: {
                    success: true,
                    message: 'Removed from upline websites.',
                  },
                };
              }
