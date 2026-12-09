/**
 * Run: node --test backend/shared/lib/storage/__tests__/serveLocalFile.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { parseByteRange, sendFileResponse } from '../serveLocalFile.js';

function createMockRes() {
  const headers = {};
  const chunks = [];
  const res = new PassThrough();
  res.statusCode = 200;
  res.headers = headers;
  res.setHeader = (k, v) => { headers[k.toLowerCase()] = String(v); };
  res.status = (code) => { res.statusCode = code; return res; };
  const origEnd = res.end.bind(res);
  res.on('data', (c) => chunks.push(Buffer.from(c)));
  res.end = (chunk, ...rest) => {
    if (chunk) chunks.push(Buffer.from(chunk));
    return origEnd(undefined, ...rest);
  };
  res.getBody = () => Buffer.concat(chunks);
  return res;
}

describe('serveLocalFile', () => {
  let tmpDir;
  let sampleFile;

  before(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wb-serve-'));
    sampleFile = path.join(tmpDir, 'sample.txt');
    await fsp.writeFile(sampleFile, '0123456789abcdef');
  });

  after(async () => {
    if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses byte ranges safely', () => {
    assert.deepEqual(parseByteRange('bytes=0-3', 16), { start: 0, end: 3 });
    assert.deepEqual(parseByteRange('bytes=4-', 16), { start: 4, end: 15 });
    assert.deepEqual(parseByteRange('bytes=-4', 16), { start: 12, end: 15 });
    assert.equal(parseByteRange('bytes=99-100', 16), null);
  });

  it('emits X-Accel-Redirect and empty body when accelRedirectPath is provided', async () => {
    const res = createMockRes();
    await sendFileResponse({ method: 'GET', headers: {} }, res, {
      size: 16,
      contentType: 'application/pdf',
      contentDisposition: 'attachment; filename="plan.pdf"',
      accelRedirectPath: '/_internal_uploads/repository/1/plan.pdf',
      openStream: () => { throw new Error('Should not open stream when using X-Accel-Redirect'); },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['x-accel-redirect'], '/_internal_uploads/repository/1/plan.pdf');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.getBody().length, 0);
  });

  it('streams full file and 206 byte ranges directly from disk when no Nginx proxy is configured', async () => {
    const resFull = createMockRes();
    await sendFileResponse({ method: 'GET', headers: {} }, resFull, {
      size: 16,
      contentType: 'text/plain',
      openStream: (range) => fs.createReadStream(sampleFile, range || {}),
    });
    assert.equal(resFull.statusCode, 200);
    assert.equal(resFull.getBody().toString('utf8'), '0123456789abcdef');

    const resRange = createMockRes();
    await sendFileResponse({ method: 'GET', headers: { range: 'bytes=2-5' } }, resRange, {
      size: 16,
      contentType: 'text/plain',
      openStream: (range) => fs.createReadStream(sampleFile, range || {}),
    });
    assert.equal(resRange.statusCode, 206);
    assert.equal(resRange.headers['content-range'], 'bytes 2-5/16');
    assert.equal(resRange.getBody().toString('utf8'), '2345');
  });
});
