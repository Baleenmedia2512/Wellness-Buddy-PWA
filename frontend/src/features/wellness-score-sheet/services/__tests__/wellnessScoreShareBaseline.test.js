/**
 * @jest-environment jsdom
 */
import {
  resolveWellnessScoreShareDelta,
  seedWellnessScoreShareBaseline,
} from '../wellnessScoreShareBaseline';
import { withMarathonWhatsAppNotice } from '../../../marathon/withMarathonWhatsAppNotice';

describe('wellnessScoreShareBaseline cross-device + fallback identity', () => {
  beforeEach(() => {
    window.localStorage.clear();
    global.fetch = jest.fn(() => Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ ok: true, data: { shareBaseline: null } }),
    }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('seeds DB baseline across devices and preserves +13 even when user lacks numeric id', () => {
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    // Simulate User having shared 405 earlier on another device (saved in DB)
    // and now sharing 418 on a device where user object only has Firebase uid.
    const caption = withMarathonWhatsAppNotice(
      'Balaji Sekar · Wellness Valley v 3.6.0\n\n*34 kcal*\nHN - Skin Booster - Orange',
      {
        user: { uid: 'firebase-only-uid' },
        wellnessScore: {
          userId: '279',
          date: ymd,
          totalEarned: 418,
          totalPossible: 1000,
          shareBaseline: {
            ymd,
            last: 405,
            prev: 366,
            sharedAt: Date.now() - 60_000,
          },
        },
      },
    );

    expect(caption).toContain('*Wellness Score*\n418 / 1000 ⬆️ 13');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toContain('/api/wellness-score/share-baseline');
    expect(JSON.parse(init.body)).toEqual({
      userId: '279',
      date: ymd,
      earned: 418,
    });
  });

  test('clears previous arrow on next share with unchanged score and stops re-posting baseline', () => {
    const ymd = '2026-12-12';
    seedWellnessScoreShareBaseline('279', { ymd, last: 405, prev: 366, sharedAt: 1000 });
    expect(resolveWellnessScoreShareDelta('279', ymd, 418, { nowMs: 2000 })).toBe(13);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Next share with no score increase: do not show previous ⬆️ 13 arrow.
    expect(resolveWellnessScoreShareDelta('279', ymd, 418, { nowMs: 3000 })).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(2);

    // Further share with same score stays plain with no extra DB write.
    expect(resolveWellnessScoreShareDelta('279', ymd, 418, { nowMs: 4000 })).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
