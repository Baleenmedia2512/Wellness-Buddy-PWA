/**
 * Run: node --test backend/shared/lib/storage/__tests__/fileValidation.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  detectMagicFromBuffer,
  hashFileStream,
  sniffAndValidateFile,
} from '../fileValidation.js';

describe('fileValidation magic-byte sniffing & stream hashing', () => {
  let tmpDir;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-fileval-'));
  });

  after(async () => {
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('detects JPEG, PNG, WEBP, PDF, and MP4 signatures', () => {
    assert.equal(detectMagicFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).ext, 'jpg');
    assert.equal(detectMagicFromBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).ext, 'png');
    assert.equal(detectMagicFromBuffer(Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary')).ext, 'webp');
    assert.equal(detectMagicFromBuffer(Buffer.from('%PDF-1.7\n')).ext, 'pdf');
    assert.equal(detectMagicFromBuffer(Buffer.from('\x00\x00\x00\x18ftypisom', 'binary')).ext, 'mp4');
  });

  it('blocks Windows PE (MZ) and Linux ELF binaries disguised as .jpg or .pdf', async () => {
    const fakeJpg = path.join(tmpDir, 'malware.jpg');
    await fs.writeFile(fakeJpg, Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'binary'));
    const res1 = await sniffAndValidateFile(fakeJpg, {
      allowedExtensions: ['jpg', 'png', 'pdf'],
      expectedExtension: 'jpg',
    });
    assert.equal(res1.ok, false);

    const fakePdf = path.join(tmpDir, 'elf.pdf');
    await fs.writeFile(fakePdf, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]));
    const res2 = await sniffAndValidateFile(fakePdf, {
      allowedExtensions: ['pdf'],
      expectedExtension: 'pdf',
    });
    assert.equal(res2.ok, false);
  });

  it('rejects mismatched content type (PNG disguised as .pdf)', async () => {
    const pngAsPdf = path.join(tmpDir, 'img.pdf');
    await fs.writeFile(pngAsPdf, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const res = await sniffAndValidateFile(pngAsPdf, {
      allowedExtensions: ['pdf', 'png'],
      expectedExtension: 'pdf',
    });
    assert.equal(res.ok, false);
  });

  it('accepts valid PDF and OOXML docx/xlsx containers', async () => {
    const pdfFile = path.join(tmpDir, 'guide.pdf');
    await fs.writeFile(pdfFile, Buffer.from('%PDF-1.7\n%test'));
    const pdfRes = await sniffAndValidateFile(pdfFile, {
      allowedExtensions: ['pdf', 'docx'],
      expectedExtension: 'pdf',
    });
    assert.equal(pdfRes.ok, true);
    assert.equal(pdfRes.ext, 'pdf');

    const docxFile = path.join(tmpDir, 'plan.docx');
    await fs.writeFile(docxFile, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    const docxRes = await sniffAndValidateFile(docxFile, {
      allowedExtensions: ['pdf', 'docx'],
      expectedExtension: 'docx',
    });
    assert.equal(docxRes.ok, true);
    assert.equal(docxRes.ext, 'docx');

    const csvFile = path.join(tmpDir, 'audience.csv');
    await fs.writeFile(csvFile, '\uFEFFname,phone\nAsha,9876543210\n');
    const csvRes = await sniffAndValidateFile(csvFile, {
      allowedExtensions: ['pdf', 'csv', 'txt'],
      expectedExtension: 'csv',
    });
    assert.equal(csvRes.ok, true);
    assert.equal(csvRes.ext, 'csv');
    assert.equal(csvRes.mime, 'text/csv');
  });

  it('computes SHA-256 and byte length via stream without full-file buffer', async () => {
    const file = path.join(tmpDir, 'stream.bin');
    const payload = Buffer.from('hello-wellness-buddy-stream');
    await fs.writeFile(file, payload);
    const { sha256, sizeBytes } = await hashFileStream(file);
    assert.equal(sizeBytes, payload.length);
    assert.equal(sha256.length, 64);
  });
});
