import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCESS_MODE_EXACT,
  ACCESS_MODE_MIN,
  REPOSITORY_QUOTA_BYTES,
  assertQuotaAllows,
  buildRepositoryStorageKey,
  canUploadRepository,
  normalizeAccessRule,
  positionAllowsAccess,
} from '../domain/repository.rules.js';

describe('repository.rules', () => {
  it('allows upload for admin/developer only', () => {
    assert.equal(canUploadRepository('admin'), true);
    assert.equal(canUploadRepository('developer'), true);
    assert.equal(canUploadRepository('coach'), false);
    assert.equal(canUploadRepository('user'), false);
  });

  it('defaults access to ASSOCIATE min via preset', () => {
    const rule = normalizeAccessRule({ presetId: 'associate-above' });
    assert.equal(rule.ok, true);
    assert.equal(rule.mode, ACCESS_MODE_MIN);
    assert.equal(rule.positionCode, 'ASSOCIATE');
  });

  it('includes All & above as GUEST min preset', () => {
    const rule = normalizeAccessRule({ presetId: 'guest-above' });
    assert.equal(rule.ok, true);
    assert.equal(rule.mode, ACCESS_MODE_MIN);
    assert.equal(rule.positionCode, 'GUEST');
    assert.equal(
      positionAllowsAccess('PC', { accessMode: ACCESS_MODE_MIN, accessPositionCode: 'GUEST' }),
      true,
    );
  });

  it('supports exact individual community position', () => {
    const rule = normalizeAccessRule({ mode: ACCESS_MODE_EXACT, positionCode: 'WT' });
    assert.equal(rule.ok, true);
    assert.equal(rule.mode, ACCESS_MODE_EXACT);
    assert.equal(rule.positionCode, 'WT');
  });

  it('supports multi exact community positions', () => {
    const rule = normalizeAccessRule({
      mode: ACCESS_MODE_EXACT,
      positionCodes: ['WT', 'AWT', 'GET'],
    });
    assert.equal(rule.ok, true);
    assert.equal(rule.mode, ACCESS_MODE_EXACT);
    assert.equal(rule.positionCode, 'WT,AWT,GET');
    assert.deepEqual(rule.positionCodes, ['WT', 'AWT', 'GET']);
    assert.equal(
      positionAllowsAccess('AWT', {
        accessMode: ACCESS_MODE_EXACT,
        accessPositionCode: 'WT,AWT,GET',
      }),
      true,
    );
    assert.equal(
      positionAllowsAccess('PC', {
        accessMode: ACCESS_MODE_EXACT,
        accessPositionCode: 'WT,AWT,GET',
      }),
      false,
    );
  });

  it('rejects exact mode with no positions selected', () => {
    const rule = normalizeAccessRule({ mode: ACCESS_MODE_EXACT, positionCodes: [] });
    assert.equal(rule.ok, false);
  });

  it('positionAllowsAccess respects min and exact', () => {
    assert.equal(
      positionAllowsAccess('WT', { accessMode: ACCESS_MODE_MIN, accessPositionCode: 'ASSOCIATE' }),
      true,
    );
    assert.equal(
      positionAllowsAccess('PC', { accessMode: ACCESS_MODE_MIN, accessPositionCode: 'ASSOCIATE' }),
      false,
    );
    assert.equal(
      positionAllowsAccess('WT', { accessMode: ACCESS_MODE_EXACT, accessPositionCode: 'WT' }),
      true,
    );
    assert.equal(
      positionAllowsAccess('AWT', { accessMode: ACCESS_MODE_EXACT, accessPositionCode: 'WT' }),
      false,
    );
  });

  it('quota is a fixed pool (no monthly refill semantics)', () => {
    const used = 80 * 1024 * 1024;
    const ok = assertQuotaAllows(used, 10 * 1024 * 1024);
    assert.equal(ok.ok, true);
    const over = assertQuotaAllows(used, 30 * 1024 * 1024);
    assert.equal(over.ok, false);
    assert.equal(REPOSITORY_QUOTA_BYTES, 100 * 1024 * 1024);
  });

  it('builds repository storage keys', () => {
    const key = buildRepositoryStorageKey({
      ownerUserId: 42,
      hash: 'abc123def456',
      extension: 'pdf',
    });
    assert.equal(key, 'repository/42/abc123def456.pdf');

    const k1 = buildRepositoryStorageKey({
      ownerUserId: 42,
      hash: 'abc123def456',
      extension: 'pdf',
      uniqueId: 'm1abc-01ff',
    });
    const k2 = buildRepositoryStorageKey({
      ownerUserId: 42,
      hash: 'abc123def456',
      extension: 'pdf',
      uniqueId: 'm1abc-02ee',
    });
    assert.equal(k1, 'repository/42/abc123def456-m1abc-01ff.pdf');
    assert.equal(k2, 'repository/42/abc123def456-m1abc-02ee.pdf');
    assert.notEqual(k1, k2);
  });
});
