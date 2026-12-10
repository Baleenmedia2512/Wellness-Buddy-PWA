/**
 * resolveVoiceFoodMatches.test.js
 *
 * Run: npx react-scripts test --watchAll=false --testPathPattern=resolveVoiceFoodMatches
 * Mocks the food search API so no network is needed.
 */
import { resolveVoiceFoodMatches } from './resolveVoiceFoodMatches';

const DB = {
  dal: 'Dal',
  ghee: 'Ghee',
  'boiled egg': 'Boiled Egg',
  'plain rice': 'Plain Rice',
  'kara kuzhambu': 'Kara Kuzhambu',
};

function searchResponse(query) {
  const hit = DB[String(query || '').trim().toLowerCase()];
  return {
    ok: true,
    json: async () => ({
      success: true,
      masterItems: hit
        ? [{ name: hit, weight_g: 100, calories: 120, protein: 5, carbs: 10, fat: 4 }]
        : [],
      myItems: [],
      communityItems: [],
    }),
  };
}

describe('resolveVoiceFoodMatches — no-separator speech', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn(async (url) => {
      const query = new URL(url).searchParams.get('query');
      return searchResponse(query);
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('does not collapse "dal ghee half boiled egg" onto just Dal', async () => {
    const rows = await resolveVoiceFoodMatches({
      items: [{ name: 'dal ghee half boiled egg', quantity: null, measureHint: null }],
      apiBaseUrl: 'http://api.test',
      userId: 1,
      catalogMode: false,
      langId: 'en',
    });

    const summary = rows.map((r) => [r.spokenName, r.status, r.item?.name ?? null]);
    expect(summary).toEqual([
      ['dal', 'matched', 'Dal'],
      ['ghee', 'matched', 'Ghee'],
      ['half', 'unmatched', null],
      ['boiled egg', 'matched', 'Boiled Egg'],
    ]);
  });

  test('keeps a known multi-word dish whole', async () => {
    const rows = await resolveVoiceFoodMatches({
      items: [{ name: 'plain rice', quantity: null, measureHint: null }],
      apiBaseUrl: 'http://api.test',
      userId: 1,
      catalogMode: false,
      langId: 'en',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'matched', canonicalName: 'Plain Rice' });
  });
});
