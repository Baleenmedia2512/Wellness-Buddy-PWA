import { getMysqlClient } from '../../utils/mysqlClient.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import { DateTime } from 'luxon';
import {
  buildPhoneLookupVariants,
  pickBestPhoneLookupCandidate,
} from './domain/phone-identity.rules.js';
import {
  isPhoneDuplicateRaceError,
  toTeamInsertError,
} from './domain/team-insert-error.rules.js';

export async function deactivateActiveOtps(recipient, contactType) {
  const db = getMysqlClient();
  const { error } = await db
    .from('otp_tokens_table')
    .update({ IsActive: false })
    .eq('"Recipient"', recipient)
    .eq('"ContactType"', contactType)
    .eq('"IsActive"', true);
  if (error) throw error;
}

export async function insertOtpToken(payload) {
  const db = getMysqlClient();
  const { error } = await db.from('otp_tokens_table').insert(payload);
  if (error) throw error;
}

export async function fetchActiveOtp(recipient, contactType) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('otp_tokens_table')
    .select('"ID", "OTPHash", "ExpiresAt"')
    .eq('"Recipient"', recipient)
    .eq('"ContactType"', contactType)
    .eq('"IsActive"', true)
    .order('"ID"', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data && data.length > 0 ? data[0] : null;
}

/**
 * Returns true if the given recipient has a verified OTP within the past
 * 15 minutes. Used by the delete-account endpoint to enforce that the OTP
 * flow was completed server-side before data destruction.
 */
export async function fetchRecentlyVerifiedOtp(recipient, contactType) {
  const db = getMysqlClient();
  // CreatedAt is stored as UTC (nowUtc). Compare against a UTC cutoff — the old
  // IST-offset hack made fresh verifications look older than the cutoff window.
  const cutoffUtc = DateTime.utc().minus({ minutes: 15 }).toISO();

  const { data, error } = await db
    .from('otp_tokens_table')
    .select('"ID"')
    .eq('"Recipient"', recipient)
    .eq('"ContactType"', contactType)
    .eq('"Verified"', true)
    .gte('"CreatedAt"', cutoffUtc)
    .limit(1);
  if (error) throw error;
  return !!(data && data.length > 0);
}

export async function markOtpVerified(id) {
  const db = getMysqlClient();
  const { error } = await db
    .from('otp_tokens_table')
    .update({ Verified: true, IsActive: false })
    .eq('"ID"', id);
  if (error) throw error;
}

export async function findUserByEmail(recipient) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('*')
    .ilike('Email', recipient)
    .limit(1);
  if (error) throw error;
  return data && data.length > 0 ? data[0] : null;
}

export async function findUserByEmailLite(recipient) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"UserId", "UserName", "Email", "Status"')
    .ilike('Email', recipient)
    .limit(1);
  if (error) throw error;
  return data && data.length > 0 ? data[0] : null;
}

export async function findUserById(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('*')
    .eq('UserId', Number(userId))
    .limit(1);
  if (error) throw error;
  return data && data.length > 0 ? data[0] : null;
}

// Phone-based lookups — team_table.PhoneNumber (legacy 10-digit or E.164).
// Collect all variant matches, then prefer Active BCM leads with profile data.
export async function findUserByPhone(phone) {
  const db = getMysqlClient();
  const variants = buildPhoneLookupVariants(phone);
  const matches = [];

  for (const variant of variants) {
    const { data, error } = await db
      .from('team_table')
      .select('*')
      .eq('PhoneNumber', variant)
      .order('UserId', { ascending: true })
      .limit(5);
    if (error) throw error;
    if (data?.length) matches.push(...data);
  }

  return pickBestPhoneLookupCandidate(matches);
}

export async function insertUser(payload) {
  const db = getMysqlClient();
  const { data, error } = await db.from('team_table').insert(payload).select().single();
  if (error) throw toTeamInsertError(error);
  return data;
}

export async function updateUserConsent(userId, fields) {
  const db = getMysqlClient();
  const { error } = await db
    .from('team_table')
    .update(fields)
    .eq('UserId', userId);
  if (error) throw error;
}

/**
 * Insert a new user keyed on phone number (race-condition-safe).
 *
 * The plain find → insert pattern has a TOCTOU gap: two simultaneous verify-otp
 * requests for the same new number both find null, then both attempt to insert,
 * and the second insert hits the UNIQUE index on PhoneNumber (migration 0013).
 *
 * This function converts that constraint error (MySQL code 1062) into a
 * transparent re-fetch, so callers always receive a stable row regardless of
 * which request won the race.
 *
 * Returns { row: teamTableRow, isNewUser: boolean }.
 */
export async function findOrInsertUserByPhone(payload, phone) {
  const db = getMysqlClient();
  const { data, error } = await db.from('team_table').insert(payload).select().single();
  if (!error) return { row: data, isNewUser: true };

    // Unique constraint violation on PhoneNumber — a concurrent request just created this row.
    // Never treat a UserId counter collision (idx_team_table_userid_unique) as a phone race.
    if (isPhoneDuplicateRaceError(error)) {
      const existing = await findUserByPhone(phone);
      if (existing) return { row: existing, isNewUser: false };
      // Extremely rare: constraint hit but row not found (e.g. partial index edge case).
      // Surface the original error for diagnosis rather than silently failing.
    }
    throw toTeamInsertError(error);
  }
