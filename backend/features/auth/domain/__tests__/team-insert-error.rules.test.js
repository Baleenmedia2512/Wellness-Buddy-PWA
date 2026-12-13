import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPhoneDuplicateRaceError,
  isUserIdUniqueViolation,
  toTeamInsertError,
} from '../team-insert-error.rules.js';

describe('team-insert-error.rules', () => {
  it('identifies idx_team_table_userid_unique collisions separately from phone duplicates', () => {
    const userIdErr = {
      code: '1062',
      message: "Invalid `prisma.$executeRawUnsafe()` invocation: Raw query failed. Code: `1062`. Message: `Duplicate entry '922050' for key 'idx_team_table_userid_unique'`",
    };
    assert.equal(isUserIdUniqueViolation(userIdErr), true);
    assert.equal(isPhoneDuplicateRaceError(userIdErr), false);

    const wrapped = toTeamInsertError(userIdErr);
    assert.ok(wrapped instanceof Error);
    assert.equal(wrapped.code, '1062');
    assert.match(wrapped.message, /team_userid_counter out of sync/);
  });

  it('treats other 1062 errors (e.g. PhoneNumber) as phone duplicate races', () => {
    const phoneErr = {
      code: '1062',
      message: "Duplicate entry '9876543210' for key 'team_table.uq_team_table_phone'",
    };
    assert.equal(isUserIdUniqueViolation(phoneErr), false);
    assert.equal(isPhoneDuplicateRaceError(phoneErr), true);
  });

  it('ignores non-1062 errors', () => {
    const connErr = { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' };
    assert.equal(isUserIdUniqueViolation(connErr), false);
    assert.equal(isPhoneDuplicateRaceError(connErr), false);
    const wrapped = toTeamInsertError(connErr);
    assert.ok(wrapped instanceof Error);
    assert.equal(wrapped.code, 'ECONNREFUSED');
  });
});
