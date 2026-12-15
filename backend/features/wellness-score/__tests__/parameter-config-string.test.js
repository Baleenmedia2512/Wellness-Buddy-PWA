/**
 * Run: node --test backend/features/wellness-score/__tests__/parameter-config-string.test.js
 *
 * Stored wellness_score_config_table.parameters can arrive as a JSON string
 * (local DB driver) or as a parsed array (live). Both must give the saved config,
 * never the code defaults (3500 pts) — that bug persisted total_possible=3500.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeParameterConfig,
  DEFAULT_PARAMETER_CONFIG,
} from '../domain/parameter-registry.js';

const sumEnabled = (rows) => rows.filter((p) => p.enabled).reduce((a, p) => a + p.maxPoints, 0);

describe('normalizeParameterConfig stored JSON', () => {
  const saved = [
    { key: 'weight_post', enabled: true, maxPoints: 200 },
    { key: 'edu_post', enabled: true, maxPoints: 800 },
  ];

  it('uses saved maxPoints when parameters is a parsed array', () => {
    const rows = normalizeParameterConfig(saved);
    assert.equal(rows.find((p) => p.key === 'weight_post').maxPoints, 200);
    assert.equal(rows.find((p) => p.key === 'edu_post').maxPoints, 800);
  });

  it('uses saved maxPoints when parameters is a JSON string', () => {
    const rows = normalizeParameterConfig(JSON.stringify(saved));
    assert.equal(rows.find((p) => p.key === 'weight_post').maxPoints, 200);
    assert.equal(rows.find((p) => p.key === 'edu_post').maxPoints, 800);
  });

  it('string and array inputs produce the same total', () => {
    assert.equal(
      sumEnabled(normalizeParameterConfig(JSON.stringify(saved))),
      sumEnabled(normalizeParameterConfig(saved)),
    );
  });

  it('invalid JSON string falls back to code defaults without throwing', () => {
    const rows = normalizeParameterConfig('{not json');
    assert.equal(sumEnabled(rows), sumEnabled(normalizeParameterConfig(DEFAULT_PARAMETER_CONFIG)));
  });
});
