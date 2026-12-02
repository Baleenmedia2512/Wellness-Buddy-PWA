/**
 * Public "Book a Consultation" — validate visitor payload + build coach email.
 * Pure domain (no I/O).
 */
import { escapeHtml } from './html-escape.js';

export const DEFAULT_BOOK_NOTE = 'I would like to consult for my weight loss programme';

const NAME_MAX = 60;
const PHONE_MAX = 15;
const NOTE_MAX = 240;

function cleanLine(value, fallback = '') {
  const text = String(value || '').replace(/[\r\n]+/g, ' ').trim();
  return text || fallback;
}

/**
 * @param {unknown} raw
 * @returns {string|null} digits only, or null if empty/invalid length
 */
export function normalizeBookPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 8 || digits.length > PHONE_MAX) return null;
  return digits;
}

/**
 * @param {{ publicSlug?: unknown, name?: unknown, phone?: unknown, note?: unknown }} body
 * @returns {{
 *   ok: true,
 *   publicSlug: string,
 *   name: string,
 *   phone: string,
 *   note: string,
 * } | { ok: false, message: string }}
 */
export function parseBookConsultationInput(body = {}) {
  const publicSlug = String(body.publicSlug || '').trim().toLowerCase();
  const name = cleanLine(body.name).slice(0, NAME_MAX);
  const phone = normalizeBookPhone(body.phone);
  const noteRaw = cleanLine(body.note);
  const note = (noteRaw || DEFAULT_BOOK_NOTE).slice(0, NOTE_MAX);

  if (!publicSlug) {
    return { ok: false, message: 'Invalid page' };
  }
  if (!name) {
    return { ok: false, message: 'Enter your name' };
  }
  if (!phone) {
    return { ok: false, message: 'Enter a valid phone number' };
  }
  return { ok: true, publicSlug, name, phone, note };
}

/**
 * Prefer centre business email; optional account email fallback.
 * @param {{ businessEmail?: string|null, accountEmail?: string|null }} opts
 * @returns {string|null}
 */
export function resolveCoachEnquiryEmail({ businessEmail, accountEmail } = {}) {
  const primary = String(businessEmail || '').trim().toLowerCase();
  if (primary.includes('@')) return primary;
  const fallback = String(accountEmail || '').trim().toLowerCase();
  if (fallback.includes('@')) return fallback;
  return null;
}

/**
 * @param {{
 *   coachName?: string,
 *   visitorName: string,
 *   visitorPhone: string,
 *   note: string,
 *   publicSlug?: string,
 * }} input
 */
export function buildBookConsultationEmail(input = {}) {
  const coachName = cleanLine(input.coachName, 'Coach');
  const visitorName = cleanLine(input.visitorName, 'Visitor');
  const visitorPhone = cleanLine(input.visitorPhone);
  const note = cleanLine(input.note, DEFAULT_BOOK_NOTE);
  const publicSlug = cleanLine(input.publicSlug);

  const subject = `Consultation request — ${visitorName}`;
  const text = [
    `Hi ${coachName},`,
    '',
    'You have a new consultation request from your Wellness Valley website.',
    '',
    `Message: ${note}`,
    '',
    `Name: ${visitorName}`,
    `Phone: ${visitorPhone}`,
    publicSlug ? `Page: /coach/${publicSlug}` : null,
    '',
    'Please contact them to confirm the appointment.',
  ].filter((line) => line != null).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f7f5;font-family:Arial,Helvetica,sans-serif;color:#1a2e24;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f7f5;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #d7e4dc;">
        <tr><td style="background:#1b6b45;color:#ffffff;padding:18px 22px;font-size:18px;font-weight:700;">
          New consultation request
        </td></tr>
        <tr><td style="padding:22px;">
          <p style="margin:0 0 12px;font-size:15px;line-height:1.5;">Hi ${escapeHtml(coachName)},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">
            You have a new consultation request from your Wellness Valley website.
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f7f5;border-radius:8px;border:1px dashed #9bbfac;">
            <tr><td style="padding:14px 16px;font-size:14px;line-height:1.55;">
              <strong>Message</strong><br>${escapeHtml(note)}
            </td></tr>
          </table>
          <p style="margin:16px 0 0;font-size:14px;line-height:1.55;">
            <strong>Name:</strong> ${escapeHtml(visitorName)}<br>
            <strong>Phone:</strong> ${escapeHtml(visitorPhone)}
            ${publicSlug ? `<br><strong>Page:</strong> /coach/${escapeHtml(publicSlug)}` : ''}
          </p>
          <p style="margin:16px 0 0;font-size:13px;color:#5a7266;line-height:1.45;">
            Please contact them to confirm the appointment.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}
