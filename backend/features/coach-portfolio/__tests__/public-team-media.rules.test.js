/**
 * Run: node --test backend/features/coach-portfolio/__tests__/public-team-media.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLIC_TEAM_MEDIA_LIMITS,
  isCollageOrManualBeforePath,
  selectPublicTeamMediaCandidates,
  signPublicTeamMedia,
  sortWhatWeDoByAbsWeightChange,
} from '../domain/public-team-media.rules.js';

function collageRow(id, opts = {}) {
  const {
    name = `User${id}`,
    city = '',
    publicBand = 'downline',
    status = 'verified',
    path = `${id}/collage_before_${id}.jpg`,
    beforeWeightKg = null,
    afterWeightKg = null,
    video_status = 'none',
    health_video_path = null,
<<<<<<< Updated upstream
    website_display_consent_at = '2026-11-09T10:00:00Z',
    website_display_consent_revoked_at = null,
    portfolioLiked = true,
  } = opts;
  return {
    publicBand,
    portfolioLiked,
=======
  } = opts;
  return {
    publicBand,
>>>>>>> Stashed changes
    user: { UserId: id, UserName: name, EventYourCity: city || null },
    testimonial: {
      status,
      video_status,
      before_image_path: path,
      after_image_path: path.replace('_before_', '_after_'),
      before_weight_kg: beforeWeightKg,
      after_weight_kg: afterWeightKg,
      health_video_path,
<<<<<<< Updated upstream
      website_display_consent_at,
      website_display_consent_revoked_at,
=======
>>>>>>> Stashed changes
    },
  };
}

describe('public-team-media.rules', () => {
  it('detects collage_before and manual_before paths only', () => {
    assert.equal(isCollageOrManualBeforePath('9/collage_before_1.jpg'), true);
    assert.equal(isCollageOrManualBeforePath('9/manual_before_1.jpg'), true);
    assert.equal(isCollageOrManualBeforePath('9/before_1.jpg'), false);
    assert.equal(isCollageOrManualBeforePath('9/collage_after_1.jpg'), false);
    assert.equal(isCollageOrManualBeforePath(null), false);
  });

  it('maps verified health videos to What We Say; What We Do only collage/manual', () => {
    const { sayCandidates, doCandidates } = selectPublicTeamMediaCandidates([
      {
<<<<<<< Updated upstream
        portfolioLiked: true,
=======
>>>>>>> Stashed changes
        user: { UserId: 1, UserName: 'Priya', EventYourCity: 'Chennai' },
        testimonial: {
          status: 'verified',
          video_status: 'verified',
          before_image_path: '1/collage_before_1.jpg',
          after_image_path: '1/collage_after_1.jpg',
          before_weight_kg: 80,
          after_weight_kg: 70,
          health_video_path: '1/health.mp4',
          website_display_consent_at: '2026-11-09T10:00:00Z',
        },
      },
      {
        portfolioLiked: true,
        user: { UserId: 2, UserName: 'Karthik' },
        testimonial: {
          status: 'pending',
          video_status: 'pending',
          before_image_path: '2/collage_before_2.jpg',
          after_image_path: '2/collage_after_2.jpg',
          health_video_path: '2/health.mp4',
          website_display_consent_at: '2026-11-09T10:00:00Z',
        },
      },
      {
<<<<<<< Updated upstream
        portfolioLiked: true,
=======
>>>>>>> Stashed changes
        user: { UserId: 3, UserName: 'Anitha', EventYourCity: 'Madurai' },
        testimonial: {
          status: 'verified',
          video_status: 'none',
          before_image_path: '3/manual_before_3.jpg',
          after_image_path: '3/manual_after_3.jpg',
          before_weight_kg: 90,
          after_weight_kg: 85,
<<<<<<< Updated upstream
=======
          health_video_path: null,
        },
      },
      {
        user: { UserId: 4, UserName: 'Legacy' },
        testimonial: {
          status: 'verified',
          video_status: 'none',
          before_image_path: '4/before.jpg',
          after_image_path: '4/after.jpg',
          before_weight_kg: 100,
          after_weight_kg: 80,
>>>>>>> Stashed changes
          health_video_path: null,
          website_display_consent_at: '2026-11-09T10:00:00Z',
        },
      },
      {
        portfolioLiked: true,
        user: { UserId: 4, UserName: 'Legacy' },
        testimonial: {
          status: 'verified',
          video_status: 'none',
          before_image_path: '4/before.jpg',
          after_image_path: '4/after.jpg',
          before_weight_kg: 100,
          after_weight_kg: 80,
          health_video_path: null,
          website_display_consent_at: '2026-11-09T10:00:00Z',
        },
      },
    ]);

    assert.equal(sayCandidates.length, 1);
    assert.equal(sayCandidates[0].memberName, 'Priya');
    // Legacy before/after excluded; Priya |10| > Anitha |5|
    assert.equal(doCandidates.length, 2);
    assert.deepEqual(doCandidates.map((d) => d.userId), [1, 3]);
    assert.equal(doCandidates[0].livingCity, 'Chennai');
    assert.equal(doCandidates[0].imagePath, '1/collage_before_1.jpg');
    assert.equal(doCandidates[1].livingCity, 'Madurai');
    assert.equal(doCandidates[1].imagePath, '3/manual_before_3.jpg');
  });

<<<<<<< Updated upstream
  it('requires website display consent and coach portfolio like; excludes unconsented, revoked, or unliked', () => {
    const verified = (id, city, consent, revoked = false, portfolioLiked = true) => ({
      portfolioLiked,
=======
  it('does not require website display consent; verified collage rows show with or without consent_at', () => {
    const verified = (id, city, consent) => ({
>>>>>>> Stashed changes
      user: { UserId: id, UserName: `U${id}`, EventYourCity: city },
      testimonial: {
        status: 'verified',
        video_status: 'none',
        before_image_path: `${id}/collage_before_${id}.jpg`,
        after_image_path: `${id}/collage_after_${id}.jpg`,
        before_weight_kg: 80,
        after_weight_kg: 70 - id,
        ...(consent ? { website_display_consent_at: '2026-11-09T10:00:00Z' } : {}),
        ...(revoked ? { website_display_consent_revoked_at: '2026-11-10T10:00:00Z' } : {}),
      },
    });
    const { doCandidates } = selectPublicTeamMediaCandidates([
<<<<<<< Updated upstream
      verified(1, 'ConsentedLikedCity', true, false, true),
      verified(2, 'NoConsentCity', false, false, true),
      verified(3, 'RevokedCity', true, true, true),
      verified(4, 'NotLikedCity', true, false, false),
    ]);
    assert.deepEqual(doCandidates.map((d) => d.livingCity), ['ConsentedLikedCity']);
=======
      verified(1, 'ConsentedCity', true),
      verified(2, 'NoConsentCity', false),
    ]);
    assert.deepEqual(doCandidates.map((d) => d.livingCity), ['NoConsentCity', 'ConsentedCity']);
>>>>>>> Stashed changes
  });

  it('ranks by abs weight change then applies What We Do limit', () => {
    const rows = [
      collageRow(1, { city: 'A', beforeWeightKg: 80, afterWeightKg: 78 }), // 2
      collageRow(2, { city: 'B', beforeWeightKg: 90, afterWeightKg: 80 }), // 10
      collageRow(3, { city: 'C', beforeWeightKg: 70, afterWeightKg: 85 }), // 15 gain
      collageRow(4, { city: 'D' }), // missing weights last among small set
    ];
    const { doCandidates: small } = selectPublicTeamMediaCandidates(rows);
    assert.deepEqual(small.map((d) => d.userId), [3, 2, 1, 4]);

    for (let i = 0; i < 15; i += 1) {
      rows.push(collageRow(100 + i, {
        city: `X${i}`,
        beforeWeightKg: 60,
        afterWeightKg: 59.5, // 0.5 — beats missing weights, fills limit
      }));
    }
    const { doCandidates } = selectPublicTeamMediaCandidates(rows);
    assert.equal(doCandidates.length, PUBLIC_TEAM_MEDIA_LIMITS.whatWeDo);
    assert.deepEqual(doCandidates.slice(0, 3).map((d) => d.userId), [3, 2, 1]);
    assert.ok(!doCandidates.some((d) => d.userId === 4));
  });

  it('sortWhatWeDoByAbsWeightChange puts missing weights last', () => {
    const sorted = sortWhatWeDoByAbsWeightChange([
      { userId: 1, beforeWeightKg: 70, afterWeightKg: 68 },
      { userId: 2, beforeWeightKg: null, afterWeightKg: 60 },
      { userId: 3, beforeWeightKg: 90, afterWeightKg: 80 },
    ]);
    assert.deepEqual(sorted.map((d) => d.userId), [3, 1, 2]);
<<<<<<< Updated upstream
  });

  it('treats OTHER CITY as blank livingCity', () => {
    const { doCandidates } = selectPublicTeamMediaCandidates([
      collageRow(1, { city: 'OTHER CITY', beforeWeightKg: 80, afterWeightKg: 70 }),
      collageRow(2, { city: 'Other City', beforeWeightKg: 75, afterWeightKg: 70 }),
      collageRow(3, { city: 'CHENNAI', beforeWeightKg: 72, afterWeightKg: 70 }),
    ]);
    assert.deepEqual(doCandidates.map((d) => d.livingCity), ['', '', 'CHENNAI']);
=======
>>>>>>> Stashed changes
  });

  it('skips unverified rows for owner and uplines too', () => {
    const { doCandidates } = selectPublicTeamMediaCandidates([
      {
        publicBand: 'owner',
        user: { UserId: 1, UserName: 'Coach', EventYourCity: 'Salem' },
        testimonial: {
          status: 'pending',
          before_image_path: '1/collage_before_1.jpg',
          after_image_path: '1/collage_after_1.jpg',
        },
      },
    ]);
    assert.equal(doCandidates.length, 0);
  });

  it('signs selected candidates into public media lists with single imageUrl', async () => {
    const media = await signPublicTeamMedia({
      sayCandidates: [{ userId: 1, memberName: 'Priya', healthVideoPath: '1/health.mp4' }],
      doCandidates: [{
        userId: 1,
        livingCity: 'Chennai',
        imagePath: '1/collage_before_1.jpg',
        beforeWeightKg: 70,
        afterWeightKg: 65,
      }],
    }, {
      signVideo: async (p) => `https://cdn.example/${p}`,
      signImage: async (p) => `https://cdn.example/${p}`,
    });

    assert.equal(media.whatWeSay.length, 1);
    assert.equal(media.whatWeSay[0].healthVideoUrl, 'https://cdn.example/1/health.mp4');
    assert.equal(media.whatWeDo.length, 1);
    assert.equal(media.whatWeDo[0].imageUrl, 'https://cdn.example/1/collage_before_1.jpg');
    assert.equal(media.whatWeDo[0].livingCity, 'Chennai');
    assert.equal(media.whatWeDo[0].beforeImageUrl, undefined);
    assert.equal(media.whatWeDo[0].durationText, undefined);
    assert.equal(media.whatWeDo[0].memberName, undefined);
  });
});
