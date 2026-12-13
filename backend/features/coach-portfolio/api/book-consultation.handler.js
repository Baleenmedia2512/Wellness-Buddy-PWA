/**
 * Public (unauthenticated) Book a Consultation → email the coach.
 */
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { sendTransactionalMail } from '../../../shared/lib/smtp-mail.js';
import logger from '../../../shared/lib/logger.js';
import * as userRepo from '../../user/user.repository.js';
import * as submissionRepo from '../data/submission.repo.js';
import { canShowPublicPortfolio } from '../domain/public-page.rules.js';
import { isValidCoachPublicSlug } from '../domain/slug.rules.js';
import { resolveLiveFormJson } from '../domain/submission.rules.js';
import { PORTFOLIO_FLAG } from '../domain/access.rules.js';
import {
  buildBookConsultationEmail,
  parseBookConsultationInput,
  resolveCoachEnquiryEmail,
} from '../domain/bookConsultation.rules.js';

/**
 * POST body: { publicSlug, name, phone, note? }
 */
export async function submitBookConsultation(req) {
  if (!isEnabled(PORTFOLIO_FLAG)) {
    throw new ValidationError(404, 'Coach Website is not available');
  }

  const parsed = parseBookConsultationInput(req?.body);
  if (!parsed.ok) {
    throw new ValidationError(400, parsed.message);
  }
  if (!isValidCoachPublicSlug(parsed.publicSlug)) {
    throw new ValidationError(400, 'Invalid page');
  }

  const row = await submissionRepo.findPublishedByPublicSlug(parsed.publicSlug);
  if (!row || !canShowPublicPortfolio(row)) {
    throw new ValidationError(404, 'Page not found');
  }

  const form = resolveLiveFormJson(row);
  let accountEmail = null;
  try {
    const owner = await userRepo.findByUserId(row.userId, '"UserId", "Email"');
    accountEmail = owner?.Email || null;
  } catch (err) {
    logger.warn('[coach-portfolio] book consultation owner email lookup failed', {
      message: err?.message,
    });
  }

  const to = resolveCoachEnquiryEmail({
    businessEmail: form?.center?.businessEmail,
    accountEmail,
  });
  if (!to) {
    throw new ValidationError(
      400,
      'Coach email is not set yet. Please use Call or WhatsApp on this page.',
    );
  }

  const coachName = String(
    form?.personal?.fullName
    || form?.mediaBrand?.websiteDisplayName
    || row.userName
    || 'Coach',
  ).trim();

  const mail = buildBookConsultationEmail({
    coachName,
    visitorName: parsed.name,
    visitorPhone: parsed.phone,
    note: parsed.note,
    publicSlug: row.publicSlug || parsed.publicSlug,
  });

  try {
    await sendTransactionalMail({
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  } catch (err) {
    logger.error('[coach-portfolio] book consultation email failed', {
      publicSlug: parsed.publicSlug,
      message: err?.message,
    });
    throw new ValidationError(502, 'Could not send your request. Please try again in a moment.');
  }

  logger.info('[coach-portfolio] book consultation emailed', {
    publicSlug: parsed.publicSlug,
  });

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        submitted: true,
        message: 'Your request submitted',
      },
    },
  };
}
