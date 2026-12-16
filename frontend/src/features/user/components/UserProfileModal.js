// src/features/user/components/UserProfileModal.js
// Modal: view/edit profile (name, height, phone, BMR, diet).
// Avatar is ProfileImage only (Centre transformation photo is independent).
import React, { useCallback, useEffect, useState } from 'react';
import { getUserContext } from '../../../shared/services/userIdentity';
import useProfileForm from '../hooks/useProfileForm';
import { fetchProfile, saveProfile } from '../services/profileService';
import { communityPositionFromProfile } from '../domain/communityPosition';
import { resolveDisplayedHerbalifeJoinedOn } from '../domain/profileIntro';
import { overlayProfileOtpConfirmation } from '../domain/profileOtpHold';
import { syncMarathonWeightComparisonFromProfile } from '../../marathon/marathonWeightComparisonCache';
import { loadProfileMarathonWeightComparison } from '../../marathon';
import UserProfileHeader from './profile/UserProfileHeader';
import UserProfileBody from './profile/UserProfileBody';
import UserProfileFooter from './profile/UserProfileFooter';

const UserProfileModal = ({ isOpen, onClose, user, userRole = 'user', onProfileUpdate }) => {
  const form = useProfileForm();
  const [profileImagePreview, setProfileImagePreview] = useState(null);
  const [latestWeight, setLatestWeight] = useState(null);
  const [initialWeight, setInitialWeight] = useState(null);
  const [initialWeightDate, setInitialWeightDate] = useState(null);
  const [marathonWeightComparison, setMarathonWeightComparison] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [hasSaved, setHasSaved] = useState(false);
  const [hasVerifiedCommunityId, setHasVerifiedCommunityId] = useState(false);
  const [communityPositionRequest, setCommunityPositionRequest] = useState(null);

  const loadProfile = useCallback(async (options = {}) => {
    const cacheBust = options?.cacheBust === true;
    if (!cacheBust) setIsLoading(true);
    setError('');
    try {
      const { data: loaded } = await fetchProfile({
        email: user?.email,
        userId: user?.id || user?.UserId || user?.userId,
        cacheBust,
      });
      const data = overlayProfileOtpConfirmation(
        loaded,
        user?.id || user?.UserId || user?.userId,
      );
      if (data) {
        form.reload({
          name: data.userName || user.name || '',
          height: data.height ? String(data.height) : '',
          phone: data.phoneNumber || '',
          dietType: data.dietType || '',
          gender: data.gender || '',
          bmr: data.latestBmr ? String(Math.round(data.latestBmr)) : '',
          physicalActivityLevel: data.physicalActivityLevel || '',
          weightGoalMode: data.weightGoalMode || null,
          bodyFat: data.latestWeightBodyFat != null
            ? String(data.latestWeightBodyFat)
            : (data.bodyFat != null ? String(data.bodyFat) : ''),
          latestWeightBodyFat: data.latestWeightBodyFat ?? null,
          email: data.email || user?.email || '',
          communityId: data.communityId != null ? String(data.communityId) : '',
          workingPhysicalCentreId: data?.workingPhysicalCentre?.id != null
            ? String(data.workingPhysicalCentre.id)
            : '',
          eventTranslation: data.eventTranslation || '',
          eventYourCity: data.eventYourCity || '',
          eventLevel: communityPositionFromProfile(
            data,
            user?.id || user?.UserId || user?.userId,
          ),
          professionalTitle: data.professionalTitle || '',
          instagram: data.instagram || '',
          youtube: data.youtube || '',
          linkedin: data.linkedin || '',
          herbalifeJoinedOn: resolveDisplayedHerbalifeJoinedOn(data),
          aboutMe: data.aboutMe || '',
          qualification: data.qualification || '',
          languages: Array.isArray(data.languages) ? data.languages : [],
          bodyMetrics: data.bodyMetrics || null,
        });
        setHasVerifiedCommunityId(Boolean(data?.teamSeat || data?.communityId || data?.teamId));
        setCommunityPositionRequest(data.communityPositionRequest || null);
        setLatestWeight(data.latestWeight ? parseFloat(data.latestWeight) : null);
        setInitialWeight(data.initialWeight != null ? parseFloat(data.initialWeight) : null);
        setInitialWeightDate(data.initialWeightDate || null);
        const comparisonFromServer = data.marathonWeightComparison || null;
        setMarathonWeightComparison(comparisonFromServer);
        syncMarathonWeightComparisonFromProfile(data);
        void loadProfileMarathonWeightComparison({
          userId: user?.id,
          timezoneSource: data.timezone || user,
          fromProfile: comparisonFromServer,
        }).then((resolved) => {
          if (!resolved) return;
          setMarathonWeightComparison(resolved);
          syncMarathonWeightComparisonFromProfile({ marathonWeightComparison: resolved });
        });
      setProfileImagePreview(
        data?.profileImage ||
        user?.photoURL ||
        user?.ProfileImage ||
        null
      );
      }
    } catch (e) { setError(e.message || 'Failed to load profile.'); }
    finally { setIsLoading(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: listed deps would cause an infinite re-render
  }, [user]);

  useEffect(() => {
    if (isOpen && user?.email) {
      setSuccessMessage(''); setHasSaved(false); setError('');
      loadProfile();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: listed deps would cause an infinite re-render
  }, [isOpen, user?.email]);

  useEffect(() => {
    if (!successMessage) return;
    const t = setTimeout(() => { setSuccessMessage(''); onClose(); }, 2000);
    return () => clearTimeout(t);
  }, [successMessage, onClose]);

  const handleSave = useCallback(async () => {
    setError(''); setSuccessMessage(''); setIsSaving(true);
    try {
      const err = form.validate({ requireDiet: false, requireFat: false, maxHeight: 198 });
      if (err) { setError(err); return; }
      const data = await saveProfile(form.payload(user.email, {}));
      onProfileUpdate?.({
        name: form.name,
        height: form.height ? parseFloat(form.height) : null,
        bmr: form.bmr ? parseFloat(form.bmr) : null,
        physicalActivityLevel: form.physicalActivityLevel || null,
        dietType: form.dietType || null,
        communityId: form.communityId || null,
        profileImage: profileImagePreview || null,
      });
      if (user?.id) getUserContext(user.id).catch(() => {});
      await loadProfile();
      setSuccessMessage(data.message || 'Profile saved successfully!');
      setHasSaved(true);
    } catch (e) { setError(e.message || 'Failed to save profile'); }
    finally { setIsSaving(false); }
  }, [form, profileImagePreview, user, loadProfile, onProfileUpdate]);

  const handleCancel = () => { if (!isSaving) { setError(''); onClose(); } };

  if (!isOpen) return null;

  const saveDisabled = isSaving || !form.isDirty;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto">
        <UserProfileHeader
          user={user}
          name={form.name}
          userRole={userRole}
          profileImagePreview={profileImagePreview}
          onClose={handleCancel}
          isSaving={isSaving}
        />
        <UserProfileBody isLoading={isLoading} form={form} email={user?.email || form.email}
          latestWeight={latestWeight} initialWeight={initialWeight}
          initialWeightDate={initialWeightDate}
          marathonWeightComparison={marathonWeightComparison}
          userId={user?.id || user?.UserId || user?.userId || null}
          hasVerifiedCommunityId={hasVerifiedCommunityId}
          communityPositionRequest={communityPositionRequest}
          onCommunityPositionSettled={() => {
            setCommunityPositionRequest(null);
            loadProfile({ cacheBust: true });
          }}
          error={error} successMessage={successMessage}
        />
        {!isLoading && (
          <UserProfileFooter isSaving={isSaving} hasSaved={hasSaved} disabled={saveDisabled}
            onCancel={handleCancel} onSave={handleSave} />
        )}
      </div>
    </div>
  );
};

export default UserProfileModal;
