// src/features/user/components/UserProfilePage.js
//
// Inline full-page profile editor — replaces the old UserProfileModal overlay.
// Rendered as a first-class page route inside App.js (showProfilePage=true).
//
// Sections:
//   1. Avatar (tap to change — ProfileImage only; independent of Centre)
//   2. Profile fields (name, height, phone, community ID / team code, email, diet, BMR, PAL)
//   3. Transformation photos (Left / Centre / Right — same as onboarding; do not update avatar)
//   4. Settings  (auto camera toggle)
//   5. Account actions (recover, sign out, delete account)
// Go Premium sits on the green title row, not in Account.
//
// Lead pre-fill: on first load, if the profile has no name or phone and the
// user has a phone number from auth, the app checks for a counselling lead
// record with the same phone and pre-populates the form fields.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, LogOut, Trash2, CheckCircle, Sparkles, Camera, KeyRound } from 'lucide-react';
import { getUserContext } from '../../../shared/services/userIdentity';
import * as Session from '../../../shared/services/sessionStorage';
import {
  isAutoCameraOnResumeEnabled,
  setAutoCameraOnResumeEnabled,
} from '../../../shared/utils/autoCameraPreference';
import useProfileForm, { clearDraftHealthIssues, readDraftHealthIssues } from '../hooks/useProfileForm';
import {
  fetchProfile,
  saveProfile,
  requestCommunityId,
  verifyCommunityIdOtp,
  requestHeightChangeOtp,
  verifyHeightChangeOtp,
  requestProfileChangeOtp,
} from '../services/profileService';
import { syncMarathonWeightComparisonFromProfile } from '../../marathon/marathonWeightComparisonCache';
import { loadProfileMarathonWeightComparison } from '../../marathon';
import { fetchMyAssessment, fetchLeadByPhone } from '../../counselling/services/counsellingApi';
import UserProfileFields from './profile/UserProfileFields';
import ProfileEmailKycSection from './profile/ProfileEmailKycSection';
import CommunityIdField from './profile/CommunityIdField';
import CommunityPositionField from './profile/CommunityPositionField';
import WorkingPhysicalCentreField from './profile/WorkingPhysicalCentreField';
import EventProfilePrefsFields from './profile/EventProfilePrefsFields';
import ProfileIntroFields from './profile/ProfileIntroFields';
import UserProfileBodyMetrics from './profile/UserProfileBodyMetrics';
import IdealWeightCards from './profile/IdealWeightCards';
import DietDropdown from './profile/DietDropdown';
import TransformationPhotosSection from './profile/TransformationPhotosSection';
import HealthIssuesFilterSelect from '../../body-parameters-card/components/HealthIssuesFilterSelect';
import { EmojiOrNative } from '../../../shared/components/icons/EmojiImage';
import BathroomScaleIcon from '../../../shared/components/icons/BathroomScaleIcon';
import { deriveWeightGoalMode } from '../../weight/services/weightFormService';
import DeleteAccountModal from './DeleteAccountModal';
import ChangeProfilePhotoModal from './ChangeProfilePhotoModal';
import ProfilePhotoViewer from './picture/ProfilePhotoViewer';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import { invalidateHasTeamMembersCache } from '../../team/services/teamSearchService';
import {
  bumpAvatarDisplayVersion,
  getAvatarDisplayVersion,
  resolveClientAvatarSrc,
  subscribeAvatarDisplayVersion,
} from '../services/avatarDisplayVersion';
import { getCachedProfile, getProfile } from '../services/user.api';
import { getApiBaseUrl } from '../../../config/api.config';
import useTransformationPhotos from '../hooks/useTransformationPhotos';
import { persistOnboardingTestimonialPhotos } from '../services/persistOnboardingTestimonialPhotos';
import { hasValidProfileName } from '../domain/profileCompleteness';
import { isFlagEnabled } from '../../../config/featureFlags';
import { COMMUNITY_ID_OTP_FLAG } from '../domain/communityId';
import {
  COMMUNITY_POSITION_OTP_FLAG,
  communityPositionFromProfile,
  rememberConfirmedCommunityPosition,
} from '../domain/communityPosition';
import { consumeCommunityPositionFill } from '../domain/communityPositionFocus';
import {
  clearProfileIntroFill,
  peekProfileIntroFill,
  profileIntroFieldDomId,
  scrollProfileFieldIntoView,
} from '../domain/profileIntroFocus';
import {
  overlayProfileOtpConfirmation,
  rememberProfileOtpConfirmation,
} from '../domain/profileOtpHold';
import { HEIGHT_CHANGE_OTP_FLAG, isHeightLocked, validateHeightCm } from '../domain/heightChange';
import {
  classifyProfileGatedChanges,
  extractGatedFromPayload,
  flattenPendingProfilePatch,
  gatedSnapshotFromProfile,
  labelsForChangedKeys,
  stripGatedChangesFromInput,
  usesFirstFillProfileOtp,
  usesUnifiedProfileChangeOtp,
} from '../domain/profileChange';
import { resolveDisplayedHerbalifeJoinedOn } from '../domain/profileIntro';
import { looksLikeEmail } from '../domain/onboardingEmail';
import { EMAIL_OTP_LENGTH } from '../domain/otpLength';
import useOtpInput from '../hooks/useOtpInput';
import OtpInputCells from '../../../shared/components/OtpInputCells.jsx';
import GoPremiumButton from '../../payments/components/GoPremiumButton';
import { PremiumAvatarRing, PremiumCrownMark } from '../../payments/components/PremiumBadge';
import usePremiumStatus from '../../payments/hooks/usePremiumStatus';
import { buildHomePlanStatus } from '../../payments/domain/homePlanStatus.rules';
import useReportAccess from '../../reports/hooks/useReportAccess';
import { AdminGbpListingButton } from '../../gbp-listing';
import { formatAppRoleLabel } from '../../../shared/constants/roles';
import CoachEmailApprovalBanner from './profile/CoachEmailApprovalBanner';

const COLORS = ['bg-blue-500', 'bg-green-500', 'bg-purple-500', 'bg-pink-500', 'bg-indigo-500', 'bg-yellow-500', 'bg-red-500', 'bg-teal-500'];
const colorOf = (name, email) => COLORS[(name || email || '').length % COLORS.length];
const initialOf = (name, email) => (name || email || 'U').charAt(0).toUpperCase();

/** Prefer any known account email — session `user.email` alone is often empty after phone OTP. */
function resolveAccountEmail(user, formEmail) {
  const otpUser = Session.getOtpUser();
  const candidates = [
    formEmail,
    user?.email,
    user?.Email,
    otpUser?.email,
    otpUser?.Email,
    Session.getUserEmail(),
  ];
  for (const c of candidates) {
    const v = String(c || '').trim();
    if (v.includes('@')) return v;
  }
  return '';
}

