import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runService } from '../handler.js';

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe('runService error handling', () => {
  it('returns status and message for explicit client errors (err.status)', async () => {
    const res = createMockRes();
    const err = new Error('Invalid OTP');
    err.status = 400;

    await runService(res, async () => {
      throw err;
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { success: false, message: 'Invalid OTP' });
  });

  it('sanitizes unhandled 500 errors instead of leaking raw SQL/Prisma messages', async () => {
    const res = createMockRes();
    const originalError = console.error;
    console.error = () => {};
    try {
      await runService(res, async () => {
        throw new Error("Invalid `prisma.$executeRawUnsafe()` invocation: Duplicate entry '922050'");
      });
    } finally {
      console.error = originalError;
    }

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { success: false, message: 'Internal server error' });
  });
});
