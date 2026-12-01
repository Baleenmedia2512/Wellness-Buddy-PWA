/**
 * Run: node --test frontend/src/shared/lib/citySearch.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeCitySuggestions,
  extractCitySuggestion,
  searchCities,
} from './citySearch.js';

describe('extractCitySuggestion', () => {
  it('extracts city name and state/country subtitle from Nominatim settlement', () => {
    assert.deepEqual(
      extractCitySuggestion({
        class: 'place',
        name: 'Tirunelveli',
        address: {
          city: 'Tirunelveli',
          state: 'Tamil Nadu',
          country: 'India',
        },
      }),
      { name: 'Tirunelveli', subtitle: 'Tamil Nadu, India' },
    );
  });

  it('ignores non-settlement entries such as roads or shops', () => {
    assert.equal(
      extractCitySuggestion({
        class: 'highway',
        name: 'Anna Salai',
        address: { road: 'Anna Salai', state: 'Tamil Nadu', country: 'India' },
      }),
      null,
    );
  });

  it('skips city names exceeding maxLength', () => {
    assert.equal(
      extractCitySuggestion(
        {
          class: 'place',
          name: 'A'.repeat(45),
          address: { city: 'A'.repeat(45), country: 'India' },
        },
        40,
      ),
      null,
    );
  });
});

describe('dedupeCitySuggestions', () => {
  it('removes exact duplicates while keeping distinct regions', () => {
    const deduped = dedupeCitySuggestions([
      { name: 'Salem', subtitle: 'Tamil Nadu, India' },
      { name: 'Salem', subtitle: 'Tamil Nadu, India' },
      { name: 'Salem', subtitle: 'Oregon, United States' },
    ]);
    assert.equal(deduped.length, 2);
  });
});

describe('searchCities', () => {
  it('returns empty array for short queries without hitting network', async () => {
    let called = false;
    const res = await searchCities('c', {
      fetchImpl: async () => {
        called = true;
        return { ok: true, json: async () => [] };
      },
    });
    assert.deepEqual(res, []);
    assert.equal(called, false);
  });

  it('parses Nominatim results, passes identifying headers, and fails soft on network errors', async () => {
    let seenHeaders = null;
    const okRes = await searchCities('Madurai', {
      fetchImpl: async (_url, init) => {
        seenHeaders = init?.headers || null;
        return {
          ok: true,
          json: async () => [
            {
              class: 'place',
              name: 'Madurai',
              address: { city: 'Madurai', state: 'Tamil Nadu', country: 'India' },
            },
          ],
        };
      },
    });
    assert.deepEqual(okRes, [{ name: 'Madurai', subtitle: 'Tamil Nadu, India' }]);
    assert.equal(seenHeaders?.['User-Agent'], 'WellnessBuddy/1.0');
    assert.equal(seenHeaders?.Accept, 'application/json');
    assert.equal(seenHeaders?.['Accept-Language'], 'en');

    const errRes = await searchCities('UnknownPlace123', {
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    assert.deepEqual(errRes, []);
  });
});
