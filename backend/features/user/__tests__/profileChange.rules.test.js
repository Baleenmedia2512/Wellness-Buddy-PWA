/**
 * Unit tests — unified profile-change sponsor OTP domain rules (§5.1).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROFILE_CHANGE_FIRST_FILL_OTP_MIN_APP_VERSION,
  PROFILE_CHANGE_OTP_MIN_APP_VERSION,
  buildProfileChangeEmailDetailRows,
  buildProfileChangePhotoPreview,
  classifyProfileGatedChanges,
  existingSnapshotFromUser,
  isFirstFillProfileOtpActive,
  isUnifiedProfileChangeOtpActive,
  stripGatedChangesFromInput,
} from '../domain/profileChange.rules.js';

describe('profileChange.rules', () => {
  it('activates only for flag + app >= 3.5.8', () => {
    assert.equal(isUnifiedProfileChangeOtpActive({
      flagEnabled: true,
      appVersion: '3.5.8',
    }), true);
    assert.equal(isUnifiedProfileChangeOtpActive({
      flagEnabled: true,
      appVersion: '3.5.7',
    }), false);
    assert.equal(isUnifiedProfileChangeOtpActive({
      flagEnabled: true,
      appVersion: null,
    }), false);
    assert.equal(isUnifiedProfileChangeOtpActive({
      flagEnabled: false,
      appVersion: '3.5.8',
    }), false);
  });

  it('activates first-fill OTP only for flag + app >= 3.5.9', () => {
    assert.equal(isFirstFillProfileOtpActive({
      flagEnabled: true,
      appVersion: '3.5.9',
    }), true);
    assert.equal(isFirstFillProfileOtpActive({
      flagEnabled: true,
      appVersion: '3.5.8',
    }), false);
    assert.equal(isFirstFillProfileOtpActive({
      flagEnabled: true,
      appVersion: null,
    }), false);
    assert.equal(isFirstFillProfileOtpActive({
      flagEnabled: false,
      appVersion: '3.5.9',
    }), false);
  });

  it('treats first fill as free on 3.5.8 path and OTP when requireOtpForFirstFill', () => {
    const first = classifyProfileGatedChanges({
      existing: { phoneNumber: null, height: null },
      incoming: { phoneNumber: '9876543210', height: 170 },
    });
    assert.equal(first.needsOtp, false);
    assert.deepEqual(Object.keys(first.firstFills).sort(), ['height', 'phoneNumber']);
    assert.deepEqual(first.changedKeys, []);

    const firstWithOtp = classifyProfileGatedChanges({
      existing: { phoneNumber: null, height: null },
      incoming: { phoneNumber: '9876543210', height: 170 },
      requireOtpForFirstFill: true,
    });
    assert.equal(firstWithOtp.needsOtp, true);
    assert.deepEqual(Object.keys(firstWithOtp.firstFills).sort(), ['height', 'phoneNumber']);
    assert.deepEqual(firstWithOtp.changedKeys.sort(), ['height', 'phoneNumber']);

    const change = classifyProfileGatedChanges({
      existing: { phoneNumber: '9876543210', height: 170 },
      incoming: { phoneNumber: '9999999999', height: 172 },
    });
    assert.equal(change.needsOtp, true);
    assert.deepEqual(change.changedKeys.sort(), ['height', 'phoneNumber']);
  });

  it('batches multiple gated changes into one OTP set', () => {
    const result = classifyProfileGatedChanges({
      existing: {
        phoneNumber: '111',
        aboutMe: 'old',
        professionalTitle: 'Coach',
        profileImage: true,
      },
      incoming: {
        phoneNumber: '222',
        aboutMe: 'new',
        professionalTitle: 'Coach',
        profileImage: 'data:image/jpeg;base64,abc',
      },
    });
    assert.equal(result.needsOtp, true);
    assert.deepEqual(result.changedKeys.sort(), ['aboutMe', 'phoneNumber', 'profileImage']);
    assert.equal('professionalTitle' in result.changes, false);
  });

  it('does not lock profileImage when existing snapshot has no profile photo (false)', () => {
    const existing = existingSnapshotFromUser({ ProfileImage: null });
    assert.equal(existing.profileImage, false);

    const firstUpload = classifyProfileGatedChanges({
      existing,
      incoming: { profileImage: 'data:image/jpeg;base64,abc' },
      requireOtpForFirstFill: false,
    });
    assert.equal(firstUpload.needsOtp, false);
    assert.deepEqual(firstUpload.changedKeys, []);
    assert.equal(firstUpload.firstFills.profileImage, 'data:image/jpeg;base64,abc');

    const withExistingPhoto = existingSnapshotFromUser({ ProfileImage: 'data:image/jpeg;base64,old' });
    assert.equal(withExistingPhoto.profileImage, true);
    const laterChange = classifyProfileGatedChanges({
      existing: withExistingPhoto,
      incoming: { profileImage: 'data:image/jpeg;base64,new' },
      requireOtpForFirstFill: false,
    });
    assert.equal(laterChange.needsOtp, true);
    assert.deepEqual(laterChange.changedKeys, ['profileImage']);
  });

  it('strips only change keys from an update input', () => {
    const stripped = stripGatedChangesFromInput({
      phoneNumber: '222',
      height: 172,
      name: 'Keep me',
      profileIntro: { aboutMe: 'new', qualification: 'keep' },
    }, ['phoneNumber', 'aboutMe']);
    assert.equal(stripped.phoneNumber, undefined);
    assert.equal(stripped.height, 172);
    assert.equal(stripped.name, 'Keep me');
    assert.equal(stripped.profileIntro.aboutMe, undefined);
    assert.equal(stripped.profileIntro.qualification, 'keep');
  });

  it('documents min app versions for legacy dual-path', () => {
    assert.equal(PROFILE_CHANGE_OTP_MIN_APP_VERSION, '3.5.8');
    assert.equal(PROFILE_CHANGE_FIRST_FILL_OTP_MIN_APP_VERSION, '3.5.9');
  });

  it('includes new field values in coach email detail rows', () => {
    const rows = buildProfileChangeEmailDetailRows({
      changes: {
        communityId: 'WB9900',
        height: 175,
        phoneNumber: '9999999999',
      },
      existing: {
        communityId: 'OLD123',
        height: 170,
        phoneNumber: '8888888888',
      },
      changedKeys: ['communityId', 'height', 'phoneNumber'],
    });
    assert.deepEqual(rows, [
      { label: 'Current Community ID', value: 'OLD123' },
      { label: 'New Community ID', value: 'WB9900' },
      { label: 'Current Height', value: '170 cm' },
      { label: 'New Height', value: '175 cm' },
      { label: 'Current Phone number', value: '8888888888' },
      { label: 'New Phone number', value: '9999999999' },
    ]);
  });

  it('embeds the new profile photo in the coach approval email', () => {
    const jpeg = Buffer.from('profile-photo').toString('base64');
    const preview = buildProfileChangePhotoPreview(`data:image/jpeg;base64,${jpeg}`);
    assert.equal(preview.attachment.cid, 'profile-change-photo');
    assert.equal(preview.attachment.contentType, 'image/jpeg');
    assert.equal(preview.attachment.contentDisposition, 'inline');
    assert.equal(preview.attachment.content.toString(), 'profile-photo');
    assert.match(preview.html, /src="cid:profile-change-photo"/);
    assert.match(preview.html, /New profile photo/);

    const remote = buildProfileChangePhotoPreview('https://cdn.example.com/avatar.jpg');
    assert.equal(remote.attachment, null);
    assert.match(remote.html, /src="https:\/\/cdn\.example\.com\/avatar\.jpg"/);

    assert.equal(buildProfileChangePhotoPreview(true), null);
    assert.equal(buildProfileChangePhotoPreview('javascript:alert(1)'), null);
    assert.equal(buildProfileChangePhotoPreview(''), null);
  });

  it('treats GUEST as unlocked default and first move to a real role as first_fill', () => {
    const stayGuest = classifyProfileGatedChanges({
      existing: { eventLevel: null },
      incoming: { eventLevel: 'GUEST' },
    });
    assert.equal(stayGuest.needsOtp, false);
    assert.equal(Object.keys(stayGuest.firstFills).length, 0);

    const firstRole = classifyProfileGatedChanges({
      existing: { eventLevel: 'GUEST' },
      incoming: { eventLevel: 'PC' },
    });
    assert.equal(firstRole.needsOtp, false);
    assert.equal(firstRole.firstFills.eventLevel, 'PC');

    const laterChange = classifyProfileGatedChanges({
      existing: { eventLevel: 'PC' },
      incoming: { eventLevel: 'SV' },
    });
    assert.equal(laterChange.needsOtp, true);
    assert.deepEqual(laterChange.changedKeys, ['eventLevel']);
  });

  it('treats dd/mm/yyyy and YYYY-MM-DD join dates as equal after approve', () => {
    const same = classifyProfileGatedChanges({
      existing: { herbalifeJoinedOn: '2026-11-30' },
      incoming: { herbalifeJoinedOn: '30/11/2026' },
      requireOtpForFirstFill: true,
    });
    assert.equal(same.needsOtp, false);
    assert.deepEqual(same.changedKeys, []);
  });

  it('parses recovered_health_issues JSON strings in snapshots', () => {
    const change = classifyProfileGatedChanges({
      existing: {
        recoveredHealthIssues: '["None","Diabetes Type 1"]',
      },
      incoming: {
        recoveredHealthIssues: ['None', 'Diabetes Type 1'],
      },
      requireOtpForFirstFill: true,
    });
    assert.equal(change.needsOtp, false);
  });

  it('gates initial weight changes and first fills like other locked fields', () => {
    const unchanged = classifyProfileGatedChanges({
      existing: { initialWeight: 80 },
      incoming: { initialWeight: 80.005 },
      requireOtpForFirstFill: true,
    });
    assert.equal(unchanged.needsOtp, false);

    const change = classifyProfileGatedChanges({
      existing: { initialWeight: 80 },
      incoming: { initialWeight: 75 },
    });
    assert.equal(change.needsOtp, true);
    assert.deepEqual(change.changedKeys, ['initialWeight']);

    const firstFree = classifyProfileGatedChanges({
      existing: { initialWeight: null },
      incoming: { initialWeight: 72.5 },
    });
    assert.equal(firstFree.needsOtp, false);
    assert.equal(firstFree.firstFills.initialWeight, 72.5);

    const firstOtp = classifyProfileGatedChanges({
      existing: { initialWeight: null },
      incoming: { initialWeight: 72.5 },
      requireOtpForFirstFill: true,
    });
    assert.equal(firstOtp.needsOtp, true);
    assert.deepEqual(firstOtp.changedKeys, ['initialWeight']);
  });

  it('formats initial weight in coach email detail rows', () => {
    const rows = buildProfileChangeEmailDetailRows({
      changes: { initialWeight: 75 },
      existing: { initialWeight: 80 },
      changedKeys: ['initialWeight'],
    });
    assert.deepEqual(rows, [
      { label: 'Current Initial weight', value: '80 kg' },
      { label: 'New Initial weight', value: '75 kg' },
    ]);
  });

  it('strips initialWeight from update input when deferred to OTP', () => {
    const stripped = stripGatedChangesFromInput({
      initialWeight: 75,
      name: 'Keep me',
    }, ['initialWeight']);
    assert.equal(stripped.initialWeight, undefined);
    assert.equal(stripped.name, 'Keep me');
  });
});
