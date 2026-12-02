/**
 * Classification rules for MySQL unique-constraint failures on team_table inserts.
 */

const USER_ID_UNIQUE_KEY = 'idx_team_table_userid_unique';

/**
 * True when a MySQL error is a 1062 duplicate collision on team_table.UserId.
 * @param {{ code?: unknown, message?: unknown } | null | undefined} err
 * @returns {boolean}
 */
export function isUserIdUniqueViolation(err) {
  if (String(err?.code ?? '') !== '1062') return false;
  return String(err?.message ?? '').toLowerCase().includes(USER_ID_UNIQUE_KEY);
}

/**
 * True when a MySQL 1062 error indicates a concurrent duplicate insert on a
 * contact column (e.g. PhoneNumber) rather than a UserId counter collision.
 * @param {{ code?: unknown, message?: unknown } | null | undefined} err
 * @returns {boolean}
 */
export function isPhoneDuplicateRaceError(err) {
  return String(err?.code ?? '') === '1062' && !isUserIdUniqueViolation(err);
}

/**
 * Normalize a team_table insert error into an Error while preserving code/cause.
 * Flags UserId counter collisions explicitly for server logs.
 * @param {{ code?: unknown, message?: unknown } | unknown} err
 * @returns {Error}
 */
export function toTeamInsertError(err) {
  if (isUserIdUniqueViolation(err)) {
    return Object.assign(
      new Error('team_userid_counter out of sync with team_table (idx_team_table_userid_unique)'),
      { code: err.code, cause: err },
    );
  }
  if (err instanceof Error) return err;
  const wrapped = new Error(String(err?.message || 'team_table insert failed'));
  if (err && typeof err === 'object' && err.code != null) {
    wrapped.code = err.code;
  }
  return wrapped;
}
