/**
 * Run: node --test frontend/src/shared/utils/__tests__/fileAttachmentPreview.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTACHMENT_CATEGORIES,
  detectAttachmentType,
  formatAttachmentBytes,
  formatMediaDuration,
  getAttachmentBadgeTheme,
  normalizeAttachmentMeta,
  shouldAutoFetchPreviewBytes,
} from '../fileAttachmentMeta.js';
import {
  clearAttachmentPreviewCache,
  extractOoxmlPreview,
  getCachedAttachmentPreview,
  loadCachedAttachmentPreview,
  parseCsvPreviewRows,
} from '../filePreviewCache.js';

function buildStoredZip(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const { name, data } of files) {
    const nameBytes = encoder.encode(name);
    const body = typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, body.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, body.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    chunks.push(localHeader, body);
    central.push(cd);
    offset += localHeader.length + body.length;
  }

  const cdStart = offset;
  const cdSize = central.reduce((sum, arr) => sum + arr.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of [...chunks, ...central, eocd]) {
    out.set(c, pos);
    pos += c.length;
  }
  return out.buffer;
}

describe('fileAttachmentMeta MIME detection & normalization', () => {
  it('classifies all supported document, media, archive, and apk formats accurately', () => {
    const cases = [
      { mimeType: 'application/pdf', fileName: 'plan.pdf', expected: ATTACHMENT_CATEGORIES.PDF },
      { mimeType: 'application/msword', fileName: 'old.doc', expected: ATTACHMENT_CATEGORIES.DOCUMENT },
      { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileName: 'a.docx', expected: ATTACHMENT_CATEGORIES.DOCUMENT },
      { mimeType: 'application/vnd.ms-excel', fileName: 'sheet.xls', expected: ATTACHMENT_CATEGORIES.SPREADSHEET },
      { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: 'sheet.xlsx', expected: ATTACHMENT_CATEGORIES.SPREADSHEET },
      { mimeType: 'text/csv', fileName: 'data.csv', expected: ATTACHMENT_CATEGORIES.SPREADSHEET },
      { mimeType: 'application/vnd.ms-powerpoint', fileName: 'deck.ppt', expected: ATTACHMENT_CATEGORIES.PRESENTATION },
      { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', fileName: 'deck.pptx', expected: ATTACHMENT_CATEGORIES.PRESENTATION },
      { mimeType: 'image/jpeg', fileName: 'pic.jpg', expected: ATTACHMENT_CATEGORIES.IMAGE },
      { mimeType: 'image/png', fileName: 'pic.png', expected: ATTACHMENT_CATEGORIES.IMAGE },
      { mimeType: 'image/webp', fileName: 'pic.webp', expected: ATTACHMENT_CATEGORIES.IMAGE },
      { mimeType: 'image/gif', fileName: 'anim.gif', expected: ATTACHMENT_CATEGORIES.IMAGE },
      { mimeType: 'video/mp4', fileName: 'clip.mp4', expected: ATTACHMENT_CATEGORIES.VIDEO },
      { mimeType: 'video/quicktime', fileName: 'clip.mov', expected: ATTACHMENT_CATEGORIES.VIDEO },
      { mimeType: 'video/webm', fileName: 'clip.webm', expected: ATTACHMENT_CATEGORIES.VIDEO },
      { mimeType: 'audio/mpeg', fileName: 'voice.mp3', expected: ATTACHMENT_CATEGORIES.AUDIO },
      { mimeType: 'audio/wav', fileName: 'voice.wav', expected: ATTACHMENT_CATEGORIES.AUDIO },
      { mimeType: 'audio/mp4', fileName: 'voice.m4a', expected: ATTACHMENT_CATEGORIES.AUDIO },
      { mimeType: 'application/zip', fileName: 'bundle.zip', expected: ATTACHMENT_CATEGORIES.ARCHIVE },
      { mimeType: 'application/vnd.rar', fileName: 'bundle.rar', expected: ATTACHMENT_CATEGORIES.ARCHIVE },
      { mimeType: 'application/x-7z-compressed', fileName: 'bundle.7z', expected: ATTACHMENT_CATEGORIES.ARCHIVE },
      { mimeType: 'text/plain', fileName: 'readme.txt', expected: ATTACHMENT_CATEGORIES.TEXT },
      { mimeType: 'application/vnd.android.package-archive', fileName: 'app.apk', expected: ATTACHMENT_CATEGORIES.APK },
      { mimeType: 'application/octet-stream', fileName: 'mystery.xyz', expected: ATTACHMENT_CATEGORIES.GENERIC },
    ];

    for (const c of cases) {
      const detected = detectAttachmentType({ mimeType: c.mimeType, fileName: c.fileName });
      assert.equal(detected.category, c.expected, `Failed for ${c.fileName}`);
    }
  });

  it('prefers MIME type over spoofed extension and flags APKs safely', () => {
    const exeAsJpg = detectAttachmentType({
      mimeType: 'application/x-executable',
      fileName: 'photo.jpg',
    });
    assert.equal(exeAsJpg.category, ATTACHMENT_CATEGORIES.GENERIC);

    const apkFile = detectAttachmentType({
      mimeType: 'application/vnd.android.package-archive',
      fileName: 'wellness.apk',
    });
    assert.equal(apkFile.category, ATTACHMENT_CATEGORIES.APK);
    assert.equal(apkFile.isExecutablePackage, true);

    const containerDocx = detectAttachmentType({
      mimeType: 'application/zip',
      fileName: 'notes.docx',
    });
    assert.equal(containerDocx.category, ATTACHMENT_CATEGORIES.DOCUMENT);
  });

  it('handles missing filenames and metadata gracefully', () => {
    const meta = normalizeAttachmentMeta({});
    assert.equal(meta.fileName, 'Untitled file');
    assert.equal(meta.extensionLabel, 'FILE');
    assert.equal(meta.fileSizeLabel, '');
    assert.equal(meta.durationLabel, '');
    assert.equal(meta.category, ATTACHMENT_CATEGORIES.GENERIC);

    assert.equal(formatAttachmentBytes(0), '0 B');
    assert.equal(formatAttachmentBytes(1887436), '1.8 MB');
    assert.equal(formatMediaDuration(75), '1:15');
    assert.equal(formatMediaDuration(3661), '1:01:01');
    assert.equal(getAttachmentBadgeTheme(ATTACHMENT_CATEGORIES.PDF).label, 'PDF');
  });

  it('prevents auto-fetching huge files or legacy binary office files for thumbnails', () => {
    assert.equal(shouldAutoFetchPreviewBytes({ category: ATTACHMENT_CATEGORIES.PDF, extension: 'pdf', fileSizeBytes: 2 * 1024 * 1024 }), true);
    assert.equal(shouldAutoFetchPreviewBytes({ category: ATTACHMENT_CATEGORIES.PDF, extension: 'pdf', fileSizeBytes: 25 * 1024 * 1024 }), false);
    assert.equal(shouldAutoFetchPreviewBytes({ category: ATTACHMENT_CATEGORIES.SPREADSHEET, extension: 'xlsx', fileSizeBytes: 8 * 1024 * 1024 }), false);
    assert.equal(shouldAutoFetchPreviewBytes({ category: ATTACHMENT_CATEGORIES.DOCUMENT, extension: 'doc', fileSizeBytes: 50000 }), false);
    assert.equal(shouldAutoFetchPreviewBytes({ category: ATTACHMENT_CATEGORIES.DOCUMENT, extension: 'docx', fileSizeBytes: 50000 }), true);
  });
});

describe('filePreviewCache deduplication, OOXML & CSV extraction', () => {
  it('deduplicates concurrent loads, caches results, and handles broken URL errors', async () => {
    clearAttachmentPreviewCache();
    let calls = 0;

    const loader = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { thumbnailUrl: 'data:image/jpeg;base64,abc', pageCount: 3 };
    };

    const [a, b] = await Promise.all([
      loadCachedAttachmentPreview({ cacheKey: 'k1', meta: {}, loader }),
      loadCachedAttachmentPreview({ cacheKey: 'k1', meta: {}, loader }),
    ]);

    assert.equal(calls, 1);
    assert.equal(a.pageCount, 3);
    assert.equal(b.pageCount, 3);
    assert.equal(getCachedAttachmentPreview('k1').pageCount, 3);

    // Broken URL rejects cleanly without polluting cache
    await assert.rejects(
      loadCachedAttachmentPreview({
        cacheKey: 'broken-1',
        meta: {},
        loader: async () => { throw new Error('404 Not Found'); },
      }),
      /404 Not Found/,
    );
    assert.equal(getCachedAttachmentPreview('broken-1'), null);

    // Cooldown skips repeated failing hit immediately
    const cooledDown = await loadCachedAttachmentPreview({
      cacheKey: 'broken-1',
      meta: {},
      loader: async () => { throw new Error('Should not run during cooldown'); },
    });
    assert.equal(cooledDown, null);
  });

  it('extracts PPTX slide count and slide 1 text from stored ZIP archive', async () => {
    const pptxBuffer = buildStoredZip([
      { name: 'docProps/app.xml', data: '<Properties><Slides>2</Slides></Properties>' },
      { name: 'ppt/slides/slide1.xml', data: '<p:sld><a:t>Morning Routine</a:t><a:t>Drink Water First</a:t></p:sld>' },
      { name: 'ppt/slides/slide2.xml', data: '<p:sld><a:t>Slide 2</a:t></p:sld>' },
    ]);

    const preview = await extractOoxmlPreview(pptxBuffer, ATTACHMENT_CATEGORIES.PRESENTATION);
    assert.equal(preview.slideCount, 2);
    assert.deepEqual(preview.snippetLines, ['Morning Routine', 'Drink Water First']);

    // Corrupted / non-zip buffer safely returns null
    const bad = await extractOoxmlPreview(new TextEncoder().encode('not-a-zip').buffer, ATTACHMENT_CATEGORIES.PRESENTATION);
    assert.equal(bad, null);
  });

  it('parses bounded CSV preview rows', () => {
    const parsed = parseCsvPreviewRows('Name,Score,City\nAdithya,160,Chennai\nBalaji,783,Madurai\nExtra,1,X', 2, 3);
    assert.equal(parsed[0].rows.length, 2);
    assert.equal(parsed[0].truncated, true);
    assert.deepEqual(parsed[0].rows[0], ['Name', 'Score', 'City']);
  });
});
