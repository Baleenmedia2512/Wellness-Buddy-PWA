import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCESS_MODE_EXACT,
  ACCESS_MODE_MIN,
  REPOSITORY_DEFAULT_PAGE_SIZE,
  REPOSITORY_LEGACY_LIST_LIMIT,
  REPOSITORY_QUOTA_BYTES,
  REPOSITORY_RESOURCE_LINK,
  assertQuotaAllows,
  buildRepositoryLinkStorageKey,
  buildRepositoryPaginationMeta,
  buildRepositoryStorageKey,
  buildRepositoryUplineDeleteEmail,
  canUploadRepository,
  evaluateRepositoryDeleteAccess,
  isRepositoryOrgUploader,
  isRepositoryOwnerLibraryVisible,
  isRepositoryPremiumUploadRole,
  isRepositoryUploadEligible,
  normalizeAccessRule,
  normalizeExternalUrl,
  normalizeLinkTitle,
  normalizeRepositoryPagination,
  normalizeRepositorySuggestQuery,
  positionAllowsAccess,
  REPOSITORY_SUGGEST_LIMIT,
  toPublicRepositoryFile,
} from '../domain/repository.rules.js';

describe('repository.rules', () => {
  it('allows org upload for admin/developer and premium coach when entitled', () => {
    assert.equal(isRepositoryOrgUploader('admin'), true);
    assert.equal(isRepositoryOrgUploader('coach'), false);
    assert.equal(isRepositoryPremiumUploadRole('coach'), true);
    assert.equal(isRepositoryPremiumUploadRole('upline'), true);
    assert.equal(isRepositoryUploadEligible('coach'), true);
    assert.equal(isRepositoryUploadEligible('user'), false);
    assert.equal(canUploadRepository('admin'), true);
    assert.equal(canUploadRepository('developer'), true);
    assert.equal(canUploadRepository('coach'), false);
    assert.equal(canUploadRepository('coach', { entitled: true }), true);
    assert.equal(canUploadRepository('user', { entitled: true }), false);
  });

  it('hides coach/upline Library uploads when not Premium/trial today', () => {
    assert.equal(isRepositoryOwnerLibraryVisible('admin'), true);
    assert.equal(isRepositoryOwnerLibraryVisible('developer'), true);
    assert.equal(isRepositoryOwnerLibraryVisible('coach', { entitled: true }), true);
    assert.equal(isRepositoryOwnerLibraryVisible('coach', { entitled: false }), false);
    assert.equal(isRepositoryOwnerLibraryVisible('upline', { entitled: false }), false);
    assert.equal(isRepositoryOwnerLibraryVisible('user', { entitled: true }), false);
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

  it('allows delete for uploader, upline, and admin/developer (blocks downlines and sidelines)', () => {
    const ownerRes = evaluateRepositoryDeleteAccess({
      viewerUserId: 100,
      ownerUserId: 100,
      uplineUserIds: [50, 10],
    });
    assert.deepEqual(ownerRes, { allowed: true, reason: 'owner', notifyOwner: false });

    const uplineRes = evaluateRepositoryDeleteAccess({
      viewerUserId: 50,
      ownerUserId: 100,
      uplineUserIds: [50, 10],
    });
    assert.deepEqual(uplineRes, { allowed: true, reason: 'upline', notifyOwner: true });

    const adminRes = evaluateRepositoryDeleteAccess({
      viewerUserId: 1,
      ownerUserId: 100,
      uplineUserIds: [50, 10],
      viewerRole: 'admin',
    });
    assert.deepEqual(adminRes, { allowed: true, reason: 'admin', notifyOwner: false });

    const developerRes = evaluateRepositoryDeleteAccess({
      viewerUserId: 2,
      ownerUserId: 100,
      uplineUserIds: [],
      viewerRole: 'developer',
    });
    assert.deepEqual(developerRes, { allowed: true, reason: 'admin', notifyOwner: false });

    const downlineRes = evaluateRepositoryDeleteAccess({
      viewerUserId: 200,
      ownerUserId: 100,
      uplineUserIds: [50, 10],
    });
    assert.deepEqual(downlineRes, { allowed: false, reason: 'forbidden', notifyOwner: false });

    const sidelineRes = evaluateRepositoryDeleteAccess({
      viewerUserId: 101,
      ownerUserId: 100,
      uplineUserIds: [50, 10],
    });
    assert.deepEqual(sidelineRes, { allowed: false, reason: 'forbidden', notifyOwner: false });
  });

  it('normalizes page sizes to 5/10/20 and keeps legacy limit when page params missing', () => {
    const legacy = normalizeRepositoryPagination({});
    assert.equal(legacy.mode, 'legacy');
    assert.equal(legacy.limit, REPOSITORY_LEGACY_LIST_LIMIT);

    const paged = normalizeRepositoryPagination({ page: 2, pageSize: 10 });
    assert.equal(paged.mode, 'paged');
    assert.equal(paged.page, 2);
    assert.equal(paged.pageSize, 10);
    assert.equal(paged.offset, 10);

    const invalidSize = normalizeRepositoryPagination({ page: 1, pageSize: 99 });
    assert.equal(invalidSize.pageSize, REPOSITORY_DEFAULT_PAGE_SIZE);

    const meta = buildRepositoryPaginationMeta({ page: 2, pageSize: 5, total: 12 });
    assert.equal(meta.totalPages, 3);
    assert.equal(meta.hasNextPage, true);
    assert.equal(meta.hasPreviousPage, true);
  });

  it('normalizes http(s) resource links and rejects unsafe schemes', () => {
    const ok = normalizeExternalUrl('https://example.com/path?q=1');
    assert.equal(ok.ok, true);
    assert.equal(ok.host, 'example.com');
    assert.ok(ok.url.startsWith('https://example.com/'));

    const httpOk = normalizeExternalUrl('http://docs.example.org/a');
    assert.equal(httpOk.ok, true);

    assert.equal(normalizeExternalUrl('javascript:alert(1)').ok, false);
    assert.equal(normalizeExternalUrl('ftp://files.example.com/a').ok, false);
    assert.equal(normalizeExternalUrl('not a url').ok, false);
    assert.equal(normalizeExternalUrl('').ok, false);

    assert.equal(normalizeLinkTitle(' Team Guide ', 'example.com'), 'Team Guide');
    assert.equal(normalizeLinkTitle('', 'example.com'), 'example.com');

    const linkKey = buildRepositoryLinkStorageKey({
      ownerUserId: 7,
      uniqueId: 'abc-01',
    });
    assert.equal(linkKey, 'repository/7/link-abc-01.url');

    const publicLink = toPublicRepositoryFile({
      id: 9,
      ownerUserId: 7,
      originalFileName: 'Guide',
      extension: 'url',
      mimeType: 'text/uri-list',
      fileSizeBytes: 0,
      description: '',
      resourceType: REPOSITORY_RESOURCE_LINK,
      externalUrl: 'https://example.com/guide',
      accessMode: ACCESS_MODE_MIN,
      accessPositionCode: 'ASSOCIATE',
    }, { canDelete: true });
    assert.equal(publicLink.resourceType, 'link');
    assert.equal(publicLink.externalUrl, 'https://example.com/guide');
  });

  it('normalizes autocomplete suggest query with max 10 results', () => {
    assert.equal(normalizeRepositorySuggestQuery(''), null);
    assert.equal(normalizeRepositorySuggestQuery('   '), null);
    assert.deepEqual(normalizeRepositorySuggestQuery(' diet '), {
      q: 'diet',
      limit: REPOSITORY_SUGGEST_LIMIT,
    });
    assert.equal(REPOSITORY_SUGGEST_LIMIT, 10);
    const long = 'a'.repeat(200);
    assert.equal(normalizeRepositorySuggestQuery(long).q.length, 100);
  });

  it('builds sanitized upline deletion intimation email', () => {
    const mail = buildRepositoryUplineDeleteEmail({
      ownerName: 'Adithya',
      actorName: 'Balaji <Coach>',
      actorEmail: 'balaji@example.com',
      actorUserId: 50,
      fileName: 'Plan & <Diet>.pdf',
      deletedAtLabel: '10 Dec 2026, 1:45 pm IST',
    });
    assert.equal(mail.subject, 'Library file deleted: Plan & <Diet>.pdf');
    assert.ok(mail.text.includes('Balaji <Coach> (balaji@example.com)'));
    assert.ok(mail.text.includes('Please contact Balaji <Coach> directly to know their reason'));
    assert.ok(mail.html.includes('Plan &amp; &lt;Diet&gt;.pdf'));
    assert.ok(!mail.html.includes('<Diet>'));
  });
});
