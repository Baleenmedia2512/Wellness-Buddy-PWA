/**
 * Run: node --test backend/features/coach-portfolio/__tests__/public-team-media.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLIC_TEAM_MEDIA_LIMITS,
  selectPublicTeamMediaCandidates,
  signPublicTeamMedia,
} from '../domain/public-team-media.rules.js';

describe('public-team-media.rules', () => {
  it('maps verified health videos to What We Say and photos to What We Do', () => {
    const { sayCandidates, doCandidates } = selectPublicTeamMediaCandidates([
      {
        user: { UserId: 1, UserName: 'Priya' },
        testimonial: {
          status: 'verified',
          video_status: 'verified',
          before_image_path: '1/before.jpg',
          after_image_path: '1/after.jpg',
          health_video_path: '1/health.mp4',
        },
      },
      {
        user: { UserId: 2, UserName: 'Karthik' },
        testimonial: {
          status: 'pending',
          video_status: 'pending',
          before_image_path: '2/before.jpg',
          after_image_path: '2/after.jpg',
          health_video_path: '2/health.mp4',
        },
      },
      {
        user: { UserId: 3, UserName: 'Anitha' },
        testimonial: {
          status: 'verified',
          video_status: 'none',
          before_image_path: '3/before.jpg',
          after_image_path: '3/after.jpg',
          health_video_path: null,
        },
      },
    ]);

    assert.equal(sayCandidates.length, 1);
    assert.equal(sayCandidates[0].memberName, 'Priya');
    assert.equal(doCandidates.length, 2);
    assert.deepEqual(doCandidates.map((d) => d.memberName).sort(), ['Anitha', 'Priya']);
  });

  it('does not require website display consent; verified rows show with or without consent_at', () => {
    const verified = (id, name, consent) => ({
      user: { UserId: id, UserName: name },
      testimonial: {
        status: 'verified',
        video_status: 'none',
        before_image_path: `${id}/before.jpg`,
        after_image_path: `${id}/after.jpg`,
        health_video_path: null,
        ...(consent ? { website_display_consent_at: '2026-11-09T10:00:00Z' } : {}),
      },
    });
    const { doCandidates } = selectPublicTeamMediaCandidates([
      verified(1, 'Consented', true),
      verified(2, 'NoConsent', false),
    ]);
    assert.deepEqual(doCandidates.map((d) => d.memberName), ['Consented', 'NoConsent']);
  });

  it('keeps owner and uplines first and tags the band; limits cut downline only', () => {
    const row = (id, name, publicBand) => ({
      publicBand,
      user: { UserId: id, UserName: name },
      testimonial: {
        status: 'verified',
        video_status: 'none',
        before_image_path: `${id}/before.jpg`,
        after_image_path: `${id}/after.jpg`,
      },
    });
    const downline = Array.from({ length: 20 }, (_, i) => row(100 + i, `D${i}`, 'downline'));
    const { doCandidates } = selectPublicTeamMediaCandidates([
      row(1, 'Coach', 'owner'),
      row(2, 'Upline', 'upline'),
      ...downline,
    ]);
    assert.equal(doCandidates.length, PUBLIC_TEAM_MEDIA_LIMITS.whatWeDo);
    assert.deepEqual(doCandidates.slice(0, 2).map((d) => [d.memberName, d.band]), [
      ['Coach', 'owner'],
      ['Upline', 'upline'],
    ]);
    assert.equal(doCandidates[2].band, 'downline');
  });

  it('skips unverified rows for owner and uplines too', () => {
    const { doCandidates } = selectPublicTeamMediaCandidates([
      {
        publicBand: 'owner',
        user: { UserId: 1, UserName: 'Coach' },
        testimonial: { status: 'pending', before_image_path: '1/b.jpg', after_image_path: '1/a.jpg' },
      },
    ]);
    assert.equal(doCandidates.length, 0);
  });

  it('signs selected candidates into public media lists', async () => {
    const media = await signPublicTeamMedia({
      sayCandidates: [{ userId: 1, memberName: 'Priya', healthVideoPath: '1/health.mp4' }],
      doCandidates: [{
        userId: 1,
        memberName: 'Priya',
        beforeImagePath: '1/before.jpg',
        afterImagePath: '1/after.jpg',
        beforeWeightKg: 70,
        afterWeightKg: 65,
        durationText: '90 days',
      }],
    }, {
      signVideo: async (p) => `https://cdn.example/${p}`,
      signImage: async (p) => `https://cdn.example/${p}`,
    });

    assert.equal(media.whatWeSay.length, 1);
    assert.equal(media.whatWeSay[0].healthVideoUrl, 'https://cdn.example/1/health.mp4');
    assert.equal(media.whatWeDo.length, 1);
    assert.equal(media.whatWeDo[0].beforeImageUrl, 'https://cdn.example/1/before.jpg');
  });
});
