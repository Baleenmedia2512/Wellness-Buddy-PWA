/**
 * Run: node --test frontend/src/features/repository/domain/__tests__/repositorySync.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRepositoryListSignature,
  hasRepositoryListChanged,
  matchRepositoryNameSuggestions,
  mergeUploadedRepositoryFile,
  previewKindForExtension,
  removeDeletedRepositoryFile,
} from '../repository.rules.js';

describe('repository real-time sync helpers', () => {
  it('matches autocomplete suggestions by document name or description', () => {
    const files = [
      { id: 1, originalFileName: 'CLEANSING FINAL - 20APR2024.pdf', description: 'Morning cleanse notes' },
      { id: 2, originalFileName: 'COUNSELLING FINAL-20APR2024.pdf', description: 'Do not watch this video' },
      { id: 3, originalFileName: 'file_0000000039c0820aa0564fa3a6a2e732.png' },
    ];
    assert.deepEqual(matchRepositoryNameSuggestions(files, 'CL'), [
      { id: 1, originalFileName: 'CLEANSING FINAL - 20APR2024.pdf', description: 'Morning cleanse notes' },
    ]);
    assert.equal(matchRepositoryNameSuggestions(files, 'COUN').length, 1);
    assert.deepEqual(matchRepositoryNameSuggestions(files, 'do not watch'), [
      { id: 2, originalFileName: 'COUNSELLING FINAL-20APR2024.pdf', description: 'Do not watch this video' },
    ]);
    assert.equal(matchRepositoryNameSuggestions(files, 'xyz').length, 0);
  });

  it('detects when repository list content changes or stays identical', () => {
    const a = [
      { id: 10, fileSizeBytes: 2048, description: 'Script', accessMode: 'min', accessPositionCode: 'ASSOCIATE', createdAt: '2026-12-10T05:00:00Z' },
    ];
    const b = [
      { id: 10, fileSizeBytes: 2048, description: 'Script', accessMode: 'min', accessPositionCode: 'ASSOCIATE', createdAt: '2026-12-10T05:00:00Z' },
    ];
    const c = [
      ...a,
      { id: 11, fileSizeBytes: 4096, description: 'New PDF', accessMode: 'min', accessPositionCode: 'ASSOCIATE', createdAt: '2026-12-10T06:00:00Z' },
    ];

    assert.equal(buildRepositoryListSignature([]), '');
    assert.equal(hasRepositoryListChanged(a, b), false);
    assert.equal(hasRepositoryListChanged(a, c), true);
  });

  it('merges newly uploaded file immediately when filters match and respects active filters', () => {
    const existing = [
      { id: 1, originalFileName: 'Old.pdf', extension: 'pdf', description: 'First' },
    ];
    const uploaded = {
      id: 2,
      originalFileName: 'Diet Plan.pdf',
      extension: 'pdf',
      description: 'Updated plan',
      ownerName: 'Adithya',
    };

    const mergedNewest = mergeUploadedRepositoryFile(existing, uploaded, { sort: 'newest' });
    assert.deepEqual(mergedNewest.map((f) => f.id), [2, 1]);

    const mergedOldest = mergeUploadedRepositoryFile(existing, uploaded, { sort: 'oldest' });
    assert.deepEqual(mergedOldest.map((f) => f.id), [1, 2]);

    // Dedupes if already present
    const mergedDupe = mergeUploadedRepositoryFile([uploaded, ...existing], uploaded, { sort: 'newest' });
    assert.deepEqual(mergedDupe.map((f) => f.id), [2, 1]);

    // Excludes if extension filter does not match
    const excludedExt = mergeUploadedRepositoryFile(existing, uploaded, { extension: 'csv' });
    assert.deepEqual(excludedExt.map((f) => f.id), [1]);

    // Excludes if search query does not match
    const excludedSearch = mergeUploadedRepositoryFile(existing, uploaded, { search: 'marathon' });
    assert.deepEqual(excludedSearch.map((f) => f.id), [1]);
  });

  it('removes deleted file cleanly by id', () => {
    const items = [{ id: 5 }, { id: 9 }];
    assert.deepEqual(removeDeletedRepositoryFile(items, 5), [{ id: 9 }]);
    assert.deepEqual(removeDeletedRepositoryFile(null, 5), []);
  });

  it('maps preview kinds with MIME priority and safe extension fallback', () => {
    assert.equal(previewKindForExtension('pdf'), 'pdf');
    assert.equal(previewKindForExtension('gif'), 'image');
    assert.equal(previewKindForExtension('mp3'), 'audio');
    assert.equal(previewKindForExtension('docx'), 'document');
    assert.equal(previewKindForExtension('pptx'), 'presentation');
    assert.equal(previewKindForExtension('xlsx'), 'sheet');
    assert.equal(previewKindForExtension('apk'), null);
    assert.equal(previewKindForExtension('jpg', 'application/x-executable'), null);
  });
});