const UserProfilePage = ({
  user,
  userRole = 'user',
  onBack,
  onSignOut,
  onProfileUpdate,
  /** null = fail-open; object = Admin Config page-access map */
  allowedPages = null,
  /** Bumped after Home weight save / profile photo so Current + marathon refresh. */
  refreshKey = 0,
}) => {
  const form = useProfileForm({ userId: user?.id || Session.getDbUserId() || null });
  const formRef = useRef(form);
  formRef.current = form;
  const loadedUserIdRef = useRef(null);
  const resolvedUserId = user?.id ?? user?._id ?? user?.UserId ?? user?.userId ?? form.userId ?? Session.getDbUserId() ?? null;
  const premiumUserId = user?.id || user?.UserId || user?.userId || Session.getDbUserId() || null;
  const {
    premium: isPremiumMember,
    daysLeft: premiumDaysLeft,
    expiresAtDisplay: premiumExpiresAtDisplay,
    refresh: refreshPremium,
  } = usePremiumStatus(premiumUserId);
  const trialAccess = useReportAccess(isPremiumMember ? null : premiumUserId);
  const onTrial = !isPremiumMember && trialAccess.access === 'trial';
  const planStatus = buildHomePlanStatus({
    premium: isPremiumMember,
    trial: onTrial,
    daysLeft: isPremiumMember ? premiumDaysLeft : trialAccess.daysLeft,
    expiresAtDisplay: isPremiumMember
      ? premiumExpiresAtDisplay
      : trialAccess.expiresAtDisplay,
  });
  const transformationPhotos = useTransformationPhotos();
  const [profileImagePreview, setProfileImagePreview] = useState(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [avatarVersion, setAvatarVersion] = useState(getAvatarDisplayVersion);
  const [latestWeight, setLatestWeight] = useState(null);
  const [initialWeightDate, setInitialWeightDate] = useState(null);
  const [marathonWeightComparison, setMarathonWeightComparison] = useState(null);
  const [coachName, setCoachName] = useState('');
  const [sponsorEmail, setSponsorEmail] = useState('');
  const [idealCoachName, setIdealCoachName] = useState('');
  const [teamSeat, setTeamSeat] = useState(null);
  const [savedCommunityId, setSavedCommunityId] = useState('');
  const [communityIdRequest, setCommunityIdRequest] = useState(null);
  const [communityPositionRequest, setCommunityPositionRequest] = useState(null);
  const [communityIdPair, setCommunityIdPair] = useState(null);
  const [communityIdBusy, setCommunityIdBusy] = useState(false);
  const [communityIdError, setCommunityIdError] = useState('');
  const [lockedHeight, setLockedHeight] = useState(null);
  const [heightOtpBusy, setHeightOtpBusy] = useState(false);
  const [heightOtpError, setHeightOtpError] = useState('');
  const [heightOtpPending, setHeightOtpPending] = useState(false);
  const [heightOtpDestination, setHeightOtpDestination] = useState('');
  const [pendingHeightCm, setPendingHeightCm] = useState(null);
  const unifiedSaveOtp = usesUnifiedProfileChangeOtp();
  const firstFillNeedsOtp = usesFirstFillProfileOtp();
  const gatedBaselineRef = useRef({});
  const suggestedJoinDateRef = useRef('');
  const [profileChangeOtpOpen, setProfileChangeOtpOpen] = useState(false);
  const [profileChangeOtpBusy, setProfileChangeOtpBusy] = useState(false);
  const [profileChangeOtpError, setProfileChangeOtpError] = useState('');
  const [profileChangeOtpMeta, setProfileChangeOtpMeta] = useState(null);
  const [pendingProfileChange, setPendingProfileChange] = useState(null);
  // Start without spinner when Home/Header already warmed the shared profile cache.
  const [isLoading, setIsLoading] = useState(() => {
    const email = resolveAccountEmail(user, null);
    const uid = user?.id || user?.UserId || user?.userId || null;
    if (!email && !uid) return false;
    return !getCachedProfile({ email, userId: uid })?.data;
  });
  const [introHighlightKeys, setIntroHighlightKeys] = useState([]);
  useEffect(() => {
    if (isLoading || !consumeCommunityPositionFill()) return undefined;
    let tries = 0;
    const timer = setInterval(() => {
      const field = document.getElementById('profile-community-position');
      tries += 1;
      if (field) {
        field.scrollIntoView({ behavior: 'smooth', block: 'center' });
        field.focus?.();
        clearInterval(timer);
      } else if (tries > 20) {
        clearInterval(timer);
      }
    }, 200);
    return () => clearInterval(timer);
  }, [isLoading]);
  useEffect(() => {
    if (isLoading) return undefined;
    const keys = peekProfileIntroFill();
    if (!keys.length) return undefined;
    setIntroHighlightKeys(keys);
    let tries = 0;
    let done = false;
    const firstId = profileIntroFieldDomId(keys[0]);
    const attemptScroll = () => {
      if (done) return;
      const field = document.getElementById(firstId);
      tries += 1;
      if (field) {
        done = true;
        // Wait one frame so red highlight layout is applied, then scroll the ios-scroll-body.
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            scrollProfileFieldIntoView(field);
            const focusable = field.querySelector('input, textarea, button');
            try {
              focusable?.focus?.({ preventScroll: true });
            } catch {
              focusable?.focus?.();
            }
            clearProfileIntroFill();
          });
        });
        return;
      }
      if (tries > 40) {
        done = true;
        clearProfileIntroFill();
      }
    };
    const timer = setInterval(attemptScroll, 100);
    attemptScroll();
    return () => {
      clearInterval(timer);
    };
  }, [isLoading]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [hasSaved, setHasSaved] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [emailKycMode, setEmailKycMode] = useState('verify'); // verify | recover
  const emailKycRef = useRef(null);
  const [showChangePhotoModal, setShowChangePhotoModal] = useState(false);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [startPhotoRecrop, setStartPhotoRecrop] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [leadPreFilled, setLeadPreFilled] = useState(false); // true once we've pre-filled from lead
  const leadPreFilledRef = useRef(false);
  const profileLoadGenRef = useRef(0);
  const heightVerifyFlightRef = useRef(false);
  const communityIdVerifyFlightRef = useRef(false);
  const [autoCameraEnabled, setAutoCameraEnabled] = useState(
    () => isAutoCameraOnResumeEnabled()
  );

  const accountEmail = useMemo(
    () => resolveAccountEmail(user, form.email),
    [user, form.email],
  );

  // Stable identity for loads — never depend on form.email (reload updates it and
  // would re-trigger loadProfile forever → Personal Details spinner stuck).
  const sessionEmail = useMemo(
    () => resolveAccountEmail(user, null),
    [user],
  );
  const sessionUserId = user?.id || user?.UserId || user?.userId || null;

  const loadProfile = useCallback(async ({
    userId: forceUserId = null,
    email: forceEmail = null,
    cacheBust = false,
    preserveDraft = false,
  } = {}) => {
    const emailKey = forceEmail || sessionEmail;
    const uid = forceUserId || sessionUserId;
    if (!emailKey && !uid) {
      setIsLoading(false);
      return;
    }
    const loadGen = ++profileLoadGenRef.current;
    setError('');

    const applyProfileData = (incoming) => {
      const data = overlayProfileOtpConfirmation(incoming, uid);
      const currentForm = formRef.current || form;
      const draftIssues = (Array.isArray(currentForm?.recoveredHealthIssues) && currentForm.recoveredHealthIssues.length > 0)
        ? currentForm.recoveredHealthIssues
        : (readDraftHealthIssues(uid) || []);
      const hasDraftIssues = Array.isArray(draftIssues) && draftIssues.length > 0;
      const serverIssues = Array.isArray(data?.recoveredHealthIssues) ? data.recoveredHealthIssues : [];
      const keepDraftIssues = preserveDraft || hasDraftIssues;

      const profileData = {
        name: (preserveDraft && currentForm?.name) ? currentForm.name : (data?.userName || ''),
        height: (preserveDraft && currentForm?.height) ? currentForm.height : (data?.height ? String(data.height) : ''),
        phone: (preserveDraft && currentForm?.phone) ? currentForm.phone : (data?.phoneNumber || ''),
        dietType: (preserveDraft && currentForm?.dietType) ? currentForm.dietType : (data?.dietType || ''),
        gender: (preserveDraft && currentForm?.gender) ? currentForm.gender : (data?.gender || ''),
        bmr: (preserveDraft && currentForm?.bmr) ? currentForm.bmr : (data?.latestBmr ? String(Math.round(data.latestBmr)) : ''),
        physicalActivityLevel: (preserveDraft && currentForm?.physicalActivityLevel) ? currentForm.physicalActivityLevel : (data?.physicalActivityLevel || ''),
        weightGoalMode: (preserveDraft && currentForm?.weightGoalMode) ? currentForm.weightGoalMode : (data?.weightGoalMode || 'loss'),
        bodyFat: (preserveDraft && currentForm?.bodyMetrics?.fatPercent)
          ? currentForm.bodyMetrics.fatPercent
          : (data?.latestWeightBodyFat != null
            ? String(data.latestWeightBodyFat)
            : (data?.bodyFat != null ? String(data.bodyFat) : '')),
        latestWeightBodyFat: data?.latestWeightBodyFat ?? null,
        email: data?.email || emailKey || '',
        communityId: (() => {
          if (preserveDraft && currentForm?.communityId) return currentForm.communityId;
          const fromProfile = data?.communityId != null ? String(data.communityId).trim() : '';
          if (fromProfile) return fromProfile;
          const pendingCode = data?.communityIdRequest?.communityId;
          if (pendingCode) return String(pendingCode).trim();
          if (data?.teamId) return String(data.teamId).trim();
          return '';
        })(),
        workingPhysicalCentreId: (preserveDraft && currentForm?.workingPhysicalCentreId)
          ? currentForm.workingPhysicalCentreId
          : (data?.workingPhysicalCentre?.id != null ? String(data.workingPhysicalCentre.id) : ''),
        eventTranslation: (preserveDraft && currentForm?.eventTranslation)
          ? currentForm.eventTranslation
          : (data?.eventTranslation || ''),
        eventYourCity: (preserveDraft && currentForm?.eventYourCity)
          ? currentForm.eventYourCity
          : (data?.eventYourCity || ''),
        eventLevel: (preserveDraft && currentForm?.eventLevel)
          ? currentForm.eventLevel
          : communityPositionFromProfile(data, uid),
        professionalTitle: (preserveDraft && currentForm?.professionalTitle)
          ? currentForm.professionalTitle
          : (data?.professionalTitle || ''),
        instagram: (preserveDraft && currentForm?.instagram) ? currentForm.instagram : (data?.instagram || ''),
        youtube: (preserveDraft && currentForm?.youtube) ? currentForm.youtube : (data?.youtube || ''),
        linkedin: (preserveDraft && currentForm?.linkedin) ? currentForm.linkedin : (data?.linkedin || ''),
        herbalifeJoinedOn: (preserveDraft && currentForm?.herbalifeJoinedOn)
          ? currentForm.herbalifeJoinedOn
          : resolveDisplayedHerbalifeJoinedOn(data),
        aboutMe: (preserveDraft && currentForm?.aboutMe) ? currentForm.aboutMe : (data?.aboutMe || ''),
        qualification: (preserveDraft && currentForm?.qualification) ? currentForm.qualification : (data?.qualification || ''),
        languages: (preserveDraft && Array.isArray(currentForm?.languages) && currentForm.languages.length > 0)
          ? currentForm.languages
          : (Array.isArray(data?.languages) ? data.languages : []),
        bodyMetrics: (preserveDraft && currentForm?.bodyMetrics) ? currentForm.bodyMetrics : (data?.bodyMetrics || null),
        recoveredHealthIssues: keepDraftIssues ? draftIssues : serverIssues,
        serverRecoveredHealthIssues: serverIssues,
        initialWeight: (preserveDraft && currentForm?.initialWeight)
          ? currentForm.initialWeight
          : (data?.initialWeight != null ? String(data.initialWeight) : ''),
      };

      form.reload(profileData, { preserveDraft });
      suggestedJoinDateRef.current = resolveDisplayedHerbalifeJoinedOn({
        herbalifeJoinedOn: '',
        herbalifeJoinedOnDefault: data?.herbalifeJoinedOnDefault,
      });
      gatedBaselineRef.current = gatedSnapshotFromProfile({
        ...profileData,
        // OTP still treats an unsaved default as empty until the user persists it.
        herbalifeJoinedOn: data?.herbalifeJoinedOn || '',
        phoneNumber: profileData.phone,
        initialWeight: data?.initialWeight != null ? data.initialWeight : null,
        hasProfileImage: Boolean(
          data?.profileImage
          || data?.avatarUrl
          || data?.hasProfileImage
          || data?.AvatarKey,
        ),
      });
      setLockedHeight(
        isHeightLocked(profileData.height) ? profileData.height : null,
      );
      setHeightOtpPending(false);
      setHeightOtpError('');
      setPendingHeightCm(null);
      setHeightOtpDestination('');
      setProfileChangeOtpOpen(false);
      setProfileChangeOtpError('');
      setPendingProfileChange(null);
      setProfileChangeOtpMeta(null);
      setLatestWeight(data?.latestWeight ? parseFloat(data.latestWeight) : null);
      setInitialWeightDate(data?.initialWeightDate || null);
      const comparisonFromServer = data?.marathonWeightComparison || null;
      setMarathonWeightComparison(comparisonFromServer);
      syncMarathonWeightComparisonFromProfile(data);
      void loadProfileMarathonWeightComparison({
        userId: uid,
        timezoneSource: data?.timezone || user,
        fromProfile: comparisonFromServer,
      }).then((resolved) => {
        if (!resolved) return;
        if (loadGen !== profileLoadGenRef.current) return;
        setMarathonWeightComparison(resolved);
        syncMarathonWeightComparisonFromProfile({ marathonWeightComparison: resolved });
      });
      setCoachName(
        (data?.sponsorName || data?.coachName)
          ? String(data.sponsorName || data.coachName).trim()
          : '',
      );
      setSponsorEmail(
        String(
          data?.communityIdRequest?.approverEmail
          || data?.sponsorEmail
          || '',
        ).trim(),
      );
      setIdealCoachName(data?.idealCoachName ? String(data.idealCoachName).trim() : '');
      setTeamSeat(data?.teamSeat || null);
      setSavedCommunityId(
        String(data?.communityId || data?.teamId || '').trim(),
      );
      setCommunityIdRequest(data?.communityIdRequest || null);
      setCommunityPositionRequest(data?.communityPositionRequest || null);
      setCommunityIdPair(data?.communityIdPair || null);
      setCommunityIdError('');
      transformationPhotos.loadFromProfile(data?.transformationPhotos);

      const savedProfileImage =
        typeof data?.profileImage === 'string' && data.profileImage.trim()
          ? data.profileImage
          : typeof user?.photoURL === 'string' && user.photoURL.trim()
            ? user.photoURL
            : typeof user?.ProfileImage === 'string' && user.ProfileImage.trim()
              ? user.ProfileImage
              : null;

      // After upload, preview is often a data URI while GET returns HTTPS.
      // resolveClientAvatarSrc ignores HTTPS and would hit /api/user/avatar —
      // keep the data URI so My Profile does not snap back to a stale proxy.
      setProfileImagePreview((prev) => {
        const prevData = typeof prev === 'string' && prev.startsWith('data:image/');
        const nextHttps = typeof savedProfileImage === 'string'
          && /^https?:\/\//i.test(savedProfileImage.trim());
        if (prevData && nextHttps) return prev;
        return savedProfileImage;
      });
      // Stop spinner as soon as core profile is ready — do not wait on counselling.
      setIsLoading(false);
      return profileData;
    };

    // Instant paint from Home/Header cache — avoid Personal Details spinner on every open.
    // After save (cacheBust) keep current fields visible — no full-section reload flash.
    if (!cacheBust) {
      const cached = getCachedProfile({ email: emailKey, userId: uid });
      if (cached?.data) {
        applyProfileData(cached.data);
      } else {
        setIsLoading(true);
      }
    }

    try {
      // Pass both keys so email-cached Home data and userId lookups share one cache.
      const { data } = await fetchProfile({
        userId: uid || undefined,
        email: emailKey || undefined,
        cacheBust,
      });
      // Drop stale responses (e.g. previous account after Recover — phone already cleared).
      if (loadGen !== profileLoadGenRef.current) return;
      if (!data) {
        setError('Failed to load profile.');
        setIsLoading(false);
        return;
      }
      const profileData = applyProfileData(data);

      // Counselling pre-fill only when key fields are still empty (background).
      const needsCounsellingPrefill =
        !leadPreFilledRef.current
        && (!profileData.name || !profileData.dietType || !profileData.phone);
      if (!needsCounsellingPrefill) return;

      let counselling = null;
      try {
        if (uid) {
          counselling = await fetchMyAssessment(uid);
        }
        if (loadGen !== profileLoadGenRef.current) return;
        if (!counselling) {
          const phoneForLookup = profileData.phone || user?.phoneNumber || user?.phone || '';
          if (phoneForLookup) {
            const lead = await fetchLeadByPhone(phoneForLookup);
            if (loadGen !== profileLoadGenRef.current) return;
            if (lead) {
              if (!profileData.name && lead.name) profileData.name = lead.name;
              if (!profileData.phone && lead.phone) profileData.phone = lead.phone;
              counselling = lead;
            }
          }
        }
        if (counselling) {
          if (!profileData.dietType && counselling.dietType) {
            profileData.dietType = counselling.dietType;
          }
          leadPreFilledRef.current = true;
          setLeadPreFilled(true);
          form.reload(profileData, { preserveDraft: true });
        }
      } catch {
        // Non-fatal — profile fields already shown.
      }
    } catch (e) {
      if (loadGen !== profileLoadGenRef.current) return;
      setError(e.message || 'Failed to load profile.');
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: avoid re-fetch loops from form identity
  }, [sessionEmail, sessionUserId]);

  useLayoutEffect(() => {
    // If this user is already loaded, do not re-run loadProfile or clear success messages
    // when sessionEmail changes (e.g. after in-page email verification)
    if (sessionUserId && loadedUserIdRef.current === sessionUserId) {
      return;
    }
    if (sessionEmail || sessionUserId) {
      loadedUserIdRef.current = sessionUserId;
      setSuccessMessage('');
      setHasSaved(false);
      setError('');
      // Soft open: reuse shared profile cache (Header/Home). Bust only after saves.
      loadProfile({ cacheBust: false });
      return;
    }
    setIsLoading(false);
  }, [sessionEmail, sessionUserId, loadProfile]);

  // Home weight save bumps refreshKey — re-fetch so Current Weight + marathon Today match.
  const prevRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === prevRefreshKeyRef.current) return;
    prevRefreshKeyRef.current = refreshKey;
    if (!sessionEmail && !sessionUserId) return;
    loadProfile({ cacheBust: true, preserveDraft: true }).catch(() => {});
  }, [refreshKey, sessionEmail, sessionUserId, loadProfile]);

  const finishSaveSuccess = useCallback(async ({ data, payload, photoExtras }) => {
    if (payload.bodyFat != null) {
      const persisted = data?.data?.bodyFat;
      if (persisted == null || !Number.isFinite(Number(persisted))) {
        setError(
          data?.data?.bodyFatError
          || 'Could not save Fat %. Please try again.',
        );
        return false;
      }
    }
    const leftPending = photoExtras?.transformationPhotos?.left || null;
    if (user?.id && leftPending) {
      try {
        await persistOnboardingTestimonialPhotos({
          userId: user.id,
          weightKg: latestWeight,
          leftImageBase64: leftPending,
          goalType: deriveWeightGoalMode({
            heightCm: form.height,
            currentWeightKg: latestWeight,
          }) || form.weightGoalMode || 'loss',
          recoveredHealthIssues: form.recoveredHealthIssues || [],
        });
      } catch {
        // Non-fatal — profile photos already saved.
      }
    }
    if (user?.id) {
      invalidateHasTeamMembersCache(user.id);
    }
    onProfileUpdate?.({
      name: form.name,
      height: form.height ? parseFloat(form.height) : null,
      physicalActivityLevel: form.physicalActivityLevel || null,
      dietType: form.dietType || null,
      communityId: form.communityId || null,
      teamSearchRefresh: true,
    });
    if (user?.id) getUserContext(user.id).catch(() => { });
    clearDraftHealthIssues(user?.id || sessionUserId);
    await loadProfile({ cacheBust: true });
    transformationPhotos.clearPending();
    setSuccessMessage(data.message || 'Profile saved successfully!');
    setHasSaved(true);
    loadProfile({ cacheBust: true }).catch(() => { });
    return true;
  }, [
    form,
    user,
    latestWeight,
    onProfileUpdate,
    loadProfile,
    transformationPhotos,
  ]);

  const handleSave = useCallback(async () => {
    setError('');
    setSuccessMessage('');
    setProfileChangeOtpError('');
    setIsSaving(true);
    try {
      const err = form.validate({ requireDiet: false, requireFat: false, maxHeight: 198 });
      if (err) { setError(err); return; }
      // Only send a verified account email — unverified addresses use Profile KYC OTP.
      const emailForSave = accountEmail || undefined;
      const payload = form.payload(emailForSave, {
        userId: user?.id || undefined,
        lockedHeight,
      });
      if (!emailForSave) {
        delete payload.email;
      }
      const photoExtras = transformationPhotos.payloadExtras();
      // Centre/Left/Right are transformation slots only — never update ProfileImage/avatar.
      Object.assign(payload, photoExtras);
      if (user?.id && !payload.userId) {
        payload.userId = user.id;
      }

      if (unifiedSaveOtp) {
        const incoming = extractGatedFromPayload(payload);
        const classified = classifyProfileGatedChanges({
          existing: gatedBaselineRef.current,
          incoming,
          requireOtpForFirstFill: firstFillNeedsOtp,
          suggestedJoinDate: suggestedJoinDateRef.current,
        });
        if (classified.needsOtp) {
          // Hold gated first fills (3.5.9+) and later changes for one coach OTP;
          // save non-gated (and free first fills on 3.5.8) immediately.
          const immediatePayload = stripGatedChangesFromInput(
            { ...payload },
            classified.changedKeys,
          );
          const data = await saveProfile(immediatePayload);
          const otpRes = await requestProfileChangeOtp({
            userId: user?.id || undefined,
            email: emailForSave,
            pendingProfile: classified.changes,
          });
          setPendingProfileChange(classified.changes);
          setProfileChangeOtpMeta({
            destination: otpRes.approverName || otpRes.destination || 'your coach',
            destinationEmail: otpRes.approverEmailMasked || '',
            changedFields: otpRes.changedFields || labelsForChangedKeys(classified.changedKeys),
            pendingProfile: classified.changes,
          });
          setProfileChangeOtpOpen(true);
          setSuccessMessage(
            data?.data?.needsProfileChangeOtp
              ? (data.message || 'Saved. Waiting for your coach to Approve the rest in email.')
              : 'Saved. Waiting for your coach to Approve your locked field changes in email.',
          );
          return;
        }
      }

      const data = await saveProfile(payload);
      await finishSaveSuccess({ data, payload, photoExtras });
    } catch (e) {
      setError(e.message || 'Failed to save profile');
    } finally {
      setIsSaving(false);
    }
  }, [
    form,
    user,
    accountEmail,
    lockedHeight,
    transformationPhotos,
    unifiedSaveOtp,
    firstFillNeedsOtp,
    finishSaveSuccess,
  ]);

  const handleProfileChangeResend = useCallback(async () => {
    const pending = pendingProfileChange || profileChangeOtpMeta?.pendingProfile;
    if (!pending || typeof pending !== 'object') return;
    setProfileChangeOtpError('');
    setProfileChangeOtpBusy(true);
    try {
      const otpRes = await requestProfileChangeOtp({
        userId: user?.id || undefined,
        email: accountEmail || undefined,
        pendingProfile: pending,
      });
      setProfileChangeOtpMeta({
        destination: otpRes.approverName || otpRes.destination || 'your coach',
        destinationEmail: otpRes.approverEmailMasked || '',
        changedFields: otpRes.changedFields || labelsForChangedKeys(Object.keys(pending)),
        pendingProfile: pending,
      });
      setSuccessMessage('Approval email resent to your coach.');
    } catch (e) {
      setProfileChangeOtpError(e.message || 'Could not resend the approval email.');
    } finally {
      setProfileChangeOtpBusy(false);
    }
  }, [pendingProfileChange, profileChangeOtpMeta, user, accountEmail]);

  // Email Approve happens outside the app — poll / focus-refresh until pending
  // gated values are present on the profile, then reload the form.
  useEffect(() => {
    if (!profileChangeOtpOpen) return undefined;
    const pending = pendingProfileChange || profileChangeOtpMeta?.pendingProfile;
    if (!pending || typeof pending !== 'object') return undefined;

    let cancelled = false;
    const checkApproved = async () => {
      try {
        const result = await fetchProfile({
          ...(sessionUserId ? { userId: sessionUserId } : {}),
          ...(accountEmail ? { email: accountEmail } : {}),
          cacheBust: true,
        });
        if (cancelled || !result?.data) return;
        const existing = gatedSnapshotFromProfile(result.data);
        const incoming = flattenPendingProfilePatch(pending);
        const stillPending = classifyProfileGatedChanges({
          existing,
          incoming,
          requireOtpForFirstFill: firstFillNeedsOtp,
        });
        if (stillPending.needsOtp) return;
        setProfileChangeOtpOpen(false);
        setPendingProfileChange(null);
        setProfileChangeOtpMeta(null);
        setProfileChangeOtpError('');
        setSuccessMessage('Coach approved. Your profile updates are saved.');
        await loadProfile({ cacheBust: true, preserveDraft: false });
      } catch {
        // Keep waiting — coach may not have approved yet / network blip.
      }
    };

    const onFocus = () => { checkApproved(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = setInterval(checkApproved, 8000);
    checkApproved();
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      clearInterval(timer);
    };
  }, [
    profileChangeOtpOpen,
    pendingProfileChange,
    profileChangeOtpMeta,
    sessionUserId,
    accountEmail,
    firstFillNeedsOtp,
    loadProfile,
  ]);

  const handleHeightRequestOtp = useCallback(async (nextHeight) => {
    setHeightOtpError('');
    setSuccessMessage('');
    setHeightOtpBusy(true);
    try {
      const check = validateHeightCm(nextHeight);
      if (!check.valid) {
        setHeightOtpError(check.message);
        return;
      }
      const data = await requestHeightChangeOtp({
        userId: sessionUserId || undefined,
        email: accountEmail || undefined,
        height: check.value,
      });
      setPendingHeightCm(check.value);
      setHeightOtpPending(true);
      setHeightOtpDestination(data.destination || data.destinationMasked || '');
      setSuccessMessage(data.message || 'Verification code sent.');
    } catch (e) {
      setHeightOtpError(e.message || 'Could not send the height verification code.');
    } finally {
      setHeightOtpBusy(false);
    }
  }, [sessionUserId, accountEmail]);

  const handleHeightVerifyOtp = useCallback(async (otp) => {
    if (heightVerifyFlightRef.current) return;
    heightVerifyFlightRef.current = true;
    setHeightOtpError('');
    setSuccessMessage('');
    setHeightOtpBusy(true);
    try {
      const heightValue = pendingHeightCm != null
        ? pendingHeightCm
        : validateHeightCm(form.height).value;
      if (heightValue == null) {
        setHeightOtpError('Enter a valid height before verifying.');
        return;
      }
      const data = await verifyHeightChangeOtp({
        userId: sessionUserId || undefined,
        email: accountEmail || undefined,
        height: heightValue,
        otp,
      });
      const saved = data.height != null ? String(data.height) : String(heightValue);
      rememberProfileOtpConfirmation(sessionUserId, { height: saved });
      form.setHeight(saved);
      setLockedHeight(saved);
      setHeightOtpPending(false);
      setPendingHeightCm(null);
      setHeightOtpDestination('');
      setSuccessMessage(data.message || 'Height updated.');
      onProfileUpdate?.({
        height: parseFloat(saved),
      });
      await loadProfile({ cacheBust: true, preserveDraft: true });
    } catch (e) {
      setHeightOtpError(e.message || 'That verification code did not match.');
    } finally {
      heightVerifyFlightRef.current = false;
      setHeightOtpBusy(false);
    }
  }, [
    pendingHeightCm,
    form,
    sessionUserId,
    accountEmail,
    onProfileUpdate,
    loadProfile,
  ]);

  const handleCommunityIdCreate = useCallback(async (code) => {
    setCommunityIdError('');
    setSuccessMessage('');
    setCommunityIdBusy(true);
    try {
      const data = await requestCommunityId({
        userId: sessionUserId || undefined,
        email: accountEmail || undefined,
        communityId: code,
      });

      // Already confirmed on the server — lock field to pencil mode (no OTP).
      if (data.alreadyOwned) {
        const seat = data.teamSeat || 'sponsor';
        if (data.communityId) {
          rememberProfileOtpConfirmation(sessionUserId, {
            communityId: data.communityId,
            teamSeat: seat,
          });
        }
        setCommunityIdRequest(null);
        if (data.communityId) {
          form.setCommunityId(String(data.communityId));
          setSavedCommunityId(String(data.communityId).trim());
        }
        setTeamSeat(seat);
        if (data.communityIdPair) setCommunityIdPair(data.communityIdPair);
        setSuccessMessage(data.message || 'Community ID confirmed.');
        onProfileUpdate?.({
          communityId: data.communityId || null,
          teamSearchRefresh: true,
        });
        await loadProfile({ cacheBust: true, preserveDraft: true });
        setTeamSeat(seat);
        return;
      }

      setCommunityIdRequest(data.communityIdRequest || null);
      if (data.communityIdRequest?.approverEmail) {
        setSponsorEmail(String(data.communityIdRequest.approverEmail).trim());
      }
      if (data.communityIdRequest?.communityId) {
        form.setCommunityId(String(data.communityIdRequest.communityId));
      }
    } catch (e) {
      setCommunityIdError(e.message || 'Could not send the approval request.');
    } finally {
      setCommunityIdBusy(false);
    }
  }, [sessionUserId, accountEmail, form, loadProfile, onProfileUpdate]);

  const handleCommunityIdVerify = useCallback(async (otp) => {
    if (communityIdVerifyFlightRef.current) return;
    communityIdVerifyFlightRef.current = true;
    setCommunityIdError('');
    setSuccessMessage('');
    setCommunityIdBusy(true);
    try {
      const data = await verifyCommunityIdOtp({
        userId: sessionUserId || undefined,
        email: accountEmail || undefined,
        otp,
      });
      const confirmedSeat = data.teamSeat || null;
      if (data.communityId) {
        rememberProfileOtpConfirmation(sessionUserId, {
          communityId: data.communityId,
          teamSeat: confirmedSeat,
        });
      }
      setCommunityIdRequest(null);
      if (data.communityId) {
        form.setCommunityId(String(data.communityId));
        setSavedCommunityId(String(data.communityId).trim());
      }
      // Lock the field to pencil mode immediately — do not wait on profile reload.
      if (confirmedSeat) setTeamSeat(confirmedSeat);
      onProfileUpdate?.({
        communityId: data.communityId || null,
        teamSearchRefresh: true,
      });
      setSuccessMessage(data.message || 'Community ID confirmed.');
      await loadProfile({ cacheBust: true, preserveDraft: true });
      // Profile reload can briefly miss the new coach_teams seat; keep confirmed UI.
      if (confirmedSeat) {
        setTeamSeat(confirmedSeat);
      }
    } catch (e) {
      const message = e.message || 'That approval code did not match.';
      const pendingCode = String(form.communityId || '').trim();
      if (/no pending community id request/i.test(message) && pendingCode) {
        try {
          const fresh = await fetchProfile({
            userId: sessionUserId || undefined,
            email: accountEmail || undefined,
            cacheBust: true,
          });
          const saved = String(fresh?.data?.communityId || '').trim();
          if (saved && saved.toLowerCase() === pendingCode.toLowerCase()) {
            const seat = fresh.data.teamSeat || 'sponsor';
            rememberProfileOtpConfirmation(sessionUserId, {
              communityId: saved,
              teamSeat: seat,
            });
            setCommunityIdRequest(null);
            form.setCommunityId(saved);
            setSavedCommunityId(saved);
            setTeamSeat(seat);
            setSuccessMessage(fresh.data.message || 'Community ID confirmed.');
            setHasSaved(true);
            return;
          }
        } catch { /* show the original error */ }
      }
      setCommunityIdError(message);
    } finally {
      communityIdVerifyFlightRef.current = false;
      setCommunityIdBusy(false);
    }
  }, [sessionUserId, accountEmail, form, onProfileUpdate, loadProfile]);

  const handleEmailVerified = useCallback(async (result) => {
    const nextEmail = String(result?.email || '').trim();
    const adoptedUserId = result?.adopted && result?.userId ? result.userId : null;
    const nextPhone = String(result?.phone || '').trim();
    if (nextEmail) {
      rememberProfileOtpConfirmation(adoptedUserId || sessionUserId, { email: nextEmail });
      form.setEmail(nextEmail);
      Session.setUserEmail(nextEmail);
    }
    // Show the moved phone immediately so a stale profile fetch for the old
    // (phone-cleared) account cannot blank the field.
    if (nextPhone && form.setPhone) {
      form.setPhone(nextPhone);
    }
    if (adoptedUserId) {
      Session.setDbUserId(adoptedUserId);
    }
    onProfileUpdate?.({
      email: nextEmail || undefined,
      name: result?.userName || form.name,
      adopted: result?.adopted === true,
      userId: result?.userId,
      phone: result?.phone,
      teamSearchRefresh: true,
    });
    // Recovered account = switched identity — land on Home like a fresh login.
    if (result?.adopted) {
      onBack?.();
      return;
    }
    const hadVerifiedEmail = looksLikeEmail(accountEmail);
    setSuccessMessage(
      hadVerifiedEmail
        ? 'Email updated and verified.'
        : 'Email verified. You can appear as a sponsor to new members.',
    );
    const currentForm = formRef.current || form;
    const activeDraftIssues = (Array.isArray(currentForm?.recoveredHealthIssues) && currentForm.recoveredHealthIssues.length > 0)
      ? currentForm.recoveredHealthIssues
      : (readDraftHealthIssues(sessionUserId) || []);
    const hasUnsavedChanges = Boolean(
      currentForm?.isDirty
      || (Array.isArray(activeDraftIssues) && activeDraftIssues.length > 0)
    );
    if (!hasUnsavedChanges) {
      setHasSaved(true);
    }
    await loadProfile({
      cacheBust: true,
      email: nextEmail || undefined,
      preserveDraft: true,
    });
  }, [form, onProfileUpdate, loadProfile, accountEmail, sessionUserId, onBack]);

  const handlePhotoUploaded = useCallback(async (uploadedImage) => {
    // Optimistic preview — keep previous photo if refresh fails.
    const previousPreview = profileImagePreview;
    if (uploadedImage) {
      setProfileImagePreview(uploadedImage);
    }
    setIsUploadingPhoto(true);
    setError('');
    setSuccessMessage('');
    try {
      bumpAvatarDisplayVersion();
      const emailKey = accountEmail || user?.email || user?.Email;
      let serverImage = uploadedImage || null;
      try {
        const data = await getProfile({
          email: emailKey || undefined,
          userId: user?.id || undefined,
          cacheBust: true,
        });

        if (data?.success && data?.data?.profileImage) {
          serverImage = data.data.profileImage;
          // Only adopt a server data URI. HTTPS URLs are ignored by
          // resolveClientAvatarSrc — keep the cropped data URI for display.
          if (typeof serverImage === 'string' && serverImage.startsWith('data:image/')) {
            setProfileImagePreview(serverImage);
          }
        }

      } catch {
        // Non-fatal — optimistic preview already applied.
      }
      const displayImage = (
        typeof uploadedImage === 'string' && uploadedImage.startsWith('data:image/')
      )
        ? uploadedImage
        : serverImage;
      onProfileUpdate?.({
        profileImage: displayImage,
        name: form.name,
        teamSearchRefresh: true,
      });
      if (emailKey) Session.markProfilePictureUploaded(emailKey);
      setSuccessMessage('Profile photo updated!');
      setHasSaved(true);
    } catch (e) {
      setProfileImagePreview(previousPreview);
      setError(e?.message || 'Failed to update profile photo.');
    } finally {
      setIsUploadingPhoto(false);
    }
  }, [profileImagePreview, accountEmail, user, form.name, onProfileUpdate]);

  const photosDirty = transformationPhotos.hasPendingUploads();
  const saveDisabled = isSaving || (!form.isDirty && !photosDirty);

  const derivedWeightGoalMode = useMemo(
    () => deriveWeightGoalMode({ heightCm: form.height, currentWeightKg: latestWeight }),
    [form.height, latestWeight],
  );

  useEffect(() => {
    if (derivedWeightGoalMode) form.setWeightGoalMode(derivedWeightGoalMode);
  }, [derivedWeightGoalMode, form.setWeightGoalMode]);

  useEffect(() => {
    if (form.isDirty || transformationPhotos.hasPendingUploads()) setHasSaved(false);
  }, [form.isDirty, transformationPhotos]);

  useEffect(() => subscribeAvatarDisplayVersion(setAvatarVersion), []);
  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarVersion, resolvedUserId, profileImagePreview]);

  const displayWeightGoalMode = derivedWeightGoalMode || form.weightGoalMode || 'loss';
  const displayName = (() => {
    const phoneNumber = form.phone || user?.phoneNumber || user?.phone;
    const email = accountEmail || user?.email;
    const candidates = [form.name, user?.userName, user?.displayName, user?.name];
    const valid = candidates.find((n) => hasValidProfileName(n, { email, phoneNumber }));
    return valid || 'User';
  })();
  const role = formatAppRoleLabel(userRole || user?.role || user?.Role);
  // Same-origin /api/user/avatar — raw Google/R2 URLs fail on iOS Safari (no-referrer).
  const displayAvatarSrc = resolveClientAvatarSrc({
    apiBaseUrl: getApiBaseUrl(),
    userId: resolvedUserId,
    version: avatarVersion,
    optimisticSrc: profileImagePreview,
    failed: avatarFailed,
  });
  const hasDisplayAvatar = Boolean(displayAvatarSrc);

  return (
    <div className="min-h-full bg-gray-50 pb-8">
      {/* Page Header */}
      <div className={`px-4 pt-4 pb-6 ${
        isPremiumMember
          ? 'bg-[#E3F2FD]'
          : 'bg-gradient-to-r from-green-600 to-green-700'
      }`}>
        <div className="mb-4 flex items-center gap-3">
          <TouchFeedbackButton
            onClick={onBack}
            className={`p-2 rounded-full transition-colors ${
              isPremiumMember ? 'text-sky-950 hover:bg-sky-200/80' : 'text-white hover:bg-green-700'
            }`}
            ariaLabel="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </TouchFeedbackButton>
          <h1 className={`min-w-0 flex-1 truncate text-lg font-bold ${isPremiumMember ? 'text-sky-950' : 'text-white'}`}>My Profile</h1>
          <GoPremiumButton
            userId={premiumUserId}
            isPremium={isPremiumMember}
            onPremiumCheck={refreshPremium}
            allowedPages={allowedPages}
          />
        </div>

        {/* Avatar — tap photo to view; Edit badge to change */}
        <div className="flex items-center gap-4">
          <span className="relative inline-flex shrink-0">
            <PremiumAvatarRing enabled={isPremiumMember}>
            <div className={`relative aspect-square h-20 w-20 flex-shrink-0 overflow-hidden rounded-full shadow-lg ${isPremiumMember ? '' : 'border-[3px] border-white'}`}>
              <TouchFeedbackButton
                type="button"
                onClick={() => {
                  if (isUploadingPhoto || isSaving) return;
                  if (hasDisplayAvatar) setShowPhotoViewer(true);
                  else setShowChangePhotoModal(true);
                }}
                disabled={isUploadingPhoto || isSaving}
                className="w-full h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-70"
                ariaLabel={hasDisplayAvatar ? 'View profile photo' : 'Add profile photo'}
                title={hasDisplayAvatar ? 'View profile photo' : 'Add profile photo'}
              >
                {hasDisplayAvatar ? (
                  <img
                    key={displayAvatarSrc}
                    src={displayAvatarSrc}
                    alt={displayName}
                    className="w-full h-full object-cover pointer-events-none"
                    loading="eager"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <div className={`w-full h-full flex items-center justify-center text-white font-bold text-3xl ${colorOf(form.name, accountEmail)}`}>
                    {initialOf(form.name || user?.displayName || user?.name, accountEmail)}
                  </div>
                )}
              </TouchFeedbackButton>
              <TouchFeedbackButton
                type="button"
                onClick={() => {
                  if (!isUploadingPhoto && !isSaving) setShowChangePhotoModal(true);
                }}
                disabled={isUploadingPhoto || isSaving}
                className="absolute inset-x-0 bottom-0 rounded-b-full bg-black/45 text-white text-[10px] font-semibold py-0.5 flex items-center justify-center gap-1"
                ariaLabel="Change profile photo"
                title="Change profile photo"
              >
                <Camera className="w-3 h-3" />
                {isUploadingPhoto ? '…' : 'Edit'}
              </TouchFeedbackButton>
            </div>
            </PremiumAvatarRing>
            {isPremiumMember ? <PremiumCrownMark size="lg" /> : null}
          </span>
          <div className="flex-1 min-w-0">
            <p className={`text-xl font-bold truncate ${isPremiumMember ? 'text-sky-950' : 'text-white'}`}>{displayName}</p>
            <p className={`text-sm truncate ${isPremiumMember ? 'text-sky-700' : 'text-green-100'}`}>{accountEmail || user?.email}</p>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {planStatus?.daysLabel ? (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold border ${planStatus.urgent
                      ? 'bg-red-50 border-red-300 text-red-700'
                      : isPremiumMember
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  }`}
                  title={planStatus.endsOn || undefined}
                  data-testid="profile-plan-days"
                >
                  {planStatus.daysLabel}
                </span>
              ) : null}
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-green-100 text-green-900">
                {role}
              </span>
              {displayWeightGoalMode && (
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border
                  ${displayWeightGoalMode === 'loss' ? 'bg-red-100 border-red-300 text-red-700' : displayWeightGoalMode === 'gain' ? 'bg-blue-100 border-blue-300 text-blue-700' : 'bg-green-100 border-green-300 text-green-700'}`}>
                  {displayWeightGoalMode === 'maintain' ? (
                    <BathroomScaleIcon className="w-3.5 h-3.5" alt="" />
                  ) : (
                    <EmojiOrNative
                      emoji={displayWeightGoalMode === 'loss' ? '🔥' : '💪'}
                      className="w-3.5 h-3.5"
                      nativeClassName="text-xs leading-none"
                    />
                  )}
                  <span>
                    {displayWeightGoalMode === 'loss' ? 'Loss Mode' : displayWeightGoalMode === 'gain' ? 'Gain Mode' : 'Maintain'}
                  </span>
                </span>
              )}
              {coachName && (
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold border ${
                  isPremiumMember
                    ? 'bg-white text-sky-950 border-sky-300'
                    : 'bg-white/20 text-white border-white/40'
                }`}>
                  Sponsor: {coachName}
                </span>
              )}
              {idealCoachName && (
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold border ${
                  isPremiumMember
                    ? 'bg-white text-sky-950 border-sky-300'
                    : 'bg-white/20 text-white border-white/40'
                }`}>
                  Coach: {idealCoachName}
                </span>
              )}
            </div>
            {/* <p className="text-xs text-green-200 mt-1">Tap photo to change</p> */}
          </div>
        </div>
      </div>

      {/* Page Content */}
      <div className="px-4 -mt-2 space-y-4">
        {/* Profile Form Card */}
        <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="text-sm font-semibold text-gray-700">Personal Details</h2>
          </div>
          <div className="p-4">
            {isLoading ? (
              <div className="flex items-center justify-center py-10">
                <div className="animate-spin rounded-full h-8 w-8 border-4 border-green-500 border-t-transparent" />
              </div>
            ) : (
              <div className="space-y-5">
                {leadPreFilled && (
                  <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 text-blue-800 px-3 py-2 rounded-lg text-xs">
                    <Sparkles className="w-4 h-4 flex-shrink-0 mt-0.5 text-blue-500" />
                    <span>Some details were pre-filled from your wellness counselling session. Please review and save.</span>
                  </div>
                )}
                <UserProfileFields
                  email={form.email}
                  hideEmailField
                  hideCommunityIdField
                  hideWorkingPhysicalCentreField
                  userId={resolvedUserId}
                  name={form.name} setName={form.setName}
                  height={form.height} setHeight={form.setHeight}
                  phone={form.phone} setPhone={form.setPhone}
                  gender={form.gender} setGender={form.setGender}
                  bmr={form.bmr}
                  setBmr={form.setBmr}
                  physicalActivityLevel={form.physicalActivityLevel}
                  setPhysicalActivityLevel={form.setPhysicalActivityLevel}
                  heightOtpEnabled={!unifiedSaveOtp && isFlagEnabled(HEIGHT_CHANGE_OTP_FLAG)}
                  lockedHeight={lockedHeight}
                  onHeightRequestOtp={handleHeightRequestOtp}
                  onHeightVerifyOtp={handleHeightVerifyOtp}
                  onHeightRefresh={() => loadProfile({ cacheBust: true, preserveDraft: true })}
                  heightOtpBusy={heightOtpBusy}
                  heightOtpError={heightOtpError}
                  heightOtpPending={heightOtpPending}
                  heightOtpDestination={heightOtpDestination}
                />
                <DietDropdown value={form.dietType} onChange={form.setDietType} />
                <UserProfileBodyMetrics
                  bodyMetrics={form.bodyMetrics}
                  gender={form.gender}
                  onChange={form.setBodyMetricField}
                  heightCm={form.height}
                  weightKg={latestWeight}
                />
                <HealthIssuesFilterSelect
                  value={form.recoveredHealthIssues || []}
                  onChange={form.setRecoveredHealthIssues}
                />
                <div ref={emailKycRef}>
                  <ProfileEmailKycSection
                    userId={user?.id || user?.UserId || user?.userId || Session.getDbUserId() || null}
                    userName={form.name}
                    verifiedEmail={accountEmail}
                    disabled={isSaving || isUploadingPhoto}
                    mode={emailKycMode}
                    onModeChange={setEmailKycMode}
                    onVerified={handleEmailVerified}
                  />
                </div>
                <CommunityIdField
                  communityId={form.communityId}
                  setCommunityId={form.setCommunityId}
                  teamSeat={teamSeat}
                  otpEnabled={!unifiedSaveOtp && isFlagEnabled(COMMUNITY_ID_OTP_FLAG)}
                  pendingRequest={unifiedSaveOtp ? null : communityIdRequest}
                  communityIdPair={communityIdPair}
                  onCreate={handleCommunityIdCreate}
                  onVerify={handleCommunityIdVerify}
                  onRefresh={() => loadProfile({ cacheBust: true, preserveDraft: true })}
                  busy={communityIdBusy}
                  error={communityIdError}
                  sponsorName={coachName}
                  sponsorEmail={sponsorEmail}
                />
                <CommunityPositionField
                  userId={resolvedUserId}
                  email={accountEmail}
                  confirmedCode={form.eventLevel}
                  pendingRequest={unifiedSaveOtp ? null : communityPositionRequest}
                  hasVerifiedCommunityId={Boolean(teamSeat || savedCommunityId)}
                  otpEnabled={!unifiedSaveOtp && isFlagEnabled(COMMUNITY_POSITION_OTP_FLAG)}
                  disabled={isSaving || isUploadingPhoto}
                  onChange={(code) => {
                    rememberConfirmedCommunityPosition(resolvedUserId, code);
                    form.setEventLevel(code);
                    setCommunityPositionRequest(null);
                  }}
                  onSettled={() => loadProfile({ cacheBust: true, preserveDraft: true })}
                />
                <WorkingPhysicalCentreField
                  userId={resolvedUserId}
                  value={form.workingPhysicalCentreId}
                  onChange={form.setWorkingPhysicalCentreId}
                />
                <EventProfilePrefsFields
                  eventTranslation={form.eventTranslation}
                  setEventTranslation={form.setEventTranslation}
                  eventYourCity={form.eventYourCity}
                  setEventYourCity={form.setEventYourCity}
                  onCityValidityChange={form.setEventYourCityValid}
                />
                <ProfileIntroFields
                  values={{
                    professionalTitle: form.professionalTitle,
                    instagram: form.instagram,
                    youtube: form.youtube,
                    linkedin: form.linkedin,
                    herbalifeJoinedOn: form.herbalifeJoinedOn,
                    aboutMe: form.aboutMe,
                    qualification: form.qualification,
                    languages: form.languages,
                  }}
                  onChange={(key, value) => {
                    form.setIntroField(key, value);
                    setIntroHighlightKeys((prev) => prev.filter((k) => k !== key));
                  }}
                  highlightKeys={introHighlightKeys}
                />
                <IdealWeightCards
                  height={form.height}
                  latestWeight={latestWeight}
                  initialWeight={form.initialWeight}
                  initialWeightDate={initialWeightDate}
                  marathonWeightComparison={marathonWeightComparison}
                  editableInitialWeight={unifiedSaveOtp}
                  onInitialWeightChange={form.setInitialWeight}
                  disabled={isSaving || isUploadingPhoto}
                />
              </div>
            )}
          </div>
        </div>

        {/* Left / Centre / Right — same transformation_photos as onboarding (hidden in UI; do not delete) */}
        {false && !isLoading && (
          <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100">
              <h2 className="text-sm font-semibold text-gray-700">Transformation Photos</h2>
              <p className="text-xs text-gray-400 mt-0.5">
                Left, Centre, and Right — optional. Same photos as login/onboarding.
              </p>
            </div>
            <div className="p-4">
              <TransformationPhotosSection
                selectedType={transformationPhotos.selectedType}
                onSelectType={transformationPhotos.setSelectedType}
                previews={transformationPhotos.previews}
                disabled={isSaving || isUploadingPhoto}
                onSelectFile={async (slot, file) => {
                  try {
                    setError('');
                    await transformationPhotos.setSlotFromFile(slot, file);
                  } catch (e) {
                    setError(e.message || 'Failed to prepare photo.');
                  }
                }}
              />
            </div>
          </div>
        )}


        {/* Alerts */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
            {error}
          </div>
        )}
        {successMessage && (
          <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-green-500 flex-shrink-0" />
            {successMessage}
          </div>
        )}

        {profileChangeOtpOpen && (
          <div className="space-y-2">
            <CoachEmailApprovalBanner
              title="Waiting for coach approval"
              coachName={profileChangeOtpMeta?.destination || 'your coach'}
              coachEmail={profileChangeOtpMeta?.destinationEmail || ''}
              changedFields={profileChangeOtpMeta?.changedFields || null}
              busy={profileChangeOtpBusy}
              onResend={handleProfileChangeResend}
              onDismiss={() => {
                setProfileChangeOtpOpen(false);
                setPendingProfileChange(null);
                setProfileChangeOtpMeta(null);
                setProfileChangeOtpError('');
                loadProfile({ cacheBust: true }).catch(() => {});
              }}
            />
            {profileChangeOtpError ? (
              <p className="text-sm text-red-600 px-1">{profileChangeOtpError}</p>
            ) : null}
          </div>
        )}

        {/* Save Button */}
        {!isLoading && (
          <TouchFeedbackButton
            onClick={handleSave}
            disabled={saveDisabled || profileChangeOtpOpen}
            ariaLabel="Save profile"
            className="w-full py-3.5 bg-green-500 text-white rounded-xl font-semibold text-base disabled:opacity-50 shadow-md flex items-center justify-center gap-2"
          >
            {isSaving ? (
              <>
                <div className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent" />
                Saving...
              </>
            ) : hasSaved ? (
              <>
                <CheckCircle className="w-5 h-5" />
                Saved
              </>
            ) : (
              'Save Profile'
            )}
          </TouchFeedbackButton>
        )}



        {/* Settings Card */}
        <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="text-sm font-semibold text-gray-700">Settings</h2>
          </div>
          <div className="divide-y divide-gray-100">
            {/* Auto Camera Toggle */}
            <div className="px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-full ${autoCameraEnabled ? 'bg-green-100' : 'bg-gray-100'}`}>
                  <Camera className={`w-4 h-4 ${autoCameraEnabled ? 'text-green-600' : 'text-gray-400'}`} />
                </div>
                <div>
                  <p className="text-sm font-medium text-gray-900">Auto Camera</p>
                  <p className="text-xs text-gray-500">
                    {autoCameraEnabled ? 'Open Camera Automatically' : 'Open Camera Manually'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !autoCameraEnabled;
                  setAutoCameraEnabled(next);
                  setAutoCameraOnResumeEnabled(next);
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${autoCameraEnabled ? 'bg-green-500' : 'bg-gray-300'}`}
                aria-label="Toggle auto camera"
              >
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform ${autoCameraEnabled ? 'translate-x-6' : 'translate-x-0.5'}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Account Actions Card */}
        <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="text-sm font-semibold text-gray-700">Account</h2>
          </div>
          <div className="divide-y divide-gray-100">
            <AdminGbpListingButton userId={premiumUserId} userRole={userRole} />
            <TouchFeedbackButton
              onClick={() => {
                setEmailKycMode('recover');
                requestAnimationFrame(() => {
                  emailKycRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                });
              }}
              className="w-full px-4 py-3.5 flex items-center gap-3 hover:bg-blue-50 transition-colors"
              ariaLabel="Recover account"
            >
              <div className="p-2 rounded-full bg-blue-50">
                <KeyRound className="w-4 h-4 text-blue-600" />
              </div>
              <div className="flex-1 text-left">
                <p className="text-sm font-medium text-blue-700">Recover Account</p>
                <p className="text-xs text-gray-400">Restore an existing email account to this phone</p>
              </div>
            </TouchFeedbackButton>
            <TouchFeedbackButton
              onClick={onSignOut}
              className="w-full px-4 py-3.5 flex items-center gap-3 hover:bg-red-50 transition-colors"
              ariaLabel="Sign out"
            >
              <div className="p-2 rounded-full bg-red-50">
                <LogOut className="w-4 h-4 text-red-500" />
              </div>
              <div className="flex-1 text-left">
                <p className="text-sm font-medium text-red-600">Sign Out</p>
                <p className="text-xs text-gray-400">Log out of your account</p>
              </div>
            </TouchFeedbackButton>
            {/* Delete Account — userId + typed DELETE (no email OTP) */}
            <TouchFeedbackButton
              onClick={() => setShowDeleteModal(true)}
              className="w-full px-4 py-3.5 flex items-center gap-3 hover:bg-red-50 transition-colors"
              ariaLabel="Delete account"
            >
              <div className="p-2 rounded-full bg-red-50">
                <Trash2 className="w-4 h-4 text-red-500" />
              </div>
              <div className="flex-1 text-left">
                <p className="text-sm font-medium text-red-600">Delete Account</p>
                <p className="text-xs text-gray-400">Permanently remove your data</p>
              </div>
            </TouchFeedbackButton>
          </div>
        </div>
      </div>

      <ProfilePhotoViewer
        isOpen={showPhotoViewer}
        src={displayAvatarSrc}
        alt={displayName}
        onClose={() => setShowPhotoViewer(false)}
        onRecrop={() => {
          setShowPhotoViewer(false);
          setStartPhotoRecrop(true);
          setShowChangePhotoModal(true);
        }}
        onChange={() => {
          setShowPhotoViewer(false);
          setShowChangePhotoModal(true);
        }}
      />

      <ChangeProfilePhotoModal
        isOpen={showChangePhotoModal}
        onClose={() => {
          setShowChangePhotoModal(false);
          setStartPhotoRecrop(false);
        }}
        user={user}
        accountEmail={accountEmail}
        currentPreviewUrl={displayAvatarSrc || profileImagePreview}
        startWithRecrop={startPhotoRecrop}
        onStartWithRecropConsumed={() => setStartPhotoRecrop(false)}
        onUploaded={handlePhotoUploaded}
        hasExistingPhoto={Boolean(displayAvatarSrc || profileImagePreview)}
      />

      {/* Delete Account Modal — userId + typed DELETE (Apple Guideline 5.1.1(v)) */}
      <DeleteAccountModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        userId={user?.id || user?.UserId || user?.userId || Session.getDbUserId() || null}
        accountLabel={accountEmail || form.name || form.phone || ''}
        onSignOut={onSignOut}
        onAccountDeleted={() => {
          setShowDeleteModal(false);
          onSignOut();
        }}
      />
    </div>
  );
};

export default UserProfilePage;
