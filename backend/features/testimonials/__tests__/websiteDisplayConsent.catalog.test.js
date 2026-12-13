/**
 * Run: node --test backend/features/testimonials/__tests__/websiteDisplayConsent.catalog.test.js
 *
 * The MySQL table client drops UPDATE columns missing from the Prisma catalog,
 * so consent columns must stay in schema.prisma or OTP consent never persists.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog } from '../../../shared/lib/mysql/mysqlCatalog.js';

describe('testimonials_table catalog — website display consent', () => {
  const table = getCatalog().get('testimonials_table');

  for (const column of [
    'website_display_agreed',
    'website_display_consent_at',
    'website_display_consent_revoked_at',
  ]) {
    it(`knows ${column}`, () => {
      assert.ok(table?.fields.has(column), `${column} missing from Prisma model`);
    });
  }
});
