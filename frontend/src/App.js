// src/App.js
// ============================================================================
// WellnessValleyApp ? App.js architecture policy (post-hygiene-phase, May 2026)
// ----------------------------------------------------------------------------
// App.js is INTENTIONALLY the orchestrator. It is NOT being shrunk to a thin
// shell. The following responsibilities live here on purpose and should NOT
// be extracted without a strong reason:
//
//   1. Identity & session ownership
//      - The single `user` / `isUserActive` / `userContext` source of truth.
//      - Sign-in / sign-out flows (Firebase + OTP).
//      - The iOS Keychain re-auth gate (`forceLoggedOut`) ? MUST stay read
//        synchronously at component init, before Firebase fires.
//
//   2. Native lifecycle ownership
//      - All Capacitor native concerns are now delegated to
//        `shared/services/nativeLifecycle` (May 2026 phase). App.js still
//        owns the orchestration *call sites* (effects decide WHEN to register,
//        WHEN to fire permissions, WHEN to hide splash); the service owns the
//        plugin plumbing.
//      - Multiple `appStateChange` listeners coexist (gallery effect +
//        foreground profile-check effect) ? each consumer receives its own
//        PluginListenerHandle and removes only its own handle on cleanup.
//        Nothing in this codebase calls `App.removeAllListeners()`.
//      - SplashScreen dismissal timing (500 ms after first React render).
//      - StatusBar overlay configuration.
//      - Permissions request orchestration (camera/photos ? push ? geolocation).
//
//   3. Routing orchestration
//      - The 24 `show*` view-flag booleans + their localStorage mirroring
//        (`currentPage`). This is a deliberate homemade router. It can be
//        replaced by a real router LATER as a single focused effort ?
//        do not collapse it into a reducer in the meantime (modal-over-route
//        invariants would break).
//
//   4. Cross-feature glue that legitimately spans VSA boundaries
//      - The image-capture pipeline (it dispatches to nutrition / weight /
//        education / activity ? no single feature owns it).
//      - Watch-burned-calories ? Nutrition write (cross-feature by design).
//
// State-machine candidates (deferred to later phases):
//   - Auth flow (idle ? restoring ? authenticating ? checking_status ?
//     checking_setup ? checking_picture ? ready | inactive | not_found).
//   - Image-capture pipeline (idle ? captured ? detecting ? analyzing ?
//     correcting ? checking_duplicate ? confirming ? saving | manual_fallback).
//
// Hygiene-phase guarantees (this commit):
//   - Session keys go through `shared/services/sessionStorage.js`.
//   - Lifecycle listeners track their own handles (no `App.removeAllListeners`).
//   - High-noise debug logs go through `shared/utils/logger.debugLog`.
//   - Long-lived effect fetches use `shared/utils/fetchWithAbort` discipline.
// ============================================================================
import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  lazy,
  Suspense,
  startTransition,
} from "react";
import ReactDOM, { flushSync } from "react-dom";
import { WaitingForCoachModal } from "./shell/components/WaitingForCoachModal";
import { WeightShareCard } from "./shell/components/WeightShareCard";
import { WeightResultCard } from "./shell/components/WeightResultCard";
import { Capacitor } from "@capacitor/core";
import wellnessValleyIcon from "./assets/wellness-valley-icon.png";

import { Bug, Share2, Pencil, Check, X as XIcon, Sparkles } from "lucide-react";
import ImageUpload from "./shared/components/ImageUpload";
import {
  NutritionCard,
  FoodImageShareCard,
  HomeNutritionCarousel,
} from "./features/nutrition";
import {
  DetoxDayReminder,
  ensureMarathonWeightComparisonForShare,
  isValidMarathonWeightKg,
  peekMarathonWeightComparisonForShare,
  withMarathonWhatsAppNotice,
} from "./features/marathon";
import { EducationLogCard } from "./features/education";
import { EventsPage } from "./features/events";
import EventCancelledHomeNotice from "./features/events/components/EventCancelledHomeNotice.jsx";
import { WatchActivityCard } from "./features/activity";
import LoadingSpinner from "./shared/components/LoadingSpinner";
import { Login, ConsentForm } from "./features/user";
import { InactiveUserModal } from "./features/user";
import { UserNotFoundModal } from "./features/user";
import {
  recordConsentAcceptance,
  fetchConsentStatus,
  discardUnconsentedUser,
} from "./features/user/services/consent.api";
import {
  persistLocalConsentAcceptance,
  clearLocalConsentAcceptance,
  CURRENT_CONSENT_VERSION,
  consentPayload,
  shouldOpenConsentGate,
} from "./features/user/domain/consent";
import { fetchInactiveCoachInfo } from "./features/user/services/inactiveCoachService";
import Header from "./shared/components/Header";
import {
  getUserContext,
  clearContextCache,
  getUserId,
  clearUserIdCache,
  verifyAndAttachDbUserId,
  verifyAccountSession,
  attachNumericDbUserId,
  snapshotUserWithDbId,
  readNumericDbUserId,
} from "./shared/services/userIdentity";
import {
  initializeBackButton,
  cleanupBackButton,
} from "./shared/utils/backButtonHandler";
import { getVersionString } from "./config/version";
import { useAppVersionPolicy } from "./shared/hooks/useAppVersionPolicy";
import { useMandatoryAppUpdate } from "./shared/hooks/useMandatoryAppUpdate";
import AppVersionHardBlock from "./shared/components/AppVersionGate";
import { getApiBaseUrl } from "./config/api.config";
import {
  buildUserAvatarUrl,
  getAvatarDisplayVersion,
} from "./features/user/services/avatarDisplayVersion";
import { apiFetch } from "./shared/services/apiFetch";
import NetworkStatusNotice from "./shared/components/NetworkStatusNotice";
import { handlePossibleAppUpdateRequired } from "./shared/services/appVersionEnforce.client";
import {
  saveNutritionAnalysis,
  deleteNutritionAnalysis,
} from "./features/nutrition";
import { seedDailyWellnessScoreCache } from "./features/wellness-score-sheet/services/dailyWellnessScoreCache";
import {
  ensureDailyWellnessScoreForShare,
  refreshDailyWellnessScoreAfterSave,
} from "./features/wellness-score-sheet/services/refreshDailyWellnessScoreNow";
import { analyzeImage as orchestrateAnalyzeImage } from "./shared/services/orchestratorService";
import {
  reserveAiCredit,
  confirmAiCredit,
  releaseReservedAiCredit,
  reserveFailureMessage,
} from "./features/ai-credits";
import * as captureQueue from "./shared/services/captureQueue";
import { useOfflineCaptureQueue } from "./hooks/useOfflineCaptureQueue";
import { useWeightCapture } from "./hooks/useWeightCapture";
import { weightDetectionService } from "./features/weight";
import CelebrationConfetti from "./shared/components/CelebrationConfetti";
import {
  duplicateDetectionService,
  allowHerbalifeShakePost,
} from "./features/nutrition";
import { applyUserCorrections } from "./features/nutrition";
import { aggregateFoodTotals } from "./features/nutrition";
import {
  captureAndShare,
  precaptureShareImage,
  shareCachedDataUrl,
  shareImageWithLink,
  shareViaCapacitorAPI,
  shareTextViaWhatsApp,
  resolveShareDisplayName,
  ensureShareDisplayName,
  buildQuickShareText,
  composeQuickShareCaption,
  cacheProfileUserName,
  getCachedProfileUserName,
} from "./shared/utils/shareUtils";
import { hasValidProfileName } from "./features/user/domain/profileCompleteness";
import { shouldForceBcmProfileReview } from "./features/user/domain/bcmProfileReview";
import {
  resolveLocationFields,
  stripLocationDiagnostics,
} from "./shared/utils/resolveLocationFields";
import {
  startUserLocationCache,
  stopUserLocationCache,
  refreshUserLocationCache,
  getCachedLocationFields,
} from "./shared/services/userLocationCache";
import { validateImageFreshness } from "./shared/utils/imageValidator";
import { toStorageThumbnail } from "./shared/utils/storageThumbnail";
import { ManualWeightEntryModal, saveWeight } from "./features/weight";
import {
  SmartFoodSearchModal,
  buildAnalysisFromManualFood as buildManualFoodAnalysis,
} from "./features/nutrition";
import { seedMealAfterPromotion } from "./features/nutrition/services/seedMealAfterPromotion";
import { ManualEducationEntryModal, saveLog } from "./features/education";
// VSA-compliant barrel imports (helpers exported via features/captures/index.js)
import {
  UnknownCaptureModal,
  UnknownShareViewer,
  fetchUnknownShare,
  promoteUnknownToFood,
  deleteCapture,
  undoDeleteCapture,
  buildAnalysisFromGeminiAnalysis,
  hasRecognizedFood,
} from "./features/captures";
import UnknownCaptureUndoBanner, {
  UNDO_SECONDS,
} from "./shell/components/UnknownCaptureUndoBanner";
import { tabForImageType } from "./shared/lib/tab-by-image-type";
import { isLowConfidenceFood } from "./shared/lib/is-low-confidence-food";
import { isFlagEnabled } from "./config/featureFlags";
import { fetchCityVillage } from "./shared/lib/reverseGeocode";
import { ManualWatchEntryModal } from "./features/activity";
import { DuplicateFoodModal } from "./features/nutrition";
import { UserProfileModal } from "./features/user";
import { UserProfilePage, ProfilePageErrorBoundary } from "./features/user";
import { CompleteProfilePage } from "./features/user";
import { FieldCollectionHost } from "./features/field-collection";
import { OnboardingIdentityPage } from "./features/user";
import { OnboardingTransformationPhotosPage } from "./features/user";
import { MandatoryProfilePictureModal } from "./features/user";
import { ClubSelectionModal } from "./features/nutrition-centers";
import CustomAlertModal from "./shared/components/CustomAlertModal";
import { NO_COACH_EVENT } from "./shared/services/noCoachNotice";
import { WeightProgressTipsModal } from "./features/weight-progress-tips/components/WeightProgressTipsModal";
import PhysicalActivitySetup from "./features/user/components/PhysicalActivitySetup";
import { fetchProfile } from "./features/user/services/profileService";
import { resolvePhysicalActivityGate } from "./features/user/domain/physicalActivityGate";
import { resolveTransformationPhotosGate } from "./features/user/domain/transformationPhotosGate";
import {
  getProfile,
  clearProfileCache,
} from "./features/user/services/user.api";
import {
  NutritionRefreshProvider,
  useNutritionRefresh,
} from "./shared/context/NutritionRefreshContext";
import LEADERBOARD_CONFIG from "./config/leaderboardConfig";
import GalleryMonitor from "./shared/services/galleryMonitor";
import KeepAwakePlugin from "./shared/plugins/keepAwakePlugin";
import * as Session from "./shared/services/sessionStorage";
import * as nativeLifecycle from "./shared/services/nativeLifecycle";
import * as PermissionManager from "./shared/services/permissionManager";
import { clearHomeDashboardSnapshot } from "./shared/services/homeDashboardActivity";
import {
  setCaptureFlowBusy,
  isCaptureFlowBusy,
} from "./shared/services/captureFlowBusy";
import PermissionDeniedModal from "./shared/components/PermissionDeniedModal";
import CameraPermissionNeededModal from "./shared/components/CameraPermissionNeededModal";
import PermissionBlockedPage from "./shared/components/PermissionBlockedPage";
import GpsRequiredModal from "./shared/components/GpsRequiredModal";
import * as authFsm from "./shared/services/auth/fsm";
import {
  fetchProfileCompletion,
  fetchProfilePicture,
} from "./shared/services/auth/userProfile";
import {
  fetchUserStatus,
  fetchSetupStatus,
} from "./shared/services/auth/userSetup";
import {
  silentlyCompleteDemoSetup,
  DEMO_EMAIL,
} from "./shared/services/auth/demoSetup";
import { isDemoPhone } from "./features/user/domain/demoAccount";
import { debugLog } from "./shared/utils/logger";
import { setVisibilityAwareInterval } from "./shared/utils/visibilityAwareInterval";
import { getDeviceTimezoneIana } from "./shared/utils/deviceTimezone";
import { isAutoCameraOnResumeEnabled } from "./shared/utils/autoCameraPreference";
import { EmojiOrNative } from "./shared/components/icons/EmojiImage";
import { createAbortGroup, isAbortError } from "./shared/utils/fetchWithAbort";
import {
  signInWithGoogle,
  signInWithGooglePopup,
  signOutUser,
  handleRedirectResult,
  onAuthStateChange,
  isGoogleUser,
  isMobileDevice,
  cleanup,
} from "./shared/services/firebase";
import TouchFeedbackButton from "./shared/components/TouchFeedbackButton";
import LocationGuard from "./shared/components/LocationGuard";
import { ADMIN_CONFIG_TABS } from "./shell/domain/adminConfigSetupTabs";
import KeepAlivePanel from "./shell/components/KeepAlivePanel";
import {
  isAdminLikeRole,
  normalizeAppRole,
  ROLE_USER,
} from "./shared/constants/roles";
import { canAccessReportsModule } from "./features/reports/domain/reportsAccess.rules.js";
import { OPEN_COMMUNITY_POSITION_EVENT } from "./features/user/domain/communityPositionFocus";
import { OPEN_PROFILE_INTRO_EVENT } from "./features/user/domain/profileIntroFocus";
import {
  fetchNavAccessForMe,
  resolveNavTargetOrFallback,
  NAV_PAGE_KEYS,
} from "./features/nav-page-access";
import { DIARY_ANALYZING_POLL_MS } from "./shared/constants/limits";

// ? PERFORMANCE: Lazy-load leaderboards ? they fire API calls on mount and are below the fold
const WeightLossLeaderboard = lazy(
  () => import("./features/weight/components/WeightLossLeaderboard"),
);
const WellnessScoreLeaderboard = lazy(
  () => import("./features/leaderboard/components/WellnessScoreLeaderboard"),
);
// ? ANDROID OPTIMIZATION: Lazy load heavy components
const Dashboard = lazy(() => import("./shell/components/Dashboard"));
const NutritionCentersMap = lazy(
  () => import("./features/nutrition-centers/components/NutritionCentersMap"),
);
const NutritionCenterRegistration = lazy(
  () =>
    import("./features/nutrition-centers/components/NutritionCenterRegistration"),
);
const SetupWizard = lazy(() => import("./pages/SetupWizard"));
const ValidateOTP = lazy(() => import("./pages/ValidateOTP"));

const WellnessCounselling = lazy(
  () => import("./pages/WellnessCounsellingCards"),
);
const WellnessUniversityEnrollment = lazy(
  () => import("./pages/WellnessUniversityEnrollment"),
);
// ?? PERFORMANCE: Lazy-load Activity Report pages � coach/admin analytics views
const ActivityReport = lazy(
  () => import("./features/activity/components/ActivityReport"),
);
const ActivityTimeReport = lazy(
  () => import("./features/activity/components/ActivityTimeReport"),
);
// Testimonials � before/after transformation results with coach OTP verification
const TestimonialsPage = lazy(() =>
  import("./features/testimonials").then((m) => ({
    default: m.TestimonialsPage,
  })),
);
const PaidFeaturesPage = lazy(() =>
  import("./features/coach-portfolio").then((m) => ({
    default: m.PaidFeaturesPage,
  })),
);
const MapBusinessNavPage = lazy(() =>
  import("./features/gbp-listing").then((m) => ({
    default: m.MapBusinessNavPage,
  })),
);
const CreateEventPage = lazy(() =>
  import("./features/events").then((m) => ({ default: m.CreateEventPage })),
);
// Reports Dashboard — Ideal Weight + Wellness Score Report tabs
const ReportsDashboard = lazy(() =>
  import("./features/reports").then((m) => ({ default: m.ReportsDashboard })),
);
const REPORT_DASHBOARD_TABS = {
  IDEAL_WEIGHT: "ideal-weight",
  WELLNESS_SCORE: "wellness-score",
};
const AdminConfigSetup = lazy(() =>
  import("./shell/components/AdminConfigSetup").then((m) => ({
    default: m.default,
  })),
);
const WellnessScorePage = lazy(() =>
  import("./features/wellness-score-sheet").then((m) => ({
    default: m.WellnessScorePage,
  })),
);
const ManualEntryPage = lazy(
  () => import("./shell/components/ManualEntryPage"),
);
/** Warm the Manual Entry chunk so photo → classify does not wait on first download. */
const prefetchManualEntryPage = () => {
  void import("./shell/components/ManualEntryPage");
};
function createCaptureShareToken() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function WellnessValleyApp() {
  const apiBaseUrl = getApiBaseUrl();
  const versionPolicy = useAppVersionPolicy();
  const mandatoryUpdate = useMandatoryAppUpdate(versionPolicy);
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [nutritionData, setNutritionData] = useState(null);
  const [savedNutritionMealId, setSavedNutritionMealId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingState, setLoadingState] = useState("analyzing"); // 'analyzing' | 'saving'
  const [detectedFoodNames, setDetectedFoodNames] = useState([]); // AI-detected food names
  const [error, setError] = useState(null);
  const [showDashboard, setShowDashboard] = useState(false); // restored via useEffect to avoid suspending lazy component on mount
  // Which full-page overlay is visible. null = Home. Keep-alive nav modules
  // stay mounted after first visit; inactive ones use display:none so scroll /
  // search / filters survive tab switches (same idea as Home under overlays).
  const [activeOverlayPage, setActiveOverlayPage] = useState(null);
  const [dashboardInitialTab, setDashboardInitialTab] = useState(null); // 'nutrition' | 'weight' | null
  // Deep-link (App Link) seed values for Dashboard ? set when the app is
  // opened via /share/<token> and the resolve API confirms permission.
  // Cleared in showMainPage so a normal Dashboard open won't reuse them.
  const [dashboardInitialSelectedMember, setDashboardInitialSelectedMember] =
    useState(null);
  const [dashboardInitialDate, setDashboardInitialDate] = useState(null);
  const [dashboardInitialMealId, setDashboardInitialMealId] = useState(null);
  const [bmrUpdateKey, setBmrUpdateKey] = useState(0); // Increment to force BMR re-fetch in NutritionDashboard
  const [teamSearchRefreshKey, setTeamSearchRefreshKey] = useState(0); // Co-Sponsor / team-code saves → refresh Diary search
  const [bodyParamsRefreshKey, setBodyParamsRefreshKey] = useState(0); // Increment to refresh Body Parameters cards after profile edits

  // -- Instant OTP session restore ------------------------------------------
  // For returning OTP users, pre-load the cached user synchronously so that
  // NEITHER the authLoading spinner NOR the isOtpVerified gate fires on
  // cold start. The home screen (and camera) open immediately ? same pattern
  // as WhatsApp / Snapchat. Background validation runs via a separate effect.
  const [user, setUser] = useState(() => {
    if (Session.isUserSignedOut()) return null;
    if (!Session.isOtpVerified()) return null;
    const u = Session.getOtpUser();
    if (!u) return null;
    attachNumericDbUserId(
      u,
      u.id || u.UserId || u.userId || Session.getDbUserId(),
    );
    return u;
  });
  // ? iOS Sign-out gate: persisted in localStorage so it survives app restarts
  // Firebase re-auth from Keychain is blocked until user explicitly taps Sign In
  const [forceLoggedOut, setForceLoggedOut] = useState(
    Session.isUserSignedOut(),
  );
  // Skip the loading screen for returning OTP users (session pre-loaded from cache).
  const [authLoading, setAuthLoading] = useState(() => {
    if (
      Session.isOtpVerified() &&
      Session.getOtpUser() &&
      !Session.isUserSignedOut()
    ) {
      return false;
    }
    // Signed-out Android/iOS must open Login. The white logo bridge used a
    // missing /logo.png, so the splash logo was followed by a blank page.
    if (Capacitor.isNativePlatform()) return false;
    return true;
  });
  const [isOtpVerified, setIsOtpVerified] = useState(Session.isOtpVerified());
  // true when the user object was pre-loaded from localStorage ? triggers the
  // background validation effect (checkUserStatus + checkProfileCompletion).
  const otpCacheRestoredRef = useRef(
    !Session.isUserSignedOut() &&
      Session.isOtpVerified() &&
      !!Session.getOtpUser(),
  );
  const [showInactiveModal, setShowInactiveModal] = useState(false);
  const [showUserNotFoundModal, setShowUserNotFoundModal] = useState(false);
  const [isInactiveReactivationFlow, setIsInactiveReactivationFlow] =
    useState(false); // true while inactive user is going through coach-OTP reactivation
  const [isWaitingForCoachOTP, setIsWaitingForCoachOTP] = useState(false); // true during 5-second wait after contacting coach
  const [isUserActive, setIsUserActive] = useState(true); // Track if user is active
  const [inactiveCoachName, setInactiveCoachName] = useState(null);
  const [inactiveCoachNameLoading, setInactiveCoachNameLoading] =
    useState(false);
  const inactiveCoachIdRef = useRef(null);
  const isInactiveReactivationFlowRef = useRef(false);

  useEffect(() => {
    isInactiveReactivationFlowRef.current = isInactiveReactivationFlow;
  }, [isInactiveReactivationFlow]);

  useEffect(() => {
    if (!showInactiveModal) {
      setInactiveCoachName(null);
      setInactiveCoachNameLoading(false);
      inactiveCoachIdRef.current = null;
      return undefined;
    }

    let cancelled = false;
    setInactiveCoachNameLoading(true);
    (async () => {
      try {
        const info = await fetchInactiveCoachInfo({ apiBaseUrl, user });
        if (cancelled) return;
        setInactiveCoachName(info.coachName);
        inactiveCoachIdRef.current = info.coachId;
      } finally {
        if (!cancelled) setInactiveCoachNameLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showInactiveModal, user, apiBaseUrl]);

  // For returning users who already granted permissions, start as true so the
  // camera opens immediately (Snapchat-like). ALWAYS false on native so the
  // camera-open effect cannot race ahead of the permission flow. Set to true
  // only by advancePermissionFlow after every required permission is confirmed.
  // On web there are no native permissions � start true immediately.
  const [permissionsReady, setPermissionsReady] = useState(
    () => !Capacitor.isNativePlatform(),
  );
  // GPS required modal: shown when location permission is granted but GPS/Location
  // Services are disabled on the device. Blocks home access until GPS is on.
  const [showGpsRequired, setShowGpsRequired] = useState(false);
  // Active per-permission gate. null = no gate active.
  // Location only (camera is never an app-wide gate — App Store 5.1.1(iv)).
  // { type: 'location'|..., canRequest: boolean }
  // canRequest: true  → OS can re-prompt → show [Allow Again] [Exit App]
  // canRequest: false → permanently denied → show Settings / Exit
  const [activePermission, setActivePermission] = useState(null);
  // True while a native OS permission dialog is pending ("Allow Again" spinner).
  const [permissionDialogLoading, setPermissionDialogLoading] = useState(false);
  // Dismissible Camera/Photos notice after OS denial (App Store 5.1.1(iv)).
  // iOS will not re-prompt — only Settings. kind: null | 'camera' | 'photos'
  const [mediaPermissionNeeded, setMediaPermissionNeeded] = useState(null);
  // Full-screen branded overlay that bridges the native splash ? camera gap.
  // Starts visible on native so the home screen is never shown during the
  // ~100-300 ms between splash dismiss and native camera overlay appearing.
  // Dismissed right before openCamera() is called, or by safety effects below.
  const [showLaunchOverlay, setShowLaunchOverlay] = useState(() => {
    if (!Capacitor.isNativePlatform()) return false;
    if (Session.getPendingClassifyCapture()?.captureId) return false;
    if (Session.isUserSignedOut()) return false;
    return Session.isOtpVerified() && !!Session.getOtpUser();
  });
  const [manualModeActive, setManualModeActive] = useState(false); // always AI by default; auto-set by openBestManualModal on AI failure
  const [manualModeToast, setManualModeToast] = useState(""); // "enabled" | "disabled" | ""
  const [showManualWeightModal, setShowManualWeightModal] = useState(false);
  const [showManualFoodModal, setShowManualFoodModal] = useState(false);
  const [showManualEducationModal, setShowManualEducationModal] =
    useState(false);
  const [showManualWatchModal, setShowManualWatchModal] = useState(false);

  // PR 3 n++ disambiguation modal for low-confidence / unknown captures.
  // pendingSharePromise is retained so the user's pick re-tags the capture row.
  const [unknownCaptureModal, setUnknownCaptureModal] = useState({
    open: false,
    pendingSharePromise: null,
  });
  // PR-E / ADR-0003 n++ share-link viewer for `unknown` captures. Opened by the
  // deep-link handler when a resolved share has ImageType 'unknown'.
  const [unknownShareView, setUnknownShareView] = useState({
    open: false,
    captureId: null,
    imageBase64: null,
    imageUrl: null,
    createdAt: null,
    canMutate: false,
    retrying: false,
    error: null,
  });
  // 2026-06-09 n++ undo state for unknown capture deletion (share-link viewer)
  const [unknownShareUndo, setUnknownShareUndo] = useState(null);
  // { captureId, userId, imageBase64, expiresAt }
  // PR-E n++ when the share viewer's "Edit" is tapped, this drives a dedicated
  // SmartFoodSearchModal whose save promotes the capture unknown ? food.
  const [shareEditView, setShareEditView] = useState({
    open: false,
    captureId: null,
  });
  const [manualMealType, setManualMealType] = useState(""); // meal type passed to SmartFoodSearchModal
  const [weightWindow, setWeightWindow] = useState(null); // { start, end } for weight time window
  const [currentWeightImage, setCurrentWeightImage] = useState(null);
  const [imageType, setImageType] = useState(null); // 'food' | 'weight' | 'education'
  const [imageTimestamp, setImageTimestamp] = useState(null); // EXIF timestamp from image
  // Education time window fetched from DB (e.g. 07:15 - 08:45) ? no hardcoding
  const [educationWindow, setEducationWindow] = useState(null);

  // Weight Goal Mode setup prompt (forced for new/existing users who never set it)

  // Email gate � forced for phone-OTP users who have no email in their profile
  const [showPhysicalActivitySetup, setShowPhysicalActivitySetup] =
    useState(false);
  // Onboarding sequencing locks — camera/coach must wait until each gate is resolved.
  // Expected order: Consent → Name+Email → Sponsor → OTP → remaining Profile → Activity → home.
  const [physicalActivityResolved, setPhysicalActivityResolved] =
    useState(false);
  // Once we have seen or saved a level this session, never re-prompt — even if
  // a later profile fetch is stale or fails.
  const physicalActivityConfirmedRef = useRef(false);
  const [coachSetupResolved, setCoachSetupResolved] = useState(false);

  const [idealWeight, setIdealWeight] = useState(null); // { value: number, unit: 'kg', heightCm: number } | null
  const [educationResult, setEducationResult] = useState(null); // Store education meeting results
  const [watchResult, setWatchResult] = useState(null); // Store smartwatch activity results
  const [educationRefreshKey, setEducationRefreshKey] = useState(0); // Increment to force EducationDashboard re-fetch
  // Nutrition refresh key removed - now using NutritionRefreshContext (see hooks below)
  const [watchBurnedCalories, setWatchBurnedCalories] = useState(0); // Latest kcal from watch upload ? pushed to NutritionDashboard
  const [sharePhotoBase64, setSharePhotoBase64] = useState(null); // CORS-safe base64 photo for share card
  const [savedProfileImage, setSavedProfileImage] = useState(null); // Custom profile image for share card.here
  const [savedUserName, setSavedUserName] = useState(null); // Saved profile name for share card
  const savedUserNameRef = useRef(null);
  const fileInputRef = useRef(null);
  const weightAnalysisShareRef = useRef(null);
  const cachedWeightShareDataUrlRef = useRef(null);

  // Duplicate food detection state
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [duplicateInfo, setDuplicateInfo] = useState(null);
  const [pendingSaveData, setPendingSaveData] = useState(null);

  // Instant-share state: pre-created capture row + shareable URL.
  // foodCaptureIdRef holds the DB row ID across the async save flow without
  // requiring prop-drilling through every performNutritionSave call site.
  // processedImageRef holds the compressed base64 so the share handler can
  // include the actual food photo even after state has been replaced.
  // foodShareCardRef points at the off-screen FoodImageShareCard so we can
  // paint it to a JPEG before the user taps share (zero-latency tap-to-share).
  // foodShareImageDataUrlRef caches that pre-painted JPEG.
  const foodCaptureIdRef = useRef(null);
  /** Capture-time location (GPS/club) keyed by capture id — survives later save races. */
  const captureLocationByIdRef = useRef(new Map());
  const processedImageRef = useRef(null);
  const foodShareCardRef = useRef(null);
  const foodShareImageDataUrlRef = useRef(null);
  const [foodShareUrl, setFoodShareUrl] = useState(null);
  // ?? Snapchat-style overlay: holds the just-captured photo full-screen
  // until WhatsApp share has been launched (or a 3s safety timeout elapses).
  // This eliminates the home-screen + image-preview flash the user was
  // seeing between the camera OK button and the share sheet. We show the
  // actual photo (not a spinner) so the transition feels seamless.
  const [sharingPendingImage, setSharingPendingImage] = useState(null);
  const sharingPendingTimerRef = useRef(null);
  // Awaited in performNutritionSave before reading foodCaptureIdRef.current so
  // that a fast Gemini response never races ahead of a slow /captures POST,
  // which would leave captureId null and cause a duplicate DB row (INSERT
  // instead of UPDATE on the pre-created pending row).
  const pendingSharePromiseRef = useRef(null);
  // ?? End-to-end timing: stamped when the user picks/captures an image, used
  // by every downstream step to log "+Nms from capture start" so the full
  // pipeline (compress ? POST captures ? Gemini ? precapture ? Share sheet)
  // can be reconstructed from a single log dump.
  const captureFlowStartRef = useRef(0);
  const foodShareImageReadyAtRef = useRef(0);
  /** When AI food lands on Home NutritionCard, onBack must not clear the preview. */
  const keepHomeFoodPreviewRef = useRef(false);

  // Refs for analysis results - used by resume listener to check if results are visible
  // without closure staleness issues (the effect is mount-only with [] deps).
  // imageTypeRef is also used by showDashboardPage (stable useCallback) so it
  // can read the current imageType without capturing it as a dep.
  const nutritionDataRef = useRef(null);
  const weightResultRef = useRef(null);
  const educationResultRef = useRef(null);
  const watchResultRef = useRef(null);
  const imageTypeRef = useRef(null);

  // Hook into global nutrition refresh context (replaces old nutritionRefreshKey state)
  const {
    refreshKey: nutritionRefreshKey,
    triggerRefresh: triggerNutritionRefresh,
    refreshOnTabFocus,
    markCaptureAnalyzing,
    clearCaptureAnalyzing,
  } = useNutritionRefresh();

  // Keep refs in sync with state for resume listener (avoids stale closures)
  useEffect(() => {
    nutritionDataRef.current = nutritionData;
  }, [nutritionData]);
  useEffect(() => {
    educationResultRef.current = educationResult;
  }, [educationResult]);
  useEffect(() => {
    watchResultRef.current = watchResult;
  }, [watchResult]);
  useEffect(() => {
    imageTypeRef.current = imageType;
  }, [imageType]);

  // Pre-paint the off-screen food-share card to a JPEG during idle time, so
  // when the user taps "Share Image + Link" the share sheet appears instantly
  // (no html2canvas in the click handler). Re-runs whenever the underlying
  // image changes.
  useEffect(() => {
    foodShareImageDataUrlRef.current = null;
    foodShareImageReadyAtRef.current = 0;
    if (imageType !== "food") return;
    if (!imagePreview) return;
    let cancelled = false;
    const t = setTimeout(() => {
      if (!foodShareCardRef.current) return;
      const preStart = Date.now();
      const flowStart = captureFlowStartRef.current || preStart;
      debugLog(
        `?? [PERF] ???  Precapture (html2canvas) started (+${
          preStart - flowStart
        }ms from capture start)`,
      );
      precaptureShareImage(foodShareCardRef.current).then((dataUrl) => {
        if (!cancelled && dataUrl) {
          foodShareImageDataUrlRef.current = dataUrl;
          foodShareImageReadyAtRef.current = Date.now();
          debugLog(
            `?? [PERF] ???  Precapture ready: ${Date.now() - preStart}ms (+${
              Date.now() - flowStart
            }ms from capture start)`,
          );
        } else if (!cancelled) {
          debugLog(
            `?? [PERF] ???  Precapture FAILED after ${Date.now() - preStart}ms`,
          );
        }
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    imageType,
    imagePreview,
    savedProfileImage,
    sharePhotoBase64,
    savedUserName,
  ]);

  // Tracks whether we've already auto-launched the share sheet for the current
  // food capture, so we don't re-open it after the user dismisses it.
  const foodAutoSharedRef = useRef(false);
  // Guards the manual "Share Image + Link" fallback button so that a second
  // tap while the share sheet is opening cannot spawn a duplicate sheet.
  // Ref handles synchronous re-entry; state drives the visual disabled prop.
  const isManualSharingRef = useRef(false);
  const [isManualSharing, setIsManualSharing] = useState(false);

  // Reset the home/capture surface back to its initial state. Called after the
  // share sheet completes so the user lands back on Home, ready for the next
  // capture. Does NOT cancel the in-flight Gemini analysis ? that continues
  // and writes to the same public share URL the user already sent.
  const resetCaptureToHome = useCallback(() => {
    setImagePreview(null);
    setSelectedImage(null);
    setImageType(null);
    setNutritionData(null);
    setFoodShareUrl(null);
    setLoading(false);
    processedImageRef.current = null;
    foodCaptureIdRef.current = null;
    foodShareImageDataUrlRef.current = null;
    foodAutoSharedRef.current = false;
    isManualSharingRef.current = false;
    setIsManualSharing(false);
    if (fileInputRef.current && fileInputRef.current.resetInputs) {
      fileInputRef.current.resetInputs();
    }
  }, []);

  // Reset UI to camera view without interrupting in-flight background analysis.
  // The analysis refs (processedImageRef, foodCaptureIdRef, pendingSharePromiseRef)
  // are deliberately left intact so performNutritionSave can update the DB row
  // after the user is already back at the camera.
  const resetCaptureUiOnly = useCallback(() => {
    setImagePreview(null);
    setSelectedImage(null);
    setImageType(null);
    setNutritionData(null);
    setFoodShareUrl(null);
    setLoading(false);
    foodShareImageDataUrlRef.current = null;
    foodAutoSharedRef.current = false;
    isManualSharingRef.current = false;
    setIsManualSharing(false);
    if (fileInputRef.current?.resetInputs) fileInputRef.current.resetInputs();
    // Note: processedImageRef, foodCaptureIdRef, pendingSharePromiseRef stay
    // set so the background AI analysis can finish and persist to the DB.
  }, []);

  // Open the native share sheet after Classify photo save / AI start.
  // Caller navigates home immediately; this runs in the background.
  // Optional `activityCaption` is the activity-specific WhatsApp template
  // (water volume, food macros, etc.) — appended above the branding line.
  const shareCaptureAfterClassify = useCallback(
    async (
      imageBase64,
      {
        activityCaption = null,
        currentMarathonDay0Weight = null,
        wellnessScore: wellnessScoreFromSave = null,
      } = {},
    ) => {
      const autoShareEnabled =
        localStorage.getItem("autoShareOnCapture") !== "false";
      if (!autoShareEnabled || foodAutoSharedRef.current || !imageBase64) {
        return { shared: false };
      }

      foodAutoSharedRef.current = true;

      const dataUrl = imageBase64.startsWith("data:")
        ? imageBase64
        : `data:image/jpeg;base64,${imageBase64}`;
      const isWebShare = !Capacitor.isNativePlatform();

      const clearOverlayNow = () => {
        setSharingPendingImage((prev) => {
          if (prev && prev.startsWith("blob:")) {
            try {
              URL.revokeObjectURL(prev);
            } catch (_) {}
          }
          return null;
        });
        if (sharingPendingTimerRef.current) {
          clearTimeout(sharingPendingTimerRef.current);
          sharingPendingTimerRef.current = null;
        }
      };

      const isWeightShare = isValidMarathonWeightKg(currentMarathonDay0Weight);

      // Web must share the photo inside the Save tap gesture. Any await
      // (marathon fetch / overlay paint) expires that gesture → NotAllowedError
      // → old wa.me text-only path (image never attached).
      let marathonWeightComparison = null;
      // Prefer score refreshed after DB save (Manual Entry water/food). Otherwise
      // native re-fetches; web uses cache so the Save gesture is not lost.
      let wellnessScore = wellnessScoreFromSave || null;
      if (isWeightShare) {
        if (isWebShare) {
          marathonWeightComparison = peekMarathonWeightComparisonForShare({
            user,
            currentMarathonDay0Weight,
          });
        } else {
          marathonWeightComparison =
            await ensureMarathonWeightComparisonForShare({
              user,
              currentMarathonDay0Weight,
            });
        }
      }
      if (!wellnessScore && !isWebShare) {
        wellnessScore = await ensureDailyWellnessScoreForShare({
          user,
          apiBaseUrl,
        });
      }

      const buildCaption = (shareDisplayName) => {
        const brand = buildQuickShareText(shareDisplayName, getVersionString());
        return withMarathonWhatsAppNotice(
          composeQuickShareCaption(brand, activityCaption),
          {
            user,
            currentMarathonDay0Weight: isWeightShare
              ? currentMarathonDay0Weight
              : undefined,
            marathonWeightComparison,
            includeWeightComparison: isWeightShare,
            wellnessScore,
          },
        );
      };

      try {
        let shareDisplayName;
        if (isWebShare) {
          // Sync name only — do not await profile before navigator.share({ files }).
          shareDisplayName = resolveShareDisplayName(
            savedUserNameRef.current ?? savedUserName,
            user,
          );
          void ensureShareDisplayName(
            savedUserNameRef.current ?? savedUserName,
            user,
            apiBaseUrl,
          ).then((freshName) => {
            if (freshName && user?.email) {
              cacheProfileUserName(user.email, freshName);
              setSavedUserName(freshName);
            }
          });
        } else {
          // Snapchat-style overlay while native prep runs.
          setSharingPendingImage(dataUrl);
          if (sharingPendingTimerRef.current) {
            clearTimeout(sharingPendingTimerRef.current);
          }
          sharingPendingTimerRef.current = setTimeout(clearOverlayNow, 120000);
          await new Promise((resolve) => {
            requestAnimationFrame(resolve);
          });

          shareDisplayName = await ensureShareDisplayName(
            savedUserNameRef.current ?? savedUserName,
            user,
            apiBaseUrl,
          );
          if (shareDisplayName && user?.email) {
            cacheProfileUserName(user.email, shareDisplayName);
            setSavedUserName(shareDisplayName);
          }
        }

        const shareText = buildCaption(shareDisplayName);
        clearOverlayNow();

        // Always share the photo + caption (web + native). Never open wa.me
        // text-only when we have an image — that is what dropped the photo.
        const result = await shareViaCapacitorAPI(dataUrl, {
          title: shareDisplayName,
          text: shareText,
          fileName: `wellness-meal-${Date.now()}.jpg`,
        });
        _hasCompletedFirstShareRef.current = true;
        if (result?.ok && !result.dismissed) {
          return { shared: true };
        }
        foodAutoSharedRef.current = false;
        return { shared: false };
      } catch (_) {
        foodAutoSharedRef.current = false;
        return { shared: false };
      } finally {
        clearOverlayNow();
      }
    },
    [apiBaseUrl, savedUserName, user],
  );

  // Tag a pending capture row with the correct image type so it is excluded
  // from the nutrition dashboard (which filters on ImageType='food') but the
  // share link continues to work and routes to the correct dashboard tab.
  // This replaces the previous soft-delete approach for non-food images.
  const updatePendingCaptureType = useCallback(
    (sharePromise, imageType) => {
      sharePromise.then((share) => {
        if (!share?.id || !user?.id) return;
        fetch(`${apiBaseUrl}/api/background-analysis/captures`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: share.id, userId: user.id, imageType }),
        }).catch((err) =>
          debugLog(
            `[Share] updateCaptureType(${imageType}) failed:`,
            err?.message,
          ),
        );
      });
    },
    [user, apiBaseUrl],
  );

  // Auto-open the native share sheet as soon as food is identified ? fires
  // the moment foodShareUrl is set (at fast-classify time), BEFORE the full
  // nutrition analysis finishes. The raw food photo is used directly so
  // there is zero html2canvas wait: the user can share the link+image to
  // WhatsApp while Gemini is still analysing nutrition in the background.
  useEffect(() => {
    // Check user preference for auto-share
    const autoShareEnabled =
      localStorage.getItem("autoShareOnCapture") !== "false";
    if (!autoShareEnabled) return; // Skip auto-share if disabled

    if (imageType !== "food") return;
    if (!foodShareUrl) return;
    if (foodAutoSharedRef.current) return;
    foodAutoSharedRef.current = true;

    let cancelled = false;
    (async () => {
      if (cancelled) return;

      const shareStart = Date.now();
      debugLog(
        `?? [PERF] ?? Auto-share triggered ? sending WhatsApp link-preview card (+${
          shareStart - (captureFlowStartRef.current || shareStart)
        }ms from capture start)`,
      );

      const shareDisplayName = await ensureShareDisplayName(
        savedUserNameRef.current ?? savedUserName,
        user,
        apiBaseUrl,
      );
      if (shareDisplayName && user?.email) {
        cacheProfileUserName(user.email, shareDisplayName);
        setSavedUserName(shareDisplayName);
      }
      const shareText = withMarathonWhatsAppNotice(
        buildQuickShareText(shareDisplayName, getVersionString()),
        { user },
      );
      const ok = await shareTextViaWhatsApp(shareText);
      if (cancelled) return;

      debugLog(
        `?? [PERF] ?? shareTextViaWhatsApp resolved in ${
          Date.now() - shareStart
        }ms (ok=${ok})`,
      );

      _hasCompletedFirstShareRef.current = true; // enable foreground-resume camera after first share
      if (!ok) {
        // Hard failure n++ reset the guard so a manual retry is possible.
        foodAutoSharedRef.current = false;
      }
      // Keep analysis on screen n++ user returns from WhatsApp and sees the
      // AI results (loading ? complete). Camera WILL auto-reopen on next
      // app resume once _hasCompletedFirstShareRef is true and the user's
      // Auto Camera preference (wv.autoCameraOnResume) is enabled.
    })();

    return () => {
      cancelled = true;
    };
  }, [foodShareUrl, imageType, resetCaptureUiOnly, savedUserName, user]);

  // Duplicate weight detection state

  // Club selection state
  const [showClubSelectionModal, setShowClubSelectionModal] = useState(false);
  const [nearbyCenters, setNearbyCenters] = useState([]);
  const [pendingEducationData, setPendingEducationData] = useState(null);
  const [pendingWeightData, setPendingWeightData] = useState(null);
  const [pendingFoodData, setPendingFoodData] = useState(null);

  // Custom alert modal state
  const [alertModal, setAlertModal] = useState({
    isOpen: false,
    title: "",
    message: "",
    type: "info",
    confirmText: undefined,
    cancelText: undefined,
    onConfirm: undefined,
  });

  // New user profile modal state - show profile page for first-time users
  const [showNewUserProfileModal, setShowNewUserProfileModal] = useState(false);
  const [showProfilePage, setShowProfilePage] = useState(false);
  const [headerProfileKey, setHeaderProfileKey] = useState(0); // incremented after profile save to refresh header avatar

  // Mandatory profile picture modal state - show when user has no valid profile picture
  const [
    showMandatoryProfilePictureModal,
    setShowMandatoryProfilePictureModal,
  ] = useState(false);
  // Snooze data from DB: { count, max, until } or null
  const [profilePicSnoozeData, setProfilePicSnoozeData] = useState(null);

  // Ref to prevent race conditions re-showing the gate after a successful save.
  // Initialised from localStorage (via Session helper) so it persists across
  // page refreshes. The `profileComplete_v2_<email>` key is per-user; the
  // helper handles the suffix and missing-email case for us.
  const storedEmail = Session.getUserEmail() || "";
  const profileCompletedRef = useRef(Session.isProfileComplete(storedEmail));

  // Profile update trigger - increment this to force Dashboard to refetch BMR
  const [profileUpdateTrigger, setProfileUpdateTrigger] = useState(0);
  // True while checkProfileCompletion() is in flight ? gate must not render during this window.
  const [profileChecking, setProfileChecking] = useState(false);
  // Start hidden — checkProfileCompletion turns gates on in order:
  // identity (name+email) → sponsor/OTP → remaining profile fields.
  const [showOnboardingIdentity, setShowOnboardingIdentity] = useState(false);
  const [identityResolved, setIdentityResolved] = useState(false);
  const [showCompleteProfile, setShowCompleteProfile] = useState(false);
  const [
    showOnboardingTransformationPhotos,
    setShowOnboardingTransformationPhotos,
  ] = useState(false);
  const [fieldCollectionLive, setFieldCollectionLive] = useState(true);
  const [fieldCollectionNonce, setFieldCollectionNonce] = useState(0);
  const [fieldCollectionBlocking, setFieldCollectionBlocking] = useState(false);
  const fieldCollectionLiveRef = useRef(true);
  const [sponsorReady, setSponsorReady] = useState(
    () => Session.isCoachOtpVerified() || Session.isSetupSkipped(),
  );
  const sponsorReadyRef = useRef(
    Session.isCoachOtpVerified() || Session.isSetupSkipped(),
  );
  const markSponsorReady = useCallback((ready) => {
    sponsorReadyRef.current = ready;
    setSponsorReady(ready);
  }, []);
  // Survives async checkProfileCompletion after Complete Profile save — without this,
  // status:"complete" immediately clears the Transformation Photos step on mobile.
  const transformationPhotosGateRef = useRef(false);
  // After Left/Centre/Right are saved this session, do not re-open on a stale profile cache.
  const transformationPhotosConfirmedRef = useRef(false);
  // After Welcome name is saved this session, ignore stale profile fetches that still
  // report needsName — otherwise Name → Home → Name loops 4–5 times.
  const identityConfirmedRef = useRef(false);
  const identityFetchGenRef = useRef(0);
  // ADR-0006 — existing users without ConsentAcceptedAt must accept before using the app.
  const [showConsentGate, setShowConsentGate] = useState(false);
  const [consentSubmitting, setConsentSubmitting] = useState(false);
  // Covers the OTP → consent/home handoff so Login never flashes mid-transition.
  const [postAuthBridge, setPostAuthBridge] = useState(false);

  // User context state - stored and reused for AI personalization
  const [userContext, setUserContext] = useState(null);
  const [userContextLoading, setUserContextLoading] = useState(false);

  // User role state - for role-based access control
  const [userRole, setUserRole] = useState("user");
  // DB nav page matrix for current user (null = fail-open / not loaded)
  const [navAccessPages, setNavAccessPages] = useState(null);
  const navAccessPagesRef = useRef(null);

  // Nutrition centers map state (for all users)
  const [showNutritionCentersMap, setShowNutritionCentersMap] = useState(false);

  // Register nutrition center state (for coaches)
  const [showRegisterCenter, setShowRegisterCenter] = useState(false);
  const [editCenterData, setEditCenterData] = useState(null); // centre to pre-load for editing
  const [forceCompleteClub, setForceCompleteClub] = useState(false);
  const [clubMineFocusKey, setClubMineFocusKey] = useState(0);
  const [savedClub, setSavedClub] = useState(null);

  // Setup wizard state
  const [showSetupWizard, setShowSetupWizard] = useState(false);

  // Profile approvals (photo, height, health issues, community ID/position)
  // fail with "Link a coach..." when the member has no coach. Show the same
  // "No coach found" dialog as the sponsor popup, with a Find coach action.
  useEffect(() => {
    const onNoCoach = () => {
      setAlertModal({
        isOpen: true,
        title: "No coach found",
        message:
          "Your account currently has no coach. Tap Find coach to search for and select a coach, then send your approval request.",
        type: "warning",
        confirmText: "Find coach",
        cancelText: "Cancel",
        onConfirm: () => setShowSetupWizard(true),
      });
    };
    window.addEventListener(NO_COACH_EVENT, onNoCoach);
    return () => window.removeEventListener(NO_COACH_EVENT, onNoCoach);
  }, []);
  const [showValidateOTP, setShowValidateOTP] = useState(false);
  const coachSetupEpochRef = useRef(0);

  // Hard = a full-screen onboarding UI is up (must block tabs).
  // Soft = background resolve flags still settling (must NOT swallow tab taps).
  const onboardingHardBlocking =
    !!user &&
    isOtpVerified &&
    isUserActive &&
    (showConsentGate ||
      showOnboardingIdentity ||
      showCompleteProfile ||
      showOnboardingTransformationPhotos ||
      showPhysicalActivitySetup ||
      fieldCollectionBlocking ||
      showSetupWizard ||
      (showValidateOTP && !isInactiveReactivationFlow) ||
      profileChecking);
  const onboardingSoftBlocking =
    !!user &&
    isOtpVerified &&
    isUserActive &&
    (!identityResolved || !physicalActivityResolved || !coachSetupResolved);
  // Full block for camera only while soft resolve flags may still flap.
  // Profile open/render uses hard blocking — soft flaps must not keep Home stuck.
  const onboardingBlocking = onboardingHardBlocking || onboardingSoftBlocking;
  const onboardingHardBlockingRef = useRef(false);
  onboardingHardBlockingRef.current = onboardingHardBlocking;
  const onboardingBlockingRef = useRef(false);
  onboardingBlockingRef.current = onboardingBlocking;

  // Demo account: silent coach-OTP setup is provided by
  // shared/services/auth/demoSetup.js. DEMO_EMAIL and the
  // silentlyCompleteDemoSetup function are imported at the top of this file.
  // -------------------------------------------------------------------------

  // Wellness Counselling state
  const [showWellnessCounselling, setShowWellnessCounselling] = useState(false);
  // Wellness University Enrollment state
  const [showUniversityEnrollment, setShowUniversityEnrollment] =
    useState(false);
  // Synchronous ref that tracks whether we have pushed an 'enrollment' history
  // entry. Updated synchronously (before startTransition commits) so the guard
  // in onShowWellnessEnrollment is accurate even when rapid taps arrive before
  // the React state update has been committed.
  const enrollmentHistoryPushedRef = useRef(false);

  // Activity Report (Attendance Report) � all roles; Education Attendance selected by default.
  // Activity Time Report � separate hierarchical heatmap view (coach/admin tools).
  const [showActivityReport, setShowActivityReport] = useState(false);
  const [showActivityTimeReport, setShowActivityTimeReport] = useState(false);
  // Testimonials page � member upload + coach verification
  const [showTestimonials, setShowTestimonials] = useState(false);
  const [showBroadcast, setShowBroadcast] = useState(false);
  const [showCreateEvent, setShowCreateEvent] = useState(false);
  const [showPaidFeatures, setShowPaidFeatures] = useState(false);
  const [showMapBusiness, setShowMapBusiness] = useState(false);
  const [createEventTab, setCreateEventTab] = useState("manage");
  const [eventsInitialTab, setEventsInitialTab] = useState("events");
  const [showEvents, setShowEvents] = useState(false);
  useEffect(() => {
    if (!showEvents) setEventsInitialTab("events");
  }, [showEvents]);
  // Reports page — common module (Ideal Weight, Wellness Score, Nutrition, Trend).
  const [showReports, setShowReports] = useState(false);
  const [reportsDashboardTab, setReportsDashboardTab] = useState(
    REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
  );

  // Drop Reports overlay if the module is no longer allowed (flag / access rule).
  useEffect(() => {
    if (showReports && !canAccessReportsModule(userRole)) {
      setShowReports(false);
    }
  }, [showReports, userRole]);

  // Load DB-driven nav page access for the signed-in user.
  // Prefer userId (phone users may have no email yet). Keep prior pages while
  // refetching so tabs do not flash "all open" (looks like admin) then snap back.
  // Also sync accountRole → userRole (server is source of truth for UI privilege).
  // Call reloadNavAccess() after Page Access save so mobile nav updates instantly.
  const navAccessLoadGenRef = useRef(0);
  const reloadNavAccess = useCallback(async () => {
    if ((!user?.email && !user?.id) || !isFlagEnabled("ff.nav-page-access")) {
      return;
    }
    const gen = ++navAccessLoadGenRef.current;
    try {
      const userId = (await getUserId(user)) || user?.id || null;
      const data = await fetchNavAccessForMe({
        requesterUserId: userId,
        requesterEmail: user.email || user.Email || undefined,
        apiBaseUrl,
      });
      if (gen !== navAccessLoadGenRef.current) return;
      const pages =
        data?.pages && typeof data.pages === "object" ? data.pages : null;
      if (pages) {
        navAccessPagesRef.current = pages;
        setNavAccessPages(pages);
      }
      // Privilege chrome (admin FAB) stays on account Role. Nav tabs use `pages`,
      // which already elevates a customer-with-team to the Sponsor matrix.
      const serverRole = data?.accountRole ?? data?.role;
      if (serverRole != null) {
        setUserRole(normalizeAppRole(serverRole));
      }
    } catch (err) {
      if (gen !== navAccessLoadGenRef.current) return;
      // Keep previous ACL on failure — do not fail-open mid-session.
      console.warn(
        "[nav-access] for-me failed; keeping prior ACL",
        err?.message || err,
      );
    }
  }, [user, apiBaseUrl]);

  useEffect(() => {
    void reloadNavAccess();

    const onVisible = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        void reloadNavAccess();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }

    return () => {
      navAccessLoadGenRef.current += 1; // invalidate in-flight
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [reloadNavAccess]);

  const [showWellnessScore, setShowWellnessScore] = useState(false);
  const [showAdminConfigSetup, setShowAdminConfigSetup] = useState(false);
  const [adminConfigTab, setAdminConfigTab] = useState(
    ADMIN_CONFIG_TABS.WELLNESS_SCORE,
  );

  // Close admin chrome if role is demoted / sticky privilege cleared.
  useEffect(() => {
    if (showAdminConfigSetup && !isAdminLikeRole(userRole)) {
      setShowAdminConfigSetup(false);
    }
  }, [showAdminConfigSetup, userRole]);
  /** Remount key so each open picks up the Home date-range selection cleanly. */
  const [wellnessScoreSession, setWellnessScoreSession] = useState(0);
  const [wellnessScoreInitialRange, setWellnessScoreInitialRange] = useState({
    dateRange: "today",
    customStartDate: null,
    customEndDate: null,
  });
  /** Shared Home ↔ Wellness Score date filter (Today / Yesterday / …). */
  const [homeCarouselDateRange, setHomeCarouselDateRange] = useState({
    dateRange: "today",
    customStartDate: null,
    customEndDate: null,
  });
  const [showManualEntry, setShowManualEntry] = useState(() => {
    const pending = Session.getPendingClassifyCapture();
    return !!(pending?.captureId && pending?.imageBase64);
  });
  const [manualEntryPayload, setManualEntryPayload] = useState(() => {
    const pending = Session.getPendingClassifyCapture();
    if (!pending?.captureId || !pending?.imageBase64) return null;
    return {
      captureId: pending.captureId,
      imageBase64: pending.imageBase64,
      userId: pending.userId || Session.getDbUserId() || null,
      originalCapturedAt: pending.originalCapturedAt ?? null,
    };
  });
  // Kept in sync for stable navigateTo / showDashboardPage guards — must cover
  // the race before deferred pendingClassifyCapture is written to sessionStorage.
  const showManualEntryRef = useRef(showManualEntry);
  useEffect(() => {
    showManualEntryRef.current = showManualEntry;
  }, [showManualEntry]);
  const pendingClassifyRestoredRef = useRef(false);
  /** Bumped on each overlay-tab open so pages refetch even when kept mounted. */
  const [tabVisitKeys, setTabVisitKeys] = useState({});
  const bumpTabVisitKey = useCallback((pageId) => {
    if (!pageId) return;
    setTabVisitKeys((prev) => ({
      ...prev,
      [pageId]: (prev[pageId] || 0) + 1,
    }));
  }, []);
  const returnToMyClubs = useCallback(
    (saved) => {
      if (saved && saved.id != null) {
        setSavedClub({ ...saved, savedToken: Date.now() });
      } else {
        setClubMineFocusKey((n) => n + 1);
        bumpTabVisitKey("physical-club");
      }
      setShowRegisterCenter(false);
      setEditCenterData(null);
      setShowNutritionCentersMap(true);
      setActiveOverlayPage("physical-club");
    },
    [bumpTabVisitKey],
  );

  // Navigation lock ref: prevents concurrent showDashboardPage() calls from
  // duplicate rapid taps while the async checkUserStatus is in-flight.
  const navLockRef = useRef(false);
  const bumpTabVisitKeyRef = useRef(bumpTabVisitKey);
  const refreshOnTabFocusRef = useRef(refreshOnTabFocus);
  useEffect(() => {
    bumpTabVisitKeyRef.current = bumpTabVisitKey;
    refreshOnTabFocusRef.current = refreshOnTabFocus;
  }, [bumpTabVisitKey, refreshOnTabFocus]);

  // -- Browser history management ----------------------------------------------
  // Push a new history entry when navigating to a top-level "page". This
  // keeps the browser Back button in sync with the homemade router state.
  // popstate re-calls the relevant show* setters so history.go(-1) works.
  useEffect(() => {
    const handlePopState = (event) => {
      const page = event.state?.wvPage ?? "main";
      if (page === "main") {
        // Incomplete classify flow must survive reload/back — restore Classify photo.
        const pendingClassify = Session.getPendingClassifyCapture();
        if (pendingClassify?.captureId && pendingClassify?.imageBase64) {
          const userId =
            pendingClassify.userId || Session.getDbUserId() || null;
          if (userId) {
            startTransition(() => {
              setManualEntryPayload({
                captureId: pendingClassify.captureId,
                imageBase64: pendingClassify.imageBase64,
                userId,
                originalCapturedAt: pendingClassify.originalCapturedAt ?? null,
              });
              setShowManualEntry(true);
              setActiveOverlayPage("manual-entry");
            });
            window.history.pushState({ wvPage: "manual-entry" }, "");
            return;
          }
        }
        // Returning to home: hide overlays but keep nav modules mounted so
        // Diary/Activity/etc. restore scroll + filters when the user returns.
        enrollmentHistoryPushedRef.current = false;
        setActiveOverlayPage(null);
        setShowActivityTimeReport(false);
        setShowProfilePage(false);
        setShowAdminConfigSetup(false);
        setShowManualEntry(false);
        setManualEntryPayload(null);
        setShowWellnessScore(false);
        refreshOnTabFocusRef.current();
        Session.setCurrentPage("main");
      } else if (page === "dashboard") {
        setActiveOverlayPage("dashboard");
        startTransition(() => setShowDashboard(true));
        setShowProfilePage(false);
        Session.setCurrentPage("dashboard");
      } else if (page === "counselling") {
        setActiveOverlayPage("counselling");
        startTransition(() => setShowWellnessCounselling(true));
        Session.setCurrentPage("main");
      } else if (page === "enrollment") {
        enrollmentHistoryPushedRef.current = true;
        setActiveOverlayPage("enrollment");
        startTransition(() => setShowUniversityEnrollment(true));
        Session.setCurrentPage("main");
      } else if (page === "physical-club") {
        setActiveOverlayPage("physical-club");
        startTransition(() => setShowNutritionCentersMap(true));
        Session.setCurrentPage("main");
      } else if (page === "activity-report") {
        setActiveOverlayPage("activity-report");
        startTransition(() => setShowActivityReport(true));
        Session.setCurrentPage("main");
      } else if (page === "testimonials") {
        setActiveOverlayPage("testimonials");
        startTransition(() => setShowTestimonials(true));
        Session.setCurrentPage("main");
      } else if (page === "events") {
        if (!isFlagEnabled("ff.events")) return;
        setActiveOverlayPage("events");
        setShowProfilePage(false);
        setShowAdminConfigSetup(false);
        setShowManualEntry(false);
        setShowWellnessScore(false);
        startTransition(() => setShowEvents(true));
        Session.setCurrentPage("main");
      } else if (page === "broadcast") {
        if (!isFlagEnabled("ff.broadcast")) return;
        setActiveOverlayPage("broadcast");
        setShowProfilePage(false);
        setShowAdminConfigSetup(false);
        setShowWellnessScore(false);
        startTransition(() => setShowBroadcast(true));
        Session.setCurrentPage("main");
      } else if (page === "create-event" || page === "event-check-in") {
        if (!isFlagEnabled("ff.create-event")) return;
        setActiveOverlayPage(page);
        setShowProfilePage(false);
        setShowAdminConfigSetup(false);
        setShowWellnessScore(false);
        if (page === "event-check-in") {
          setCreateEventTab("checkin");
          startTransition(() => setShowCreateEvent(true));
        } else {
          const canCreate = canAccessNavPage(
            navAccessPagesRef.current,
            "create-event",
          );
          setEventsInitialTab(canCreate ? "create" : "events");
          setShowCreateEvent(false);
          startTransition(() => setShowEvents(true));
        }
        Session.setCurrentPage("main");
      } else if (page === "paid-features") {
        if (!isFlagEnabled("ff.coach-portfolio")) return;
        setActiveOverlayPage("paid-features");
        setShowProfilePage(false);
        setShowAdminConfigSetup(false);
        setShowWellnessScore(false);
        startTransition(() => setShowPaidFeatures(true));
        Session.setCurrentPage("main");
      } else if (page === "map-business") {
        if (!isFlagEnabled("ff.gbp-listing")) return;
        setActiveOverlayPage("map-business");
        setShowProfilePage(false);
        setShowAdminConfigSetup(false);
        setShowWellnessScore(false);
        startTransition(() => setShowMapBusiness(true));
        Session.setCurrentPage("main");
      } else if (page === "reports" || page === "wellness-score-report") {
        if (
          !isFlagEnabled("ff.reports-module") ||
          !canAccessReportsModule(userRole)
        ) {
          return;
        }
        setReportsDashboardTab(
          page === "wellness-score-report"
            ? REPORT_DASHBOARD_TABS.WELLNESS_SCORE
            : REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
        );
        setActiveOverlayPage("reports");
        startTransition(() => setShowReports(true));
        Session.setCurrentPage("main");
      } else if (page === "profile") {
        setActiveOverlayPage("profile");
        setShowProfilePage(true);
        Session.setCurrentPage("main");
      }
    };
    window.addEventListener("popstate", handlePopState);
    // Always seed the current history entry to 'main' on mount.
    // React state always initialises from scratch; if the browser preserved a
    // stale wvPage (e.g. 'enrollment') from a previous session or a page
    // reload, we must override it so that history.back() from enrollment
    // always lands on a 'main' entry, never on a ghost enrollment entry.
    window.history.replaceState({ wvPage: "main" }, "");
    return () => window.removeEventListener("popstate", handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only; setters are stable
  }, []);

  // ?? Food Correction Debug Logs State
  const [correctionLogs, setCorrectionLogs] = useState([]);
  const [showCorrectionModal, setShowCorrectionModal] = useState(false);

  // ?? Retry state - store last image file for retry capability
  const lastImageFileRef = useRef(null);

  // savePromiseRef: holds the in-flight background-save Promise so that
  // showDashboardPage can await it before opening the Dashboard.
  // Set to the Promise returned by scheduleNutritionSaveInBackground when a
  // food save starts; cleared to null (via .finally) when the save settles.
  // Handles rapid captures: the identity check in the .finally callback ensures
  // only the most-recent save clears the ref.
  const savePromiseRef = useRef(null);

  // -- FORENSIC INSTRUMENTATION ---------------------------------------------
  // captureTraceRef: holds { id, t0, traceId } for the active capture so that
  // every async stage can emit a correlated [CAPTURE-TRACE-<id>] log line.
  // window.__captureTrace is also written for cross-file visibility.
  const captureTraceRef = useRef(null);

  /** Emit one correlated trace log line. Pure debug n++ no side effects. */
  const _ctLog = (stage, label, extra = {}) => {
    const tr = captureTraceRef.current;
    if (!tr) return;
    const now = Date.now();
    const lines = [
      `[CAPTURE-TRACE-${tr.id}] Stage ${String(stage).padStart(2, "0")} | ${label}`,
      `  ts=${now}  (+${now - tr.t0}ms from T0)`,
      `  captureId=${foodCaptureIdRef.current ?? "null"}`,
      `  traceId=${tr.traceId ?? "none"}`,
      `  pendingShareRef=${pendingSharePromiseRef.current != null}`,
      `  savePromiseRef=${savePromiseRef.current != null}`,
      `  imageType=${imageType}`,
      `  loading=${loading}`,
      `  saveLoading=${saveLoading}`,
    ];
    Object.entries(extra).forEach(([k, v]) =>
      lines.push(`  ${k}=${JSON.stringify(v)}`),
    );
    console.log(lines.join("\n"));
    // Write last-known state to global so useDayAnalyses / NutritionDashboard can emit correlated logs.
    window.__captureTrace = {
      id: tr.id,
      t0: tr.t0,
      traceId: tr.traceId,
      lastStage: stage,
      captureId: foodCaptureIdRef.current,
      pendingShareRef: pendingSharePromiseRef.current != null,
      savePromiseRef: savePromiseRef.current != null,
    };
  };
  // -------------------------------------------------------------------------

  // Ref for leaderboards to trigger manual refresh
  const leaderboardRef = useRef(null);
  const wellnessLeaderboardRef = useRef(null);

  // Help instructions visibility state
  const [showHowToUse, setShowHowToUse] = useState(false);

  // -------------------------------------------------------------------------
  // NATIVE CAMERA LAUNCH FLOW (event-driven, no time-based guards)
  //
  // Lifecycle this code orchestrates:
  //   splash ? launch overlay ? camera UI ? photo ? share ? home
  //
  // Three discrete events drive every state transition:
  //   1. CAMERA_CONDITIONS_MET n++ user, permissionsReady, isUserActive, and
  //      ImageUpload mounted (fileInputRef.current.openCamera defined).
  //   2. CAMERA_OPENED n++ ImageUpload fires onCameraStateChange('opened') the
  //      instant Camera.getPhoto is invoked ? native camera UI takes the
  //      screen. THIS is when we dismiss the launch overlay (zero flash).
  //   3. CAMERA_CLOSED n++ onCameraStateChange('closed', {hadResult}) fires
  //      when the user takes a photo OR cancels. We use this to suppress the
  //      false-positive appStateChange that always follows.
  //
  // Cancel-loop fix: when the camera is on screen the OS sends
  // appStateChange({isActive:false}) ? user cancels ? appStateChange({isActive:true}).
  // The resume listener used to interpret that "isActive:true" as a fresh
  // wake-up and re-open the camera. Now the resume listener checks
  // fileInputRef.current?.isCameraActive() AND a one-shot
  // _justClosedCameraRef flag set in onCameraStateChange('closed'), so it
  // correctly ignores its own camera-driven state transitions.
  // -------------------------------------------------------------------------
  // Ref that always reflects whether the home screen is currently visible.
  // Used by the app-resume listener to avoid stale closure over state.
  // NOTE: excludes showCompleteProfile n++ the profile gate overlays the home
  // screen, so auto-camera-open must not fire while it is visible.
  // Updated: removed imagePreview/selectedImage checks to allow camera open
  // even when returning to app during/after analysis (user expectation).
  const _homeScreenActiveRef = useRef(false);
  useEffect(() => {
    _homeScreenActiveRef.current =
      !!user && !authLoading && !onboardingBlocking && !activeOverlayPage;
  }, [user, authLoading, onboardingBlocking, activeOverlayPage]);

  const _userIdRef = useRef(null); // mirrors user?.id

  // Keep userId ref in sync so mount-only resume listeners read live values.
  useEffect(() => {
    _userIdRef.current =
      user?.id || user?.UserId || Session.getDbUserId() || null;
  }, [user]);

  // Phone users without an account email: name gate only (email is Profile KYC).
  useEffect(() => {
    if (!user) return;
    if (!isOtpVerified) return;
    const email =
      (user.email && user.email.trim()) ||
      (user.Email && String(user.Email).trim());
    if (email) return;

    // Name already saved this session — never bounce back to Welcome from a stale fetch.
    // Do not force-hide Name here: onComplete keeps it up until sponsor/OTP is ready.
    if (identityConfirmedRef.current) {
      setIdentityResolved(true);
      return;
    }

    const uid = user.id || user.UserId || user.userId || Session.getDbUserId();
    const phone = user.phoneNumber || user.PhoneNumber || user.phone || null;
    let cancelled = false;
    const fetchGen = ++identityFetchGenRef.current;

    (async () => {
      if (!uid) {
        const sessionName = String(
          user.userName || user.UserName || user.username || user.name || "",
        ).trim();
        if (hasValidProfileName(sessionName, { phoneNumber: phone })) {
          identityConfirmedRef.current = true;
          setShowOnboardingIdentity(false);
          setIdentityResolved(true);
        } else {
          setShowOnboardingIdentity(true);
        }
        return;
      }

      const result = await fetchProfileCompletion({
        apiBaseUrl,
        userId: uid,
      });
      if (cancelled || fetchGen !== identityFetchGenRef.current) return;
      if (identityConfirmedRef.current) {
        setIdentityResolved(true);
        return;
      }

      const identityOk = result.identityComplete === true;
      if (identityOk) {
        identityConfirmedRef.current = true;
        setShowOnboardingIdentity(false);
        setIdentityResolved(true);
        if (result.status === "complete") {
          setShowCompleteProfile(false);
          profileCompletedRef.current = true;
          // Field collection owns Community Position and the photo gate.
          if (
            isFlagEnabled("ff.field-collection") &&
            fieldCollectionLiveRef.current
          ) {
            transformationPhotosGateRef.current = false;
            setShowOnboardingTransformationPhotos(false);
            return;
          }
          const photosDecision = resolveTransformationPhotosGate({
            confirmedThisSession: transformationPhotosConfirmedRef.current,
            profile: result.data,
            fetchFailed: false,
          });
          if (photosDecision === "show") {
            transformationPhotosGateRef.current = true;
            setShowOnboardingTransformationPhotos(true);
          }
        }
        return;
      }

      // Do not steal sponsor / OTP / remaining-profile screens with a stale needsName.
      if (
        showSetupWizard ||
        showValidateOTP ||
        showCompleteProfile ||
        showOnboardingTransformationPhotos ||
        transformationPhotosGateRef.current
      ) {
        setIdentityResolved(true);
        return;
      }

      setShowOnboardingIdentity(true);
      setShowCompleteProfile(false);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: fire on user/auth change
  }, [user?.id, user?.email, isOtpVerified, apiBaseUrl]);

  // Force-close Profile only for visible onboarding wizards — not soft resolve flaps
  // (those used to set showProfilePage then immediately clear it → "stuck on Home").
  useEffect(() => {
    if (!onboardingHardBlocking) return;
    setShowProfilePage(false);
    setShowDashboard(false);
    setActiveOverlayPage(null);
    setShowNewUserProfileModal(false);
  }, [onboardingHardBlocking]);

  // Recover stuck onboarding when Complete Profile + Transformation Photos are both
  // flagged (neither overlay mounts; hard-block swallows Profile taps).
  useEffect(() => {
    if (!(showCompleteProfile && showOnboardingTransformationPhotos)) return;
    if (transformationPhotosGateRef.current) {
      setShowCompleteProfile(false);
    } else {
      setShowOnboardingTransformationPhotos(false);
    }
  }, [showCompleteProfile, showOnboardingTransformationPhotos]);

  // Physical activity gate: after remaining profile fields (post sponsor OTP).
  useEffect(() => {
    if (
      isFlagEnabled("ff.field-collection") &&
      fieldCollectionLiveRef.current
    ) {
      setShowPhysicalActivitySetup(false);
      setPhysicalActivityResolved(true);
      return undefined;
    }
    if (!user || !isOtpVerified) {
      setPhysicalActivityResolved(false);
      physicalActivityConfirmedRef.current = false;
      return undefined;
    }
    if (
      showOnboardingIdentity ||
      showCompleteProfile ||
      showOnboardingTransformationPhotos ||
      transformationPhotosGateRef.current ||
      profileChecking ||
      showSetupWizard ||
      (showValidateOTP && !isInactiveReactivationFlow)
    ) {
      setPhysicalActivityResolved(false);
      setShowPhysicalActivitySetup(false);
      return undefined;
    }
    if (!profileCompletedRef.current) {
      setPhysicalActivityResolved(false);
      setShowPhysicalActivitySetup(false);
      return undefined;
    }
    const email = (user.email && user.email.trim()) || Session.getUserEmail();
    const uid =
      user.id || user.UserId || user.userId || Session.getDbUserId() || null;
    if (!email && !uid) {
      setPhysicalActivityResolved(true);
      setShowPhysicalActivitySetup(false);
      return undefined;
    }

    if (physicalActivityConfirmedRef.current) {
      setShowPhysicalActivitySetup(false);
      setPhysicalActivityResolved(true);
      return undefined;
    }

    let cancelled = false;
    // Do not flip resolved→false during re-fetch — that made navigateTo ignore taps.
    (async () => {
      try {
        const { data } = await fetchProfile(
          email ? { email } : { userId: uid },
        );
        if (cancelled) return;
        const decision = resolvePhysicalActivityGate({
          confirmedThisSession: physicalActivityConfirmedRef.current,
          profile: data,
          fetchFailed: false,
        });
        if (decision === "show") {
          setShowPhysicalActivitySetup(true);
        } else if (decision === "hide") {
          if (data?.physicalActivityLevel) {
            physicalActivityConfirmedRef.current = true;
          }
          setShowPhysicalActivitySetup(false);
        }
      } catch {
        if (cancelled) return;
        const decision = resolvePhysicalActivityGate({
          confirmedThisSession: physicalActivityConfirmedRef.current,
          profile: null,
          fetchFailed: true,
        });
        if (decision === "hide") {
          setShowPhysicalActivitySetup(false);
        }
      } finally {
        if (!cancelled) setPhysicalActivityResolved(true);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: after profile + sponsor gates
  }, [
    user?.id,
    user?.email,
    isOtpVerified,
    showOnboardingIdentity,
    showCompleteProfile,
    showOnboardingTransformationPhotos,
    profileChecking,
    showSetupWizard,
    showValidateOTP,
    isInactiveReactivationFlow,
    fieldCollectionLive,
  ]);

  // Tracks whether CompleteProfilePage is currently mounted. Used by the
  // foreground-resume listener below to skip checkProfileCompletion while
  // the user is actively filling out the form. Without this guard, returning
  // from camera/gallery fires checkProfileCompletion ? profileChecking=true
  // ? LoadingSpinner replaces the page ? form unmounts ? all input is lost.
  const _profileGateActiveRef = useRef(false);
  useEffect(() => {
    _profileGateActiveRef.current =
      showCompleteProfile ||
      showOnboardingIdentity ||
      showOnboardingTransformationPhotos;
  }, [
    showCompleteProfile,
    showOnboardingIdentity,
    showOnboardingTransformationPhotos,
  ]);

  // Tracks whether user has completed their first share (any image type).
  // Foreground-resume camera auto-open is DISABLED until this is true,
  // matching Snapchat: camera opens once on launch, but if you close it
  // without sharing, you stay on the feed.
  const _hasCompletedFirstShareRef = useRef(false);

  // True while the native Camera.getPhoto dialog is on screen. Set by
  // onCameraStateChange. Used by the resume listener to ignore the
  // appStateChange flap that always accompanies a camera open/close cycle.
  const _cameraInFlightRef = useRef(false);

  // One-shot flag: set true on CAMERA_CLOSED, cleared after the next
  // appStateChange({isActive:true}) event is consumed. Belt-and-braces
  // alongside _cameraInFlightRef because the OS sometimes fires isActive:true
  // a few ms AFTER the camera promise resolves and we have already cleared
  // _cameraInFlightRef.
  const _justClosedCameraRef = useRef(false);

  // True once the login-camera path has fired openCamera() in this session,
  // so the login-camera effect never fires twice.
  const _hasFiredCameraOnLoginRef = useRef(false);

  // Deep-link guard: once a /share URL opens the app, suppress automatic
  // camera opening for this session so shared-card routing wins deterministically.
  const _suppressAutoCameraOnDeepLinkRef = useRef(false);

  // Early app-link events can arrive before the full deep-link resolver effect
  // is mounted (it waits for user/apiBaseUrl). Buffer the URL so it can be
  // replayed once the resolver is ready.
  const _pendingDeepLinkUrlRef = useRef(null);

  // Callback passed to <ImageUpload onCameraStateChange={...}>. This is the
  // SINGLE source of truth for "the native camera UI is on/off the screen".
  const handleCameraStateChange = useCallback((state, meta) => {
    if (state === "opened") {
      _cameraInFlightRef.current = true;
      _justClosedCameraRef.current = false;
      // Pause Home visibility refetches so they do not starve POST /captures.
      setCaptureFlowBusy(true);
      // DO NOT dismiss the launch overlay here.
      //
      // 'opened' fires synchronously, BEFORE Camera.getPhoto has had a chance
      // to display the native camera dialog. Calling setShowLaunchOverlay(false)
      // here causes a React re-render that briefly shows the home screen in the
      // gap between the overlay disappearing and the native camera appearing
      // ? visible as a 1-3 frame "home screen flash" on every cold start.
      //
      // The native camera dialog is rendered above the WebView layer anyway,
      // so the overlay is invisible while the camera is open n++ keeping it
      // mounted costs nothing. It is dismissed on 'closed' (below) so the
      // home screen only ever appears AFTER the camera has already gone.
    } else if (state === "closed") {
      _cameraInFlightRef.current = false;
      _justClosedCameraRef.current = true;
      // Cancelled picker — release the gate. Successful pick stays busy until
      // handleImageSelect finishes Phase 1 (captureId ready / Manual Log unlock).
      if (!meta?.hadResult) {
        setCaptureFlowBusy(false);
      }
      // Camera is gone n++ now it is safe to reveal the home screen.
      setShowLaunchOverlay(false);
    }
  }, []);

  // App resume listener: opens camera on foreground resume. Guards prevent
  // cancel loops and enforce product rules:
  //  - _cameraInFlightRef: skip if native camera is currently open
  //  - _justClosedCameraRef: skip if camera just closed (cancel)
  //  - _launchUrlCheckedRef: skip if share-link check still pending
  //  - _homeScreenActiveRef: skip if not on home screen
  //  - _hasCompletedFirstShareRef: skip until user completes their first share
  //     (Snapchat rule: camera opens once on launch; close without sharing ? stay on feed)
  //  - _suppressAutoCameraOnDeepLinkRef: skip when app launched via /share deep link
  //  - wv.autoCameraOnResume: user-controlled localStorage preference
  //     (Settings ? Auto Camera toggle; default OFF for all users via one-time migration)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let handle = null;
    let cancelled = false;

    nativeLifecycle
      .addAppStateListener(({ isActive }) => {
        if (!isActive || cancelled) return;

        // Guard 1: skip if native camera is already open
        if (_cameraInFlightRef.current) return;
        // Guard 2: skip if camera just closed (prevents cancel ? resume ? re-open loop)
        if (_justClosedCameraRef.current) {
          _justClosedCameraRef.current = false;
          return;
        }
        // Guard 3: skip until share-link cold-start check has resolved
        if (!_launchUrlCheckedRef.current) return;
        // Guard 4: skip unless home screen is the active surface
        if (!_homeScreenActiveRef.current) return;
        // Guard 4b: skip while Classify photo is pending (log + share required)
        if (Session.getPendingClassifyCapture()?.captureId) return;
        // Guard 5: skip if ImageUpload is not yet mounted
        if (!fileInputRef.current?.openCamera) return;
        // Guard 6: skip for the entire session when launched via /share deep link
        if (_suppressAutoCameraOnDeepLinkRef.current) return;
        // Guard 7: skip until user has completed their first share
        //   Matches Snapchat behaviour: camera opens once on launch; if closed
        //   without sharing, the user stays on the feed until they actively share.
        if (!_hasCompletedFirstShareRef.current) return;
        // Guard 8: respect user preference (Header ? Auto Camera toggle; default OFF for all users)
        if (!isAutoCameraOnResumeEnabled()) return;
        // Guard 9: skip if analysis results are currently visible
        if (
          nutritionDataRef.current ||
          weightResultRef.current ||
          educationResultRef.current ||
          watchResultRef.current
        ) {
          debugLog(
            "?? [Resume] Skipping camera auto-open: analysis results visible",
          );
          return;
        }

        // All guards passed — open camera (silent if Camera already denied)
        debugLog("?? [Resume] Opening camera after app resume");
        fileInputRef.current.openCamera({ userInitiated: false });
      })
      .then((h) => {
        if (cancelled) {
          h?.remove?.();
        } else {
          handle = h;
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      try {
        handle?.remove?.();
      } catch {
        /* ignore */
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- intentionally mount-only

  // --- SHARE-LINK COLD-START GUARD ----------------------------------------
  // Root cause: `permissionsReady` and `isUserActive` start as `true` for
  // returning users (from localStorage). As soon as Firebase restores `user`
  // from cache the camera effect fires its RAF n++ well before our previous
  // async `getLaunchUrl().then(...)` could set the flag.
  //
  // Fix: two-part guarantee:
  //  A. `_launchUrlCheckedRef` n++ the camera RAF will NOT fire openCamera until
  //     this is `true`. It is set true as soon as getLaunchUrl() resolves OR
  //     after 150ms (timeout fallback so a hung bridge never blocks forever).
  //  B. An early `appUrlOpen` listener n++ belt-and-suspenders for devices where
  //     getLaunchUrl() returns null even on a share-link cold start (known
  //     Capacitor/Android App Links issue on some OEM ROMs).
  const _launchUrlCheckedRef = useRef(!Capacitor.isNativePlatform()); // web = already done
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const isShareUrl = (url) => {
      if (!url || typeof url !== "string") return false;
      // Accept both legacy UUID links and new short-code links.
      return /(?:^wellnessvalley:\/\/share\/)|(?:\/share(?:\/|$))/i.test(url);
    };
    // Part B n++ early appUrlOpen listener. Fires on cold starts where the OS
    // delivers the intent URL via the event bridge rather than getLaunchUrl().
    let earlyHandle = null;
    nativeLifecycle
      .addAppUrlOpenListener((event) => {
        if (isShareUrl(event?.url)) {
          _hasFiredCameraOnLoginRef.current = true;
          _suppressAutoCameraOnDeepLinkRef.current = true;
          _pendingDeepLinkUrlRef.current = event?.url || null;
        }
        _launchUrlCheckedRef.current = true;
      })
      .then((h) => {
        earlyHandle = h;
      })
      .catch(() => {});

    // Part A n++ timeout ensures the camera is never blocked forever.
    const fallbackTimer = setTimeout(() => {
      _launchUrlCheckedRef.current = true;
    }, 150);

    // getLaunchUrl() is the primary check for cold-start intent URLs.
    nativeLifecycle
      .getLaunchUrl()
      .then((url) => {
        clearTimeout(fallbackTimer);
        if (isShareUrl(url)) {
          _hasFiredCameraOnLoginRef.current = true;
          _suppressAutoCameraOnDeepLinkRef.current = true;
          _pendingDeepLinkUrlRef.current = url;
        }
        _launchUrlCheckedRef.current = true;
      })
      .catch(() => {
        clearTimeout(fallbackTimer);
        _launchUrlCheckedRef.current = true;
      });

    return () => {
      clearTimeout(fallbackTimer);
      earlyHandle?.remove?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- intentionally mount-only

  // Auto-open camera once per session when the user first arrives at the
  // home screen on a native device. Conditions:
  //   1. user authenticated AND active
  //   2. permissionsReady (camera + push + geolocation dialogs resolved)
  //   3. ImageUpload mounted (fileInputRef.current.openCamera defined)
  //   4. wv.autoCameraOnResume preference enabled (Profile → Settings)
  // We poll fileInputRef on every render via a microtask-style retry loop,
  // re-running whenever any input dep changes. Cancellation is handled by
  // the cleanup function so a stale closure can never fire openCamera.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (!user || !permissionsReady || !isUserActive) return;
    if (_hasFiredCameraOnLoginRef.current) return;
    if (_suppressAutoCameraOnDeepLinkRef.current) return;
    // Pending Classify photo — restore that screen; do not auto-open camera.
    if (Session.getPendingClassifyCapture()?.captureId) {
      setShowLaunchOverlay(false);
      return;
    }
    // Wait until onboarding is fully done:
    // profile → physical activity → coach selection → coach OTP → then camera.
    if (onboardingBlocking) return;

    // Respect Profile → Auto Camera toggle for cold start / reopen as well
    // as foreground resume (resume listener has the same check as Guard 8).
    // Without this, turning Auto Camera OFF still opened the camera on every
    // app launch because only the resume path consulted the preference.
    if (!isAutoCameraOnResumeEnabled()) {
      _hasFiredCameraOnLoginRef.current = true;
      setShowLaunchOverlay(false);
      return;
    }

    let cancelled = false;
    const tryOpen = () => {
      if (cancelled || _hasFiredCameraOnLoginRef.current) return;
      if (Session.getPendingClassifyCapture()?.captureId) {
        setShowLaunchOverlay(false);
        return;
      }
      // Wait until the launch-URL check has completed (prevents opening the
      // camera on share-link cold starts where getLaunchUrl() or appUrlOpen
      // hasn't resolved yet). Re-queues the RAF n++ adds at most ~16ms per
      // frame and resolves within 150ms worst case.
      if (!_launchUrlCheckedRef.current) {
        requestAnimationFrame(tryOpen);
        return;
      }
      // Re-check preference in case the user toggled it while we were waiting
      // for ImageUpload / launch-URL readiness.
      if (!isAutoCameraOnResumeEnabled()) {
        _hasFiredCameraOnLoginRef.current = true;
        setShowLaunchOverlay(false);
        return;
      }
      const api = fileInputRef.current;
      if (api?.openCamera) {
        _hasFiredCameraOnLoginRef.current = true;
        // Auto-open only if Camera already granted (see ImageUpload).
        // Opening getPhoto while permission is still prompt/denied can leave a
        // black native camera screen on iOS. Dismiss cover immediately so Home
        // is never trapped behind a blank WebView if openCamera no-ops.
        setShowLaunchOverlay(false);
        api.openCamera({ userInitiated: false });
        return;
      }
      // ImageUpload not yet mounted n++ try again next animation frame.
      // No upper bound: this effect's deps will re-run when conditions change.
      requestAnimationFrame(tryOpen);
    };
    requestAnimationFrame(tryOpen);
    return () => {
      cancelled = true;
    };
  }, [
    user,
    permissionsReady,
    isUserActive,
    onboardingBlocking,
    _launchUrlCheckedRef,
  ]);

  // Dismiss launch overlay on non-camera paths (signed out, fresh-sign-in
  // setup wizard, profile-completion gate). The camera path dismisses the
  // overlay via handleCameraStateChange('opened').
  useEffect(() => {
    if (!showLaunchOverlay) return;
    if (!Capacitor.isNativePlatform()) {
      setShowLaunchOverlay(false);
      return;
    }
    if (authLoading) return; // still settling n++ wait
    if (Session.getPendingClassifyCapture()?.captureId || showManualEntry) {
      setShowLaunchOverlay(false);
      return;
    }
    if (!user) {
      setShowLaunchOverlay(false);
      return;
    } // signed out
    if (onboardingBlocking) {
      setShowLaunchOverlay(false);
      return;
    } // onboarding bridge / wizards
    if (!isUserActive) {
      setShowLaunchOverlay(false);
      return;
    } // inactive account
    const freshSignIn = sessionStorage.getItem("freshGoogleSignIn") === "true";
    if (freshSignIn) {
      setShowLaunchOverlay(false);
      return;
    } // setup wizard
  }, [
    showLaunchOverlay,
    authLoading,
    user,
    onboardingBlocking,
    isUserActive,
    showManualEntry,
  ]);

  // Android 8 can fail to open the camera. Without this, the white launch
  // cover stays up and the phone never reaches Login or Home.
  useEffect(() => {
    if (!showLaunchOverlay) return undefined;
    const timer = setTimeout(() => setShowLaunchOverlay(false), 2500);
    return () => clearTimeout(timer);
  }, [showLaunchOverlay]);

  // Returning from battery details must not leave the logo on top of Home.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let handle = null;
    let cancelled = false;
    nativeLifecycle
      .addAppStateListener(({ isActive }) => {
        if (!isActive || cancelled) return;
        setShowLaunchOverlay(false);
      })
      .then((h) => {
        if (cancelled) h?.remove?.();
        else handle = h;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      try {
        handle?.remove?.();
      } catch {
        /* ignore */
      }
    };
  }, []);

  // Deep-link handler: open the app via Android App Link
  // (https://<host>/share/<id>) or the custom scheme
  // (wellnessvalley://share/<id>) ? resolve the share identifier against the
  // backend, then jump straight to Dashboard ? Nutrition for that owner /
  // date. Permission errors and missing/expired shares surface as toasts.
  useEffect(() => {
    if (!user || !apiBaseUrl) return;

    let cancelled = false;
    let handle = null;
    const seenTokens = new Set(); // guard against duplicate fires

    const SHARE_ID_RE =
      "([A-Za-z0-9]{6,10}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
    const SHARE_PATH_RE = new RegExp(`/share/${SHARE_ID_RE}(?:[/?#]|$)`, "i");

    const extractToken = (rawUrl) => {
      if (!rawUrl || typeof rawUrl !== "string") return null;
      // Custom scheme: wellnessvalley://share/<id>
      const customMatch = rawUrl.match(
        new RegExp(`^wellnessvalley://share/${SHARE_ID_RE}(?:[/?#]|$)`, "i"),
      );
      if (customMatch) return customMatch[1];
      // https path: /share/<id>
      const httpsMatch = rawUrl.match(SHARE_PATH_RE);
      return httpsMatch ? httpsMatch[1] : null;
    };

    const handleUrl = async (rawUrl) => {
      const token = extractToken(rawUrl);
      if (!token || seenTokens.has(token)) return;
      _suppressAutoCameraOnDeepLinkRef.current = true;
      seenTokens.add(token);

      try {
        const resp = await fetch(
          `${apiBaseUrl}/api/background-analysis/captures/resolve?token=${encodeURIComponent(
            token,
          )}&viewerUserId=${encodeURIComponent(user.id)}`,
          { method: "GET", headers: { "Content-Type": "application/json" } },
        );
        const body = await resp.json().catch(() => ({}));
        if (cancelled) return;

        if (!resp.ok || !body?.ok) {
          const code = body?.error?.code;
          if (code === "FORBIDDEN") {
            showToast("You don't have access to this meal");
          } else if (code === "EXPIRED" || code === "NOT_FOUND") {
            showToast("This shared meal is no longer available");
          } else {
            showToast("Could not open shared meal");
          }
          return;
        }

        const data = body.data || {};

        // Open the Dashboard (Diary) and seed the owner / date / tab context.
        // Used for EVERY resolved capture n++ food, weight, education,
        // smartwatch, unknown, and pending n++ so a deep link ALWAYS lands on
        // the diary with the relevant card instead of the home screen.
        const applyDashboardContext = (d, { seedMealId = true } = {}) => {
          if (d.isSelf) {
            setDashboardInitialSelectedMember(null);
          } else {
            // Shape MUST match team/services/teamSearchService.toSelectedUser n++
            // hooks like resolveDashboardUserId read `id` (not `userId`).
            const memberName = d.ownerUserName || "Customer";
            setDashboardInitialSelectedMember({
              id: d.ownerUserId,
              userId: d.ownerUserId,
              name: memberName,
              userName: memberName,
              email: "",
              role: "user",
              isSelf: false,
            });
          }
          setDashboardInitialDate(d.mealDate || null);
          // While `pending`, no domain row exists yet n++ resolve returns the
          // captureId as a placeholder that no feed can match. Seed null so the
          // per-feed deep-link opener doesn't latch onto a bogus id; the real
          // id is seeded once the capture is classified (see pollPending).
          setDashboardInitialMealId(seedMealId ? d.mealId || null : null);
          // Route to the tab that matches the shared image type. When the
          // single-page Diary flag is ON the tab is cosmetic (all feeds render
          // stacked); when OFF it selects the correct legacy tab.
          setDashboardInitialTab(tabForImageType(d.imageType));
          startTransition(() => setShowDashboard(true));
        };

        // `pending` = capture row exists but AI classification has not finished.
        // Legacy rows with no ImageType are treated as already-terminal ('food').
        const isPending = data.imageType === "pending";

        // Open the diary immediately. While pending the feeds show their own
        // loading / empty state; the correct card appears once classified.
        applyDashboardContext(data, { seedMealId: !isPending });

        // PR-E / ADR-0003: an `unknown` capture also opens the dedicated image
        // viewer (Retry / Edit) on top of the diary. Gated on ff.diary-feed so
        // legacy behaviour is preserved while the flag is OFF.
        if (data.imageType === "unknown" && isFlagEnabled("ff.diary-feed")) {
          try {
            const share = await fetchUnknownShare({
              token,
              viewerUserId: user.id,
            });
            if (cancelled) return;
            setUnknownShareView({
              open: true,
              captureId: share.captureId,
              imageBase64: share.imageBase64,
              imageUrl: share.r2Url || null,
              createdAt: share.createdAt ?? null,
              canMutate: !!share.canMutate,
              retrying: false,
              error: null,
            });
          } catch (e) {
            if (!cancelled)
              showToast("This shared photo is no longer available");
          }
          return;
        }

        // Pending capture: poll the resolve endpoint until the capture is
        // classified, then re-route to the exact card and refresh the feeds so
        // it appears WITHOUT the user reloading the page.
        if (isPending) {
          let attempts = 0;
          const MAX_ATTEMPTS = 15; // ~150s at DIARY_ANALYZING_POLL_MS spacing
          const INTERVAL_MS = DIARY_ANALYZING_POLL_MS;
          const pollPending = async () => {
            if (cancelled) return;
            attempts += 1;
            try {
              const pr = await fetch(
                `${apiBaseUrl}/api/background-analysis/captures/resolve?token=${encodeURIComponent(
                  token,
                )}&viewerUserId=${encodeURIComponent(user.id)}`,
                {
                  method: "GET",
                  headers: { "Content-Type": "application/json" },
                },
              );
              const pb = await pr.json().catch(() => ({}));
              if (cancelled) return;
              const pd = pb?.data;
              if (
                pr.ok &&
                pb?.ok &&
                pd &&
                pd.imageType &&
                pd.imageType !== "pending"
              ) {
                // Classified n++ route to the real card and refresh the feeds.
                applyDashboardContext(pd);
                triggerNutritionRefresh({
                  immediate: true,
                  source: "deep-link-pending",
                });
                return;
              }
            } catch {
              // Transient network error n++ keep polling until the cap is hit.
            }
            if (!cancelled && attempts < MAX_ATTEMPTS) {
              setTimeout(pollPending, INTERVAL_MS);
            }
          };
          setTimeout(pollPending, INTERVAL_MS);
        }
      } catch (err) {
        if (!cancelled) showToast("Could not open shared meal");
      }
    };

    // Register listener for foreground deep-links
    nativeLifecycle
      .addAppUrlOpenListener((event) => {
        if (event?.url) _pendingDeepLinkUrlRef.current = event.url;
        handleUrl(event?.url);
      })
      .then((h) => {
        handle = h;
        if (cancelled) handle?.remove?.();
      })
      .catch(() => {});

    // Cold-start: the OS may have already delivered the launch URL before
    // this effect mounted. Inspect it once on first run.
    nativeLifecycle.getLaunchUrl().then((url) => {
      if (!cancelled && url) handleUrl(url);
    });

    // Replay any share URL captured by the early cold-start guard.
    const pendingUrl = _pendingDeepLinkUrlRef.current;
    if (!cancelled && pendingUrl) {
      _pendingDeepLinkUrlRef.current = null;
      handleUrl(pendingUrl);
    }

    return () => {
      cancelled = true;
      handle?.remove?.();
    };
  }, [user, apiBaseUrl]);

  // Weight analysis share state
  const [isWeightSharing, setIsWeightSharing] = useState(false);

  // ---------- Helpers for BgNutrition fast-path + ack -----------------

  // // Make a compact, user-friendly title from foods[]
  // const titleFromFoods = (foods = []) => {
  //   const list = Array.isArray(foods) ? foods : [];
  //   const count = list.length;
  //   if (count === 0) return 'Food';
  //   const safe = (v) => (v?.toString?.() || '').trim();
  //   const first = safe(list[0]?.name) || 'Food';
  //   if (count === 1) return first;
  //   if (count === 2) {
  //     const second = safe(list[1]?.name) || 'another item';
  //     return `${first} & ${second}`;
  //   }
  //   return `${first} + ${count - 1} more`;
  // };

  // const loadCachedBgPopup = () => {
  //   try {
  //     const raw = localStorage.getItem('wellnessBuddy_cachedBgPopup');
  //     if (!raw) return null;
  //     const cached = JSON.parse(raw);
  //     if (!cached?.analysisId) return null;
  //     const ackId = localStorage.getItem('wellnessBuddy_lastBgNutritionId');
  //     if (ackId && String(ackId) === String(cached.analysisId)) return null;

  //     // Optional TTL (6h) to avoid very old resurfacing
  //     const MAX_AGE_MS = 1000 * 60 * 60 * 6;
  //     if (cached.cachedAt && Date.now() - cached.cachedAt > MAX_AGE_MS) {
  //       localStorage.removeItem('wellnessBuddy_cachedBgPopup');
  //       return null;
  //     }
  //     return cached;
  //   } catch {
  //     return null;
  //   }
  // };

  // const persistBgCache = (popup) => {
  //   try {
  //     localStorage.setItem(
  //       'wellnessBuddy_cachedBgPopup',
  //       JSON.stringify({ ...popup, cachedAt: Date.now() })
  //     );
  //   } catch {}
  // };

  // const clearBgCache = () => {
  //   try { localStorage.removeItem('wellnessBuddy_cachedBgPopup'); } catch {}
  // };

  // const ackBgPopup = (analysisId) => {
  //   try {
  //     if (analysisId != null) {
  //       localStorage.setItem('wellnessBuddy_lastBgNutritionId', String(analysisId));
  //     }
  // clearBgCache(); // ensure it won?t repaint on refresh
  // } catch {}
  // };

  // --------------------------------------------------------------------

  // Toast state for back button exit message
  const [toast, setToast] = useState({ message: "", visible: false });

  // Show toast message
  const showToast = (message) => {
    setToast({ message, visible: true });
    setTimeout(() => setToast({ message: "", visible: false }), 2000);
  };

  // ?? Keyboard shortcut for closing correction modal (ESC key on web)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && showCorrectionModal) {
        setShowCorrectionModal(false);
      }
    };

    if (showCorrectionModal) {
      window.addEventListener("keydown", handleKeyDown);
      // Prevent body scroll when modal is open (web only)
      document.body.style.overflow = "hidden";
    }

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "unset";
    };
  }, [showCorrectionModal]);

  // ? CRITICAL FIX: Force splash screen dismissal on app load

  // ? Auth loading timeout ? force dismiss loading screen after 5 seconds
  useEffect(() => {
    const authTimeout = setTimeout(() => {
      setAuthLoading(false);
    }, 5000);
    return () => clearTimeout(authTimeout);
  }, []);

  // The logo bridge has no other exit if a status check dies while battery
  // settings is open. Leave it after 8 seconds so Home or Login can show.
  const [authBridgeExpired, setAuthBridgeExpired] = useState(false);
  useEffect(() => {
    if (user) {
      setAuthBridgeExpired(false);
      return undefined;
    }
    if (!postAuthBridge && !authLoading && !(isOtpVerified && !user))
      return undefined;
    const timer = setTimeout(() => setAuthBridgeExpired(true), 8000);
    return () => clearTimeout(timer);
  }, [user, postAuthBridge, authLoading, isOtpVerified]);

  // ? NATIVE LIFECYCLE PHASE (May 2026): SplashScreen dismissal delegated to
  // shared/services/nativeLifecycle. Timing (500ms), error-swallowing, and
  // native-only gating are preserved exactly inside the service.
  useEffect(() => nativeLifecycle.scheduleSplashHide(500), []);

  // Restore showDashboard from localStorage using startTransition � avoids suspending lazy <Dashboard> on mount.
  // Also push a history entry so the browser back button can return to Home
  // from a cold-start-restored Dashboard (without this the forward button is
  // immediately disabled and no popstate fires on the first back press).
  useEffect(() => {
    const page = Session.getCurrentPage();
    if (
      page === "dashboard" ||
      page === "nutrition-dashboard" ||
      page === "weight-tracking" ||
      page === "weight-insights"
    ) {
      startTransition(() => {
        setShowDashboard(true);
        setActiveOverlayPage("dashboard");
      });
      // The popstate effect's replaceState('main') runs first (declared earlier),
      // so history is [main] at this point. Push 'dashboard' on top so the
      // browser back button pops to 'main' and fires the popstate handler.
      window.history.pushState({ wvPage: "dashboard" }, "");
    }
  }, []);

  // Restore Classify photo after reload / app relaunch until log + share sheet.
  useEffect(() => {
    if (authLoading || forceLoggedOut) return;

    const pending = Session.getPendingClassifyCapture();
    if (!pending?.captureId || !pending?.imageBase64) return;

    let cancelled = false;
    (async () => {
      let userId = pending.userId || user?.id || Session.getDbUserId();
      if (!userId && user) {
        try {
          userId = await getUserId(user);
        } catch (_) {}
      }
      if (!userId || cancelled) return;

      if (!showManualEntry || !manualEntryPayload) {
        pendingClassifyRestoredRef.current = true;
        startTransition(() => {
          setManualEntryPayload({
            captureId: pending.captureId,
            imageBase64: pending.imageBase64,
            userId,
            originalCapturedAt: pending.originalCapturedAt ?? null,
          });
          setShowManualEntry(true);
          setActiveOverlayPage("manual-entry");
        });
        window.history.pushState({ wvPage: "manual-entry" }, "");
      } else if (!manualEntryPayload.userId) {
        setManualEntryPayload((prev) => (prev ? { ...prev, userId } : prev));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, forceLoggedOut, user, showManualEntry, manualEntryPayload]);

  // Sync history when Classify photo was bootstrapped synchronously from storage.
  useEffect(() => {
    if (!showManualEntry || !manualEntryPayload) return;
    if (window.history.state?.wvPage === "manual-entry") return;
    window.history.pushState({ wvPage: "manual-entry" }, "");
  }, [showManualEntry, manualEntryPayload]);

  // Initialize back button handler
  useEffect(() => {
    const goBack = () => {
      // Classify lock — must not leave via hardware back.
      if (activeOverlayPage === "manual-entry" || showManualEntry) {
        showToast("Log and share your photo to continue");
        return true;
      }
      if (!activeOverlayPage) return false;

      // Keep-alive modules: hide only (stay mounted). Exclusive: close flag.
      if (activeOverlayPage === "dashboard") {
        showMainPage();
        return true;
      }
      if (activeOverlayPage === "enrollment") {
        enrollmentHistoryPushedRef.current = false;
        setActiveOverlayPage(null);
        // replaceState — see prior note; avoid popstate re-opening enrollment.
        window.history.replaceState({ wvPage: "main" }, "");
        Session.setCurrentPage("main");
        return true;
      }
      if (activeOverlayPage === "activity-time-report") {
        setShowActivityTimeReport(false);
      } else if (activeOverlayPage === "admin-config-setup") {
        setShowAdminConfigSetup(false);
      } else if (activeOverlayPage === "wellness-score") {
        setShowWellnessScore(false);
      } else if (activeOverlayPage === "profile") {
        setShowProfilePage(false);
      }
      // Keep-alive show* flags stay true so state/scroll survive.
      setActiveOverlayPage(null);
      Session.setCurrentPage("main");
      const currentWvPage = window.history.state?.wvPage;
      if (currentWvPage && currentWvPage !== "main") window.history.back();
      return true;
    };

    initializeBackButton(
      goBack,
      showToast,
      !activeOverlayPage,
      !showDashboard &&
        !showWellnessCounselling &&
        !showUniversityEnrollment &&
        !showNutritionCentersMap &&
        !showActivityReport &&
        !showActivityTimeReport &&
        !showTestimonials &&
        !showCreateEvent &&
        !showPaidFeatures &&
        !showMapBusiness &&
        !showEvents &&
        !showReports &&
        !showAdminConfigSetup &&
        !showManualEntry &&
        !showWellnessScore &&
        !showProfilePage,
    );
    return () => cleanupBackButton();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- showMainPage is useCallback([]) stable; listing it here causes a TDZ crash because it is declared after this effect
  }, [
    activeOverlayPage,
    showManualEntry,
    showDashboard,
    showWellnessCounselling,
    showUniversityEnrollment,
    showNutritionCentersMap,
    showActivityReport,
    showActivityTimeReport,
    showTestimonials,
    showBroadcast,
    showCreateEvent,
    showEvents,
    showReports,
    showAdminConfigSetup,
    showManualEntry,
    showWellnessScore,
    showProfilePage,
  ]);

  const [saveLoading, setSaveLoading] = useState(false);
  const [saveError, setSaveError] = useState(null);

  // Add a ref to track if status check is in progress
  const statusCheckInProgress = useRef(false);

  // Add a ref to track if sign-out is in progress
  const signOutInProgress = useRef(false);
  const handleSignOutRef = useRef(null);
  const revokeDeletedAccountSessionRef = useRef(null);

  // Add a ref to track if image processing is in progress (prevents React StrictMode double-calls)
  const imageProcessingInProgress = useRef(false);
  /** Tracks optimistic classify open so a cancelled POST does not leave orphan captures. */
  const manualEntrySessionRef = useRef({ clientKey: null, abandoned: false });

  // Phase 3d-a: Auth FSM shadow-mode observation refs.
  // The FSM never mutates React state. It only logs transitions and drift.
  // Disabled by default ? enable via `localStorage.setItem('authFsm.shadow', 'true')`
  // or REACT_APP_AUTH_FSM_SHADOW=true. Kill switch overrides everything.
  const authFsmLegacyRef = useRef({});
  const authFsmStartedRef = useRef(false);

  // Check user status (Active/Inactive) using lookup-user-id API
  const checkUserStatus = useCallback(
    async (user, skipInactiveModal = false) => {
      if (!user) {
        return true; // If no user, skip check
      }

      // Skip status check if this is a fresh Google sign-in that's being saved
      const isFreshSignIn =
        sessionStorage.getItem("freshGoogleSignIn") === "true";
      if (isFreshSignIn) {
        return true; // Skip check, allow access - sign-in handler will check after save
      }

      // Prevent multiple simultaneous checks
      if (statusCheckInProgress.current) {
        return true; // Skip if already checking
      }

      try {
        statusCheckInProgress.current = true;

        const userEmail = user.email || user.Email;
        if (!userEmail) {
          const phone = user.phone || user.PhoneNumber || null;
          const cachedId =
            user.id || user.UserId || Session.getDbUserId() || null;
          if (phone || cachedId) {
            const verified = await verifyAccountSession({
              userId: cachedId,
              phone: phone || undefined,
            });
            if (verified.userNotFound) {
              setIsUserActive(false);
              await revokeDeletedAccountSessionRef.current?.();
              return false;
            }
            if (verified.ok && verified.userId) {
              user.id = verified.userId;
              user.UserId = verified.userId;
              Session.setDbUserId(verified.userId);
              // Always apply server role (empty → user). Prevents sticky admin after account switch.
              setUserRole(normalizeAppRole(verified.role));
            }
          }
          return true;
        }

        // Phase 3b: HTTP + response mapping moved into shared/services/auth/userSetup.
        // Fail-open semantics preserved by the helper (network errors ? 'active').
        const { result, role } = await fetchUserStatus({
          apiBaseUrl,
          email: userEmail,
        });

        // Phase 3d-a: Observe in shadow FSM (no behaviour change).
        authFsm.send({ type: authFsm.E.USER_STATUS_RESOLVED, result, role });

        if (result === "userNotFound") {
          setShowUserNotFoundModal(false);
          setIsUserActive(false);
          await revokeDeletedAccountSessionRef.current?.();
          return false;
        }

        if (result === "newUser") {
          // ? New user ? SetupWizard will handle profile collection, no popup needed
          setShowUserNotFoundModal(false);
          setIsUserActive(true);
          // Always apply when lookup returns a role (incl. empty → user). Skip on fail-open.
          if (role !== undefined) setUserRole(normalizeAppRole(role));
          return true;
        }

        if (result === "inactive") {
          // Skip showing modal if we're in the middle of coach OTP flow
          if (!skipInactiveModal) {
            setShowInactiveModal(true);
          }
          setIsUserActive(false);
          return false;
        }

        // result === 'active' (also covers fail-open on network error)
        setShowInactiveModal(false);
        setShowUserNotFoundModal(false);
        setIsUserActive(true);
        // Apply server role when present. Network fail-open omits role — keep current
        // mid-session; logout/resetApp already cleared sticky privilege.
        if (role !== undefined) setUserRole(normalizeAppRole(role));
        return true;
      } finally {
        statusCheckInProgress.current = false;
      }
    },
    [apiBaseUrl],
  );

  // Helper functions for navigation with localStorage persistence
  // Callback to refresh leaderboards after profile updates
  const handleLeaderboardRefresh = useCallback(() => {
    if (leaderboardRef.current) {
      leaderboardRef.current.refresh();
    }
    if (wellnessLeaderboardRef.current) {
      wellnessLeaderboardRef.current.refresh();
    }
  }, []);

  const homeDbUserId = readNumericDbUserId(user);
  useEffect(() => {
    if (homeDbUserId == null) return undefined;
    handleLeaderboardRefresh();
    const retry = setTimeout(() => handleLeaderboardRefresh(), 1800);
    return () => clearTimeout(retry);
  }, [homeDbUserId, handleLeaderboardRefresh, nutritionRefreshKey]);

  const showDashboardPage = useCallback(
    (preferredTab = null) => {
      // Same classify lock as navigateTo — Home Diary used to bypass this and
      // leave the user stuck on Diary once the deferred pending write landed.
      // Also block while captureFlowBusy (Use photo → Manual Entry open gap).
      if (
        Session.isClassifyCaptureNavLocked(showManualEntryRef.current) ||
        isCaptureFlowBusy()
      ) {
        showToast("Log and share your photo to continue");
        return;
      }
      // Guard: prevent duplicate concurrent navigation calls.
      if (navLockRef.current) return;
      navLockRef.current = true;
      try {
        // Fire status check in the background � do NOT await it.
        // Awaiting blocked the Diary nav for ~200-500 ms on every tap, and
        // held navLockRef=true during that window so rapid taps were silently
        // dropped. If the account has become inactive the periodic 60-second
        // check (or the auth-state-change IIFE) will surface the modal shortly;
        // we don't need to gate navigation on it here.
        if (user) {
          checkUserStatus(user)
            .then((isActive) => {
              if (!isActive) {
                // Account became inactive while dashboard was opening � close it.
                setShowDashboard(false);
                setActiveOverlayPage((p) => (p === "dashboard" ? null : p));
              }
            })
            .catch(() => {
              /* fail-open */
            });
        }

        // Clear transient capture/analysis state when switching to dashboard.
        // All setters are unconditional � setState(null) when already null is
        // a no-op in React (Object.is bail-out), so no extra render fires.
        // This also removes nutritionData/imagePreview/etc. from the dep array
        // below, preventing showDashboardPage from being recreated (and the
        // gallery-monitoring effect from re-initialising) on every AI result.
        setNutritionData(null);
        setImagePreview(null);
        setWatchResult(null);
        setEducationResult(null);
        clearWeightState();
        setSelectedImage(null);
        setImageType(null);

        // Stage 16 (final) � Dashboard about to open.
        // Any in-flight food save (savePromiseRef) continues in the background;
        // performNutritionSave calls triggerNutritionRefresh after the DB write
        // so the Dashboard refreshes automatically once the data is committed.
        // Awaiting here caused the Diary nav to appear frozen for up to ~10 s
        // (GPS timeout 5 s + DB write) when the user tapped Diary right after
        // taking a photo.
        _ctLog(16, "showDashboardPage � setShowDashboard(true) about to fire", {
          hadPendingSave: !!savePromiseRef.current,
          preferredTab,
        });

        // Use explicitly requested tab when provided (e.g., profile menu shortcuts).
        // Never infer from imageTypeRef: after food/weight/education analysis the
        // imageType ref still holds the last classification, which would force the
        // Nutrition/Weight/Education tab even when the user explicitly taps Diary.
        // Always defer to null so the Dashboard restores the last-used tab from
        // localStorage � that is the correct behaviour for an explicit navigation.
        if (
          preferredTab === "weight" ||
          preferredTab === "nutrition" ||
          preferredTab === "education" ||
          preferredTab === "diary"
        ) {
          setDashboardInitialTab(preferredTab);
        } else {
          setDashboardInitialTab(null); // Defer to last-used tab (localStorage)
        }
        // Urgent update — navigation flags are now used directly (no useDeferredValue),
        // so this is an immediate render with no deferral possible.
        // No tabVisitKey bump: remounts reset scroll/search; keep-alive preserves state.
        setShowDashboard(true);
        setActiveOverlayPage("dashboard");
        Session.setCurrentPage("dashboard");
        // Push a browser history entry so the native back button can return to home.
        window.history.pushState({ wvPage: "dashboard" }, "");
      } finally {
        navLockRef.current = false;
      }
    },
    // Only stable values in deps: user identity and its status checker.
    // Transient capture state (nutritionData, imagePreview, weightResult, etc.)
    // is now cleared unconditionally and read via refs, so it is NOT a dep.
    // This keeps showDashboardPage stable across AI analysis cycles and
    // prevents the gallery-monitoring effect from re-initialising on every result.
    [user, checkUserStatus],
  );

  // showMainPage is stable across renders (useCallback with no deps) because
  // all state reads inside it use the functional-updater or ref form, and
  // all state setters are stable references from useState/useRef. Wrapping
  // in useCallback prevents Dashboard from receiving a new onBack prop on
  // every render and avoids stale-closure in the Android back-button effect.
  const showMainPage = useCallback(() => {
    // Hide Diary overlay but keep Dashboard mounted (scroll/search survive).
    setActiveOverlayPage(null);
    setDashboardInitialTab(null); // Clear initial tab when going back
    setDashboardInitialSelectedMember(null); // Clear deep-link member context
    setDashboardInitialDate(null); // Clear deep-link date context
    setDashboardInitialMealId(null); // Clear deep-link meal ID

    // Clear weight result, education result, and images when going back to main page
    clearWeightState();
    setEducationResult(null);
    setWatchResult(null);
    setNutritionData(null);
    setImagePreview(null);
    setSelectedImage(null);
    setImageType(null);
    // Clear instant-share state so stale URLs don't carry over to the next capture.
    foodCaptureIdRef.current = null;
    processedImageRef.current = null;
    foodShareImageDataUrlRef.current = null;
    setFoodShareUrl(null);

    // Reset file inputs to allow selecting the same image again
    if (fileInputRef.current && fileInputRef.current.resetInputs) {
      fileInputRef.current.resetInputs();
    }

    Session.setCurrentPage("main");
    // Pop the history entry that was pushed when the user navigated TO this
    // page. Using history.back() instead of pushState({wvPage:'main'}) is
    // critical: pushState would ADD a new 'main' entry on every back
    // navigation, causing the browser back button to drill through N
    // previously-visited pages instead of leaving the app.
    // Guard: only pop if the current entry is a tracked page (not already
    // at 'main' or an unknown external entry).
    const currentWvPage = window.history.state?.wvPage;
    if (currentWvPage && currentWvPage !== "main") {
      window.history.back();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- all setters are stable; refs are not reactive
  }, []);

  // -- Cross-tab navigation helper -------------------------------------------
  // Used by the persistent 5-tab nav bar rendered on every full-page view
  // (Diary, Counselling, Enrollment, Physical Club). Handles:
  //   � first open from Home  ? pushState (adds an entry)
  //   � tab switch from another sub-page ? replaceState (keeps back ? Home clean)
  //   � go Home from sub-page ? history.back() (pops the sub-page entry)
  const navigateTo = useCallback(
    (targetPage) => {
      // Only hard onboarding UI blocks tabs. Soft resolve-flag flaps must not
      // silently ignore icon taps (felt like "touched but nothing happened").
      if (onboardingHardBlockingRef.current && targetPage !== "home") {
        return;
      }
      // Lock while Classify UI is open, pending snapshot exists, or capture
      // upload/open is in flight (covers Use-photo → Manual Entry race).
      if (
        Session.isClassifyCaptureNavLocked(showManualEntryRef.current) ||
        isCaptureFlowBusy()
      ) {
        showToast("Log and share your photo to continue");
        return;
      }

      // DB nav ACL — only for main nav page keys (not profile / admin / wellness-score).
      if (
        isFlagEnabled("ff.nav-page-access") &&
        NAV_PAGE_KEYS.includes(targetPage)
      ) {
        const fallback = resolveNavTargetOrFallback(
          targetPage,
          navAccessPagesRef.current,
        );
        if (fallback != null) {
          if (fallback === targetPage) return;
          targetPage = fallback;
        }
      }

      const currentWvPage = window.history.state?.wvPage;
      const isOnSubPage = currentWvPage && currentWvPage !== "main";

      if (targetPage === "home") {
        // Hide overlays; keep-alive nav modules stay mounted (scroll/filters survive).
        setActiveOverlayPage(null);
        setShowActivityTimeReport(false);
        setShowTestimonials(false);
        setShowEvents(false);
        setShowBroadcast(false);
        setShowCreateEvent(false);
        setShowPaidFeatures(false);
        setShowMapBusiness(false);
        setShowReports(false);
        setShowAdminConfigSetup(false);
        setShowManualEntry(false);
        setManualEntryPayload(null);
        setShowWellnessScore(false);
        setShowProfilePage(false);
        enrollmentHistoryPushedRef.current = false;
        Session.setCurrentPage("main");
        if (isOnSubPage) {
          refreshOnTabFocus();
          window.history.back();
        }
        return;
      }

      if (targetPage === "dashboard") {
        // Clear any pending AI error / photo preview so they don't linger
        // when the user switches to the Diary tab, causing layout glitches.
        setError(null);
        setImagePreview(null);
        lastImageFileRef.current = null;
        // Close exclusive overlays only — do not unmount other keep-alive tabs.
        setShowActivityTimeReport(false);
        setShowAdminConfigSetup(false);
        setShowManualEntry(false);
        setManualEntryPayload(null);
        setShowWellnessScore(false);
        setShowProfilePage(false);
        enrollmentHistoryPushedRef.current = false;
        if (isOnSubPage) {
          // Replace history so back still → Home. No tabVisitKey bump (preserves scroll).
          window.history.replaceState({ wvPage: "dashboard" }, "");
          Session.setCurrentPage("dashboard");
          setShowDashboard(true);
          setActiveOverlayPage("dashboard");
        } else {
          showDashboardPage();
        }
        return;
      }

      // For counselling / enrollment / physical-club / activity-report / etc:
      // Close exclusive overlays only. Keep-alive tabs stay mounted under display:none.
      // Replace history when switching tabs; push when opening from Home.
      setShowActivityTimeReport(false);
      setShowTestimonials(false);
      setShowEvents(false);
      setShowBroadcast(false);
      setShowCreateEvent(false);
      setShowPaidFeatures(false);
      setShowMapBusiness(false);
      setShowReports(false);
      setShowAdminConfigSetup(false);
      setShowManualEntry(false);
      setManualEntryPayload(null);
      setShowWellnessScore(false);
      setShowProfilePage(false);
      enrollmentHistoryPushedRef.current = false;

      const historyPage =
        targetPage === "wellness-score-report"
          ? "reports"
          : targetPage === "wellness-score-setup" ||
              targetPage === "ai-credits-setup" ||
              targetPage === "page-access-setup"
            ? "admin-config-setup"
            : targetPage;
      // Soft refetch keys are for intentional remounts / pull-refresh — not tab switches.
      // Bumping here remounted list state and wiped scroll/search on every tab return.

      if (isOnSubPage) {
        window.history.replaceState({ wvPage: historyPage }, "");
      } else {
        window.history.pushState({ wvPage: historyPage }, "");
      }

      switch (targetPage) {
        case "counselling":
          setShowWellnessCounselling(true);
          setActiveOverlayPage("counselling");
          break;
        case "enrollment":
          enrollmentHistoryPushedRef.current = true;
          setShowUniversityEnrollment(true);
          setActiveOverlayPage("enrollment");
          break;
        case "physical-club":
          setShowNutritionCentersMap(true);
          setActiveOverlayPage("physical-club");
          break;
        case "activity-report":
          // Merged Attendance Report (ActivityReport): education attendance default tab.
          setShowActivityReport(true);
          setActiveOverlayPage("activity-report");
          break;
        case "activity-time-report":
          setShowActivityTimeReport(true);
          setActiveOverlayPage("activity-time-report");
          break;
        case "testimonials":
          setShowTestimonials(true);
          setActiveOverlayPage("testimonials");
          break;
        case "events":
          if (isFlagEnabled("ff.events")) {
            setShowEvents(true);
            setActiveOverlayPage("events");
          }
          break;
        case "broadcast":
          if (isFlagEnabled("ff.broadcast")) {
            setShowBroadcast(true);
            setActiveOverlayPage("broadcast");
          }
          break;
        case "create-event":
          if (isFlagEnabled("ff.create-event")) {
            const canCreate = canAccessNavPage(
              navAccessPagesRef.current,
              "create-event",
            );
            setEventsInitialTab(canCreate ? "create" : "events");
            setShowEvents(true);
            setActiveOverlayPage("events");
          }
          break;
        case "event-check-in":
          if (isFlagEnabled("ff.create-event")) {
            setCreateEventTab("checkin");
            setShowCreateEvent(true);
            setActiveOverlayPage("event-check-in");
          }
          break;
        case "paid-features":
          if (isFlagEnabled("ff.coach-portfolio")) {
            setShowPaidFeatures(true);
            setActiveOverlayPage("paid-features");
          }
          break;
        case "map-business":
          if (isFlagEnabled("ff.gbp-listing")) {
            setShowMapBusiness(true);
            setActiveOverlayPage("map-business");
          }
          break;
        case "reports":
          if (
            isFlagEnabled("ff.reports-module") &&
            canAccessReportsModule(userRole)
          ) {
            setReportsDashboardTab(REPORT_DASHBOARD_TABS.IDEAL_WEIGHT);
            setShowReports(true);
            setActiveOverlayPage("reports");
          }
          break;
        case "wellness-score-report":
          // Legacy history key → Reports Dashboard / Wellness Score tab
          if (
            isFlagEnabled("ff.reports-module") &&
            canAccessReportsModule(userRole)
          ) {
            setReportsDashboardTab(REPORT_DASHBOARD_TABS.WELLNESS_SCORE);
            setShowReports(true);
            setActiveOverlayPage("reports");
          }
          break;
        case "profile":
          setShowProfilePage(true);
          setActiveOverlayPage("profile");
          break;
        case "wellness-score":
          setWellnessScoreSession((n) => n + 1);
          setShowWellnessScore(true);
          setActiveOverlayPage("wellness-score");
          break;
        case "wellness-score-setup":
        case "admin-config-setup":
          if (isAdminLikeRole(userRole)) {
            setAdminConfigTab(ADMIN_CONFIG_TABS.WELLNESS_SCORE);
            setShowAdminConfigSetup(true);
            setActiveOverlayPage("admin-config-setup");
          }
          break;
        case "ai-credits-setup":
          if (isAdminLikeRole(userRole)) {
            setAdminConfigTab(ADMIN_CONFIG_TABS.AI_CONFIG);
            setShowAdminConfigSetup(true);
            setActiveOverlayPage("admin-config-setup");
          }
          break;
        case "page-access-setup":
          if (isAdminLikeRole(userRole)) {
            setAdminConfigTab(ADMIN_CONFIG_TABS.PAGE_ACCESS);
            setShowAdminConfigSetup(true);
            setActiveOverlayPage("admin-config-setup");
          }
          break;
        case "manual-entry":
          startTransition(() => {
            setShowManualEntry(true);
            setActiveOverlayPage("manual-entry");
          });
          break;
        default:
          break;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps -- setters/refs stable; showDashboardPage stable
    },
    [showDashboardPage, userRole, bumpTabVisitKey, refreshOnTabFocus],
  );

  useEffect(() => {
    const openProfile = () => navigateTo("profile");
    window.addEventListener(OPEN_COMMUNITY_POSITION_EVENT, openProfile);
    window.addEventListener(OPEN_PROFILE_INTRO_EVENT, openProfile);
    return () => {
      window.removeEventListener(OPEN_COMMUNITY_POSITION_EVENT, openProfile);
      window.removeEventListener(OPEN_PROFILE_INTRO_EVENT, openProfile);
    };
  }, [navigateTo]);
  // -- Permission flow ------------------------------------------------------
  //
  // App Store 5.1.1(iv): Camera, Photos, and Location never gate the whole app
  // with "Allow Again" / Exit after Deny. Location + Notifications are
  // requested once at startup (system dialog only). Denial → continue to Home.
  // Settings notices appear only when the user uses a feature that needs them.
  // Contacts is NOT requested here — only at Body Parameters save (5.1.2).
  //
  // States
  //   activePermission = null  → no gate (legacy UI kept but unused for soft perms)

  // Guard: prevents advancePermissionFlow from running concurrently.
  // Without this, the appStateChange listener could kick off a second run
  // while a native OS permission dialog is still open in the first run,
  // causing duplicate requests and unpredictable state.
  const _permissionFlowRunningRef = useRef(false);

  /**
   * Walk [location → notifications] once (soft). Denial never blocks Home.
   *
   * Camera/Photos omitted here (requested at Take Photo / Gallery).
   * Contacts omitted: Body Parameters save only (App Store 5.1.2).
   *
   * For every non-granted permission, requestPermission() is called
   * IMMEDIATELY — no pre-dialog, no canRequest gate on the first check.
   *
   * Why skip the initial canRequest check?
   * Capacitor's checkPermissions() maps Android permission state via
   * shouldShowRequestPermissionRationale(). On a fresh install that method
   * returns false (never-asked), which Capacitor maps to 'denied', making
   * canRequest === false. Gating requestPermission on that value would show
   * the blocking dialog before the OS prompt ever fired.
   *
   * The OS itself is the arbiter:
   *   First-time / 'prompt' → OS shows the system dialog.
   *   Permanent denial → OS silently returns 'denied'; no dialog shown.
   *
   * After requestPermission returns we re-check canRequest to decide whether
   * to offer "Allow Again" (still requestable) or just "Exit App" (permanent).
   */
  const advancePermissionFlow = useCallback(async () => {
    // Prevent concurrent runs (e.g. setup effect + appStateChange firing together).
    if (_permissionFlowRunningRef.current) return;
    _permissionFlowRunningRef.current = true;

    try {
      // Soft ask only — never set activePermission / GpsRequired / Exit gates
      // after Deny (App Store 5.1.1(iv)).
      const PERMISSIONS = ["location", "notifications"];

      for (const type of PERMISSIONS) {
        const config = PermissionManager.PERMISSION_CONFIG[type];

        // Fast path: already granted — skip without touching the OS.
        const { granted: alreadyGranted, canRequest } =
          await PermissionManager.checkPermission(type);
        if (alreadyGranted) continue;

        // Already declined (iOS permanent / Android don't-ask-again) — respect it.
        if (!canRequest) continue;

        // Optional + still promptable: ask the OS once; denial → continue.
        if (!config.required) {
          await PermissionManager.requestPermission(type);
          continue;
        }

        // (No required types remain in this loop — kept for safety.)
        const { granted: nowGranted } =
          await PermissionManager.requestPermission(type);
        if (!nowGranted) continue;
      }

      setActivePermission(null);
      setShowGpsRequired(false);
      localStorage.setItem("wv.permissionsGranted", "1");
      setPermissionsReady(true);
    } finally {
      _permissionFlowRunningRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Background location cache: keep latest GPS + club/city ready so photo
  // capture never waits on a spinner for geolocation.
  useEffect(() => {
    if (!user || !permissionsReady || !isUserActive || !apiBaseUrl) {
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const uid = user?.id || (await getUserId(user).catch(() => null));
      if (cancelled || !uid) return;
      await startUserLocationCache({ apiBaseUrl, userId: uid });
    })();
    return () => {
      cancelled = true;
      stopUserLocationCache();
    };
  }, [user, permissionsReady, isUserActive, apiBaseUrl]);

  /**
   * Called when user taps "Allow Again" in PermissionDeniedModal.
   *
   * Invokes the native OS permission dialog directly (canRequest is true at
   * this point � the modal is only shown while the OS can still prompt).
   *   � Granted          ? reset flow lock, continue with remaining permissions.
   *   � Denied, can ask  ? keep PermissionDeniedModal visible (stay requestable).
   *   � Denied, permanent ? canRequest flips to false ? React automatically
   *                         switches from PermissionDeniedModal to
   *                         PermissionBlockedPage (no explicit navigation needed).
   */
  // Legacy "Allow Again" handler — soft permissions no longer use this gate
  // (App Store 5.1.1(iv)). Kept so PermissionDeniedModal wiring stays safe.
  const handlePermissionAllow = useCallback(
    async (type) => {
      setPermissionDialogLoading(true);
      try {
        setActivePermission(null);
        _permissionFlowRunningRef.current = false;
        await advancePermissionFlow();
      } finally {
        setPermissionDialogLoading(false);
      }
    },
    [advancePermissionFlow],
  );

  const handleInactiveModalClose = async () => {
    setShowInactiveModal(false);
    isInactiveReactivationFlowRef.current = false;
    setIsInactiveReactivationFlow(false);

    // Add small delay to ensure modal is visible before sign out
    await new Promise((resolve) => setTimeout(resolve, 300));

    await handleSignOut();
  };

  // Called when user clicks "Contact Your Coach" inside the inactive modal.
  // Sends coach OTP then opens ValidateOTP immediately (no artificial delay).
  const handleInactiveReactivationSuccess = useCallback(async () => {
    isInactiveReactivationFlowRef.current = false;
    setShowValidateOTP(false);
    setIsInactiveReactivationFlow(false);
    setShowInactiveModal(false);
    setIsUserActive(true);
    setIsOtpVerified(true);
    Session.markOtpVerified();
    Session.clearUserSignedOut();
    setForceLoggedOut(false);

    const storedUserRaw = Session.getOtpUserRaw();
    if (storedUserRaw) {
      try {
        const parsedUser = JSON.parse(storedUserRaw);
        const reactivated = {
          ...parsedUser,
          status: "Active",
          Status: "Active",
        };
        Session.setOtpUser(reactivated);
        if (!reactivated.id && !reactivated.UserId) {
          const dbUserId = await getUserId(reactivated);
          if (dbUserId) {
            reactivated.id = dbUserId;
            Session.setDbUserId(dbUserId);
          }
        }
        clearUserIdCache();
        setUser(reactivated);
        setAuthLoading(false);
        // Re-check status in background after DB commit — do not block entry.
        checkUserStatus(reactivated, true).catch(() => {});
      } catch {
        /* ignore */
      }
    } else if (user) {
      setUser({ ...user, status: "Active", Status: "Active" });
    }
  }, [checkUserStatus, user]);

  const handleContactCoach = async () => {
    // Lock reactivation flow first so background setup/status effects cannot
    // open a non-reactivation ValidateOTP that auto-closes on fetchRequestInfo.
    isInactiveReactivationFlowRef.current = true;
    setIsInactiveReactivationFlow(true);
    setShowInactiveModal(false);
    setIsWaitingForCoachOTP(true);

    try {
      const storedUserRaw = Session.getOtpUserRaw();
      const storedUser = storedUserRaw ? JSON.parse(storedUserRaw) : user;
      const userEmail =
        storedUser?.email ||
        storedUser?.Email ||
        user?.email ||
        user?.Email ||
        Session.getUserEmail();
      const userPhone =
        storedUser?.phone ||
        storedUser?.PhoneNumber ||
        user?.phone ||
        user?.PhoneNumber;
      const userId =
        storedUser?.id ||
        storedUser?.UserId ||
        user?.id ||
        user?.UserId ||
        Session.getDbUserId();

      let coachId = inactiveCoachIdRef.current;
      let coachName = inactiveCoachName;

      if (!coachId) {
        const info = await fetchInactiveCoachInfo({
          apiBaseUrl,
          user: storedUser || user,
        });
        coachId = info.coachId;
        coachName = info.coachName;
        inactiveCoachIdRef.current = coachId;
        if (coachName) setInactiveCoachName(coachName);
      }

      if (userEmail || userPhone || userId) {
        const otpRes = await fetch(`${apiBaseUrl}/api/upline/request`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: userEmail || undefined,
            phone: userPhone || undefined,
            userId: userId || undefined,
            coachId: coachId || undefined,
          }),
        });
        const otpJson = await otpRes.json();

        if (otpRes.ok && otpJson.success !== false) {
          if (userEmail) Session.setUserEmail(userEmail);
          if (otpJson.coachName) setInactiveCoachName(otpJson.coachName);
          flushSync(() => {
            setIsWaitingForCoachOTP(false);
            setShowValidateOTP(true);
          });
          return;
        }

        const errMsg =
          otpJson.message ||
          otpJson.error ||
          "Could not reach your sponsor. Please try again.";
        if (otpJson.error === "NO_COACH_ASSIGNED") {
          // Member has no coach (e.g. their coach's account was deleted).
          // Offer a "Find coach" action that opens the coach search screen.
          setAlertModal({
            isOpen: true,
            title: "No coach found",
            message:
              "Your account currently has no coach. Tap Find coach to search for and select a coach, then send your approval request.",
            type: "warning",
            confirmText: "Find coach",
            cancelText: "Cancel",
            onConfirm: () => {
              isInactiveReactivationFlowRef.current = true;
              setIsInactiveReactivationFlow(true);
              setShowInactiveModal(false);
              setShowSetupWizard(true);
            },
          });
        } else {
          setAlertModal({
            isOpen: true,
            title: "Unable to contact sponsor",
            message: errMsg,
            type: "warning",
          });
        }
      } else {
        setAlertModal({
          isOpen: true,
          title: "Unable to contact sponsor",
          message:
            "Your account is missing contact details. Please sign in again or contact support.",
          type: "warning",
        });
      }
    } catch (_err) {
      console.error("[handleContactCoach] Error:", _err);
    }

    setIsInactiveReactivationFlow(false);
    isInactiveReactivationFlowRef.current = false;
    setIsWaitingForCoachOTP(false);
    setShowInactiveModal(true);
  };

  const handleUserNotFoundModalClose = async () => {
    setShowUserNotFoundModal(false);

    // Add small delay to ensure modal is visible before sign out
    await new Promise((resolve) => setTimeout(resolve, 300));

    await handleSignOut();
  };

  const handleSaveUserCache = async (user) => {
    if (user && Capacitor.isNativePlatform()) {
      try {
        const dbUserId = await getUserId(user);
        if (dbUserId && user.email) {
          GalleryMonitor.setCurrentUser(String(dbUserId), user.email);
        }
      } catch (err) {
        console.warn("Failed to set current user for background service:", err);
      }
    }
  };

  // ? NATIVE LIFECYCLE PHASE: StatusBar overlay configuration delegated to
  // nativeLifecycle. Lazy import + native-only gate + warn-on-missing-plugin
  // semantics are preserved exactly inside the service.
  useEffect(() => {
    nativeLifecycle.initStatusBar();
  }, []);

  // ? HYGIENE FIX (May 2026): track our own listener handles. Previously this
  // effect's cleanup called `App.removeAllListeners()` which also wiped the
  // foreground-profile-check listener (registered further down at the
  // "Immediate profile check when app comes back to foreground" effect),
  // because Capacitor's removeAllListeners is plugin-wide. With the
  // showDashboardPage-dep effect re-running on callback identity changes,
  // the foreground profile check could disappear silently.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;

    let appStateHandle = null; // PluginListenerHandle for our appStateChange listener
    let notificationHandle = null; // PluginListenerHandle for galleryMonitorPlugin notificationClicked
    let cancelled = false;

    const init = async () => {
      try {
        await GalleryMonitor.initialize();
        if (cancelled) return;

        // ? NATIVE LIFECYCLE PHASE: registration plumbing routed through
        // nativeLifecycle.addAppStateListener. Returns the same
        // PluginListenerHandle shape as before; cleanup semantics unchanged
        // (this effect still removes only its own handle, never
        // App.removeAllListeners()).
        appStateHandle = await nativeLifecycle.addAppStateListener(
          ({ isActive }) => {
            if (isActive) {
              // Activate screen keep-awake when app comes to foreground
              KeepAwakePlugin.activate().catch((err) => {
                console.warn("?? Failed to activate keep-awake:", err);
              });

              GalleryMonitor.checkGallery();
            } else {
              // Deactivate screen keep-awake when app goes to background
              KeepAwakePlugin.deactivate().catch((err) => {
                console.warn("?? Failed to deactivate keep-awake:", err);
              });

              // Background n++ reset transient sub-pages so reopening shows dashboard
              const page = Session.getCurrentPage();
              if (page === "screen-time") {
                Session.setCurrentPage("main");
                setShowScreenTime(false);
              }
            }
          },
        );
        if (cancelled) {
          appStateHandle?.remove?.();
          appStateHandle = null;
          return;
        }

        const { GalleryMonitorPlugin } =
          await import("./shared/plugins/galleryMonitorPlugin");
        notificationHandle = await GalleryMonitorPlugin.addListener(
          "notificationClicked",
          (data) => {
            if (data && data.action === "openBackgroundHistory") {
              showDashboardPage();
            }
          },
        );
        if (cancelled) {
          notificationHandle?.remove?.();
          notificationHandle = null;
        }
      } catch (err) {
        console.warn(
          "[App] gallery monitoring init failed:",
          err?.message || err,
        );
      }
    };

    init();

    return () => {
      cancelled = true;
      // Only remove the listeners we registered ? do NOT call
      // App.removeAllListeners(), which would also kill the foreground
      // profile-check listener registered in the effect below.
      try {
        appStateHandle?.remove?.();
      } catch {
        /* ignore */
      }
      try {
        notificationHandle?.remove?.();
      } catch {
        /* ignore */
      }
    };
  }, [showDashboardPage]);

  // Handle redirect result on app load
  useEffect(() => {
    const checkRedirectResult = async () => {
      try {
        const resultUser = await handleRedirectResult();
        if (resultUser) {
          // Get the database UserId for the user
          const dbUserId = await getUserId(resultUser);
          if (dbUserId) {
            resultUser.id = dbUserId;
            Session.setDbUserId(dbUserId);
            debugLog(
              "? [Redirect] Attached database UserId to user object:",
              resultUser.id,
            );
          }
          setUser(resultUser);
          setAuthLoading(false);
        }
      } catch (error) {
        console.error("? Redirect result error:", error);
        setError("Authentication failed. Please try again.");
        setAuthLoading(false);
      }
    };
    checkRedirectResult();
  }, []);

  // -- Profile completion check ----------------------------------------------
  // Fetches the user profile and opens the next onboarding gate:
  // identity (name+email) first; remaining fields only after sponsor OTP.
  const checkProfileCompletion = useCallback(
    // silent:true suppresses the profileChecking gate (Gate 3) so the app
    // never shows the loading spinner when the check runs in the background
    // (e.g. OTP cache-restore validation on startup).
    async (
      userEmail,
      userObj,
      { afterSave = false, silent = false, allowRemainingProfile = false } = {},
    ) => {
      const uid =
        userObj?.id ||
        userObj?.UserId ||
        userObj?.userId ||
        Session.getDbUserId() ||
        null;
      if (!userEmail && !uid) return;
      if (!silent) setProfileChecking(true);

      const result = await fetchProfileCompletion({
        apiBaseUrl,
        email: userEmail || undefined,
        userId: userEmail ? undefined : uid,
        afterSave,
      });

      // Phase 3d-a: Observe in shadow FSM (no behaviour change).
      authFsm.send({
        type: authFsm.E.PROFILE_CHECK_COMPLETED,
        status: result.status,
        snooze: result.snooze,
        missingFields: result.missingFields,
      });

      if (
        isFlagEnabled("ff.consent-gate") &&
        shouldOpenConsentGate(result.data?.consentRequired === true, userObj)
      ) {
        setShowConsentGate(true);
      }

      const handOffToFieldCollection = () => {
        setIdentityResolved(true);
        setShowOnboardingIdentity(false);
        setShowCompleteProfile(false);
        setShowOnboardingTransformationPhotos(false);
        transformationPhotosGateRef.current = false;
        setShowPhysicalActivitySetup(false);
        profileCompletedRef.current = true;
        setFieldCollectionNonce((n) => n + 1);
        if (!silent) setProfileChecking(false);
      };
      const fieldCollectionOwnsFlow =
        isFlagEnabled("ff.field-collection") && fieldCollectionLiveRef.current;

      if (result.status === "complete") {
        const uid =
          userObj?.id ||
          userObj?.UserId ||
          userObj?.userId ||
          result.data?.userId ||
          Session.getDbUserId() ||
          null;
        identityConfirmedRef.current = true;
        // BCM lead: show Complete Profile once so the member can review
        // prefilled height/weight/etc. before Transformation Photos / home.
        // Server bcmProfileReviewed survives APK reinstall; localStorage is cache.
        const bcmReviewedOnServer = result.data?.bcmProfileReviewed === true;
        const bcmReviewedLocally = uid
          ? Session.isBcmProfileReviewed(uid)
          : false;
        if (bcmReviewedOnServer && uid) {
          Session.markBcmProfileReviewed(uid);
        }
        const forceBcmReview = shouldForceBcmProfileReview({
          isBcmLead: result.data?.isBcmLead === true,
          bcmProfileReviewed: bcmReviewedOnServer || bcmReviewedLocally,
        });
        if (fieldCollectionOwnsFlow) {
          const sponsorDone =
            allowRemainingProfile ||
            sponsorReadyRef.current ||
            Session.isSetupSkipped() ||
            Session.isCoachOtpVerified();
          if (sponsorDone) {
            handOffToFieldCollection();
            return;
          }
          // Coach search and coach OTP come before Community Position.
          setIdentityResolved(true);
          setShowOnboardingIdentity(false);
          setShowCompleteProfile(false);
          setShowOnboardingTransformationPhotos(false);
          transformationPhotosGateRef.current = false;
          setShowPhysicalActivitySetup(false);
          if (!silent) setProfileChecking(false);
          return;
        }
        if (forceBcmReview && uid && !transformationPhotosGateRef.current) {
          debugLog(
            "📋 [Profile] BCM lead — showing Complete Profile for review",
          );
          setIdentityResolved(true);
          setShowOnboardingIdentity(false);
          setShowCompleteProfile(true);
          setShowOnboardingTransformationPhotos(false);
          profileCompletedRef.current = false;
          if (!silent) setProfileChecking(false);
          return;
        }

        profileCompletedRef.current = true;
        setIdentityResolved(true);
        setShowOnboardingIdentity(false);
        setShowCompleteProfile(false);
        // New users (gate ref) and existing users missing Left/Centre/Right.
        const photosDecision = resolveTransformationPhotosGate({
          confirmedThisSession: transformationPhotosConfirmedRef.current,
          profile: result.data,
          fetchFailed: false,
        });
        if (transformationPhotosGateRef.current || photosDecision === "show") {
          transformationPhotosGateRef.current = true;
          setShowOnboardingTransformationPhotos(true);
        } else {
          setShowOnboardingTransformationPhotos(false);
        }
        if (!silent) setProfileChecking(false);
        // Profile fields complete — check picture gate separately
        if (userObj) setTimeout(() => checkProfilePicture(userObj), 400);
        return;
      }

      if (result.status === "incomplete") {
        let identityOk = result.identityComplete === true;
        // Name saved this session — never reopen Welcome on a stale needsName response.
        if (!identityOk && identityConfirmedRef.current) {
          identityOk = true;
        }
        if (identityOk) {
          identityConfirmedRef.current = true;
        }
        setIdentityResolved(true);
        setProfilePicSnoozeData(result.snooze || null);

        if (!identityOk) {
          debugLog("?? [Profile] Identity incomplete — showing name gate");
          setShowOnboardingIdentity(true);
          setShowCompleteProfile(false);
          transformationPhotosGateRef.current = false;
          setShowOnboardingTransformationPhotos(false);
          profileCompletedRef.current = false;
          if (!silent) setProfileChecking(false);
          return;
        }

        setShowOnboardingIdentity(false);

        if (
          fieldCollectionOwnsFlow &&
          (allowRemainingProfile || Session.isSetupSkipped())
        ) {
          handOffToFieldCollection();
          return;
        }

        // Remaining profile only after sponsor setup is done (or caller opts in).
        // While Transformation Photos is the active next step, never steal the
        // screen back to Complete Profile (async re-checks after save/setUser).
        if (transformationPhotosGateRef.current) {
          profileCompletedRef.current = true;
          setShowCompleteProfile(false);
          setShowOnboardingTransformationPhotos(true);
        } else {
          profileCompletedRef.current = false;
          const setupAlreadyDone =
            allowRemainingProfile || Session.isSetupSkipped();
          if (setupAlreadyDone) {
            debugLog(
              "?? [Profile] Remaining fields missing — showing CompleteProfilePage",
            );
            setShowCompleteProfile(true);
            setShowOnboardingTransformationPhotos(false);
          } else {
            setShowCompleteProfile(false);
            setShowOnboardingTransformationPhotos(false);
          }
        }
        if (!silent) setProfileChecking(false);
        return;
      }

      // result.status === 'error' ? fail-soft, no gate flash
      setIdentityResolved(true);
      if (!silent) setProfileChecking(false);
      console.warn(
        "?? [Profile] Failed to check profile completion:",
        result.error,
      );
    },
    [apiBaseUrl],
  );
  // -------------------------------------------------------------------------

  // Server kill switch: field-collection API inactive → previous onboarding screens.
  useEffect(() => {
    if (fieldCollectionLive) return undefined;
    if (!user || !isOtpVerified) return undefined;
    const email = (user.email && user.email.trim()) || Session.getUserEmail();
    checkProfileCompletion(email, user, {
      silent: true,
      allowRemainingProfile: Session.isSetupSkipped(),
    });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restore legacy gates once
  }, [fieldCollectionLive]);

  // Email users: run profile completeness as the first gate (before activity / coach).
  useEffect(() => {
    if (!user) return;
    if (!isOtpVerified) return;
    const email = (user.email && user.email.trim()) || Session.getUserEmail();
    if (!email) return;
    // Always ask the API — session "complete" flags may be stale after new required fields (gender/photo).
    checkProfileCompletion(email, user, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: user/auth only
  }, [user?.id, user?.email, isOtpVerified, checkProfileCompletion]);

  // Consent gate: ask only when DB has no ConsentAcceptedAt for this UserId.
  useEffect(() => {
    if (!isFlagEnabled("ff.consent-gate")) return;
    if (!user || !isOtpVerified) return;
    const userId = user.id || user.UserId || user.userId;
    const email =
      (user.email && user.email.trim()) || Session.getUserEmail() || "";
    if (!userId && !email) return;
    let cancelled = false;
    (async () => {
      try {
        const consent = await fetchConsentStatus({
          userId: userId || undefined,
          email: email || undefined,
        });
        if (cancelled || !consent.ok) return;
        if (shouldOpenConsentGate(consent.consentRequired, user)) {
          setShowConsentGate(true);
        } else {
          setShowConsentGate(false);
        }
      } catch {
        // fail-soft
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: identity only
  }, [user?.id, user?.UserId, user?.email, isOtpVerified]);

  // Profile avatar comes from Centre transformation photo — do not force a separate upload.
  const checkProfilePicture = useCallback(
    async (user) => {
      if (!user) return;
      const userEmail = user.email || user.Email;
      if (!userEmail) return;

      const result = await fetchProfilePicture({
        apiBaseUrl,
        email: userEmail,
      });

      authFsm.send({
        type: authFsm.E.PROFILE_PICTURE_CHECK_COMPLETED,
        status: result.status,
        source: result.source,
        snooze: result.snooze,
      });

      // Never open MandatoryProfilePictureModal — profile photo is set separately from Centre.
      if (
        result.status === "valid" ||
        result.status === "snoozed" ||
        result.status === "missing"
      ) {
        return;
      }
      if (result.error) {
        console.error("? [Profile Picture] Check failed:", result.error);
      }
    },
    [apiBaseUrl],
  );
  // -------------------------------------------------------------------------

  // Phase 3d-a: Keep the legacy snapshot ref fresh so the FSM shadow bridge
  // can compare against current React state on every event. This effect runs
  // on every render ? intentional. The body is a single ref assignment, so
  // the cost is negligible. The FSM consumes this via `getLegacySnapshot`.
  useEffect(() => {
    authFsmLegacyRef.current = {
      user: !!user,
      isUserActive,
      showInactiveModal,
      isInactiveReactivationFlow,
      showUserNotFoundModal,
      showSetupWizard,
      showValidateOTP,
      showCompleteProfile,
      showMandatoryProfilePictureModal,
      forceLoggedOut,
      signOutInProgress: signOutInProgress.current,
      accountDeleted: Session.isAccountDeleted(),
      signedOut: Session.isUserSignedOut(),
    };
  });

  // Phase 3d-a: Start the auth FSM in shadow mode exactly once. No-op when
  // disabled. Sends BOOT + RESTORE_SESSION so the FSM has the same starting
  // context as the legacy boot path.
  useEffect(() => {
    if (authFsmStartedRef.current) return;
    authFsmStartedRef.current = true;
    try {
      const platform =
        (typeof Capacitor !== "undefined" &&
          Capacitor.getPlatform &&
          Capacitor.getPlatform()) ||
        "web";
      const started = authFsm.startShadow({
        apiBaseUrl,
        platform,
        getLegacySnapshot: () => authFsmLegacyRef.current,
      });
      if (started) {
        authFsm.send({
          type: authFsm.E.RESTORE_SESSION,
          cachedEmail: Session.getUserEmail(),
          accountDeleted: Session.isAccountDeleted(),
          signedOut: Session.isUserSignedOut(),
          forceLoggedOut,
        });
      }
    } catch (err) {
      // Shadow FSM must never destabilize the host.
      // eslint-disable-next-line no-console -- FSM/lifecycle code must reach crash reporters before logger is ready
      console.warn("[AuthFSM] startShadow threw (ignored):", err);
    }
    // Intentionally empty deps ? this must run exactly once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: adding this dep causes an infinite re-render loop
  }, []);

  // Auth state listener
  useEffect(() => {
    const unsubscribe = onAuthStateChange(async (user) => {
      // Phase 3d-a: Observe in shadow FSM (no behaviour change). Sent before
      // any short-circuit so the FSM sees every Firebase auth-state change.
      authFsm.send({ type: authFsm.E.AUTH_CHANGED, user });

      // If sign-out is in progress, ignore auth state changes
      if (signOutInProgress.current) {
        return;
      }
      // ? Also ignore if userEmail was cleared (sign-out completed)
      const storedEmail = Session.getUserEmail();
      if (!user && !storedEmail) {
        // Normal sign-out state ? do nothing, UI already reset
        return;
      }
      // ? Block iOS silent re-auth: if user explicitly signed out, ignore Firebase re-auth callbacks
      if (user && Session.isUserSignedOut()) {
        console.warn(
          "?? [Auth State] Blocked silent re-auth ? user signed out",
        );
        signOutUser().catch(() => {});
        return;
      }
      // ? Block re-auth if account was permanently deleted
      if (user && Session.isAccountDeleted()) {
        console.warn("?? [Auth State] Blocked re-auth ? account was deleted");
        signOutUser().catch(() => {});
        return;
      }
      // ? Hard gate: if forceLoggedOut is true, never re-login from Firebase
      if (forceLoggedOut) {
        console.warn(
          "?? [Auth State] Blocked re-auth ? forceLoggedOut is true",
        );
        signOutUser().catch(() => {});
        return;
      }

      if (user) {
        const attachResult = await verifyAndAttachDbUserId(user);
        if (attachResult.userNotFound) {
          await revokeDeletedAccountSessionRef.current?.();
          return;
        }
        if (attachResult.ok && attachResult.user) {
          attachNumericDbUserId(user, attachResult.user.id);
        }

        // Store user email in localStorage for API calls
        const userEmail = user.email || user.Email;
        if (userEmail) {
          Session.setUserEmail(userEmail);
          debugLog(
            "? [Auth State] Stored user email in localStorage:",
            userEmail,
          );
        }

        // Fire context load without awaiting -- runs in parallel with the status
        // check below. getUserContext only needs user.id; checkUserStatus only
        // needs user.email. Both are resolved above so there is no ordering
        // dependency between these two calls.
        if (user.id) {
          debugLog(
            "?? [Auth State] Loading user context (parallel with status check)...",
          );
          setUserContextLoading(true);
          getUserContext(user.id)
            .then((ctx) => {
              setUserContext(ctx);
              debugLog("? [Auth State] User context stored in state");
            })
            .catch((err) => {
              console.error("? [Auth State] Failed to load context:", err);
            })
            .finally(() => {
              setUserContextLoading(false);
            });
        }

        // Skip status check if this is a fresh Google sign-in that's being saved
        // The handleSignIn/handlePopupSignIn functions will handle status check after save
        const isFreshSignIn =
          sessionStorage.getItem("freshGoogleSignIn") === "true";

        if (!isFreshSignIn) {
          // Fast path for returning users: surface home immediately.
          // Profile completeness runs here; physical activity → coach → OTP
          // are sequenced by dedicated effects so camera never opens mid-onboarding.
          setUser(snapshotUserWithDbId(user));
          setAuthLoading(false);

          // Background validation � fire and forget. All inner awaits only
          // mutate React state (setShow*, setIsUserActive, etc.) � safe to
          // call from an async IIFE after the render is already committed.
          (async () => {
            const isActive = await checkUserStatus(user);
            if (!isActive) return; // inactive/not-found modal already triggered

            if (
              !userEmail &&
              !(user.id || user.UserId || user.userId || Session.getDbUserId())
            ) {
              return;
            }
            debugLog(
              "?? [Auth State] Checking profile completeness (coach setup deferred to sequenced gate)...",
            );

            // Check if user manually skipped setup (localStorage first for quick bypass)
            if (Session.isSetupSkipped()) {
              debugLog(
                "?? [Auth State] User skipped setup (localStorage), bypassing wizard",
              );
            }

            // Always profile first. Coach selection / OTP are owned by the
            // setup-check effect which waits for physical activity to finish.
            await checkProfileCompletion(userEmail || null, user, {
              silent: true,
            });
          })();
          return; // Skip fall-through setUser/setAuthLoading � already called above
        } else {
          // Don't clear the flag here - let the sign-in handler clear it after save completes
          debugLog(
            "?? [Auth State] Fresh sign-in detected, skipping status check",
          );
        }
      }

      setUser(snapshotUserWithDbId(user));
      setAuthLoading(false);

      // Skip handleSaveUserCache for fresh sign-ins - let sign-in handler do it after save
      const isFreshSignIn =
        sessionStorage.getItem("freshGoogleSignIn") === "true";
      if (user && Capacitor.isNativePlatform() && !isFreshSignIn) {
        handleSaveUserCache(user);
      } else if (isFreshSignIn) {
        debugLog(
          "?? [Auth State] Skipping handleSaveUserCache for fresh sign-in",
        );
      }
    });
    return () => unsubscribe();
  }, [
    checkUserStatus,
    checkProfileCompletion,
    checkProfilePicture,
    apiBaseUrl,
    forceLoggedOut,
  ]);

  // Subscribe to user context updates (from profile edits, food corrections, etc.)
  useEffect(() => {
    if (!user?.id) return;

    const {
      subscribeToContextUpdates,
    } = require("./shared/services/userIdentity");
    const unsubscribe = subscribeToContextUpdates((updatedContext) => {
      debugLog("? [App] User context updated in state:", {
        corrections: updatedContext?.personalCorrections?.length || 0,
        diet: updatedContext?.dietPreference,
      });
      setUserContext(updatedContext);
    });

    return unsubscribe;
  }, [user?.id, forceLoggedOut]);

  // Setup for authenticated users.
  // First-install AND returning-user path: run advancePermissionFlow immediately.
  // No intro/primer screens � permissions are requested natively on the spot.
  // For returning users, permissionsReady starts true (fast launch); if any
  // permission was revoked, advancePermissionFlow sets activePermission which
  // blocks interaction via PermissionBlockedDialog (zIndex 99999).
  useEffect(() => {
    if (!user) return;
    let mounted = true;
    handleSaveUserCache(user);

    if (Capacitor.isNativePlatform()) {
      advancePermissionFlow().catch(() => {
        // Fail-open for unexpected plugin errors only.
        if (mounted) setPermissionsReady(true);
      });
    }

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, advancePermissionFlow, handleSaveUserCache]);

  // Fetch education time window from DB so ImageUpload uses live values (no hardcoding)
  useEffect(() => {
    const fetchEducationWindow = async () => {
      try {
        const res = await fetch(`${apiBaseUrl}/api/misc/time-windows`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();

        // API returns: { success: true, windows: { education: { start, end }, weight: {...}, ... } }
        if (data.success && data.windows?.education) {
          const eduWindow = data.windows.education;
          debugLog("? Education window fetched from DB:", eduWindow);
          setEducationWindow(eduWindow);
        } else {
          console.warn("?? Education window not found in response:", data);
        }
        if (data.success && data.windows?.weight) {
          setWeightWindow(data.windows.weight);
        }
      } catch (err) {
        console.warn(
          "?? Failed to fetch education window from DB:",
          err.message,
        );
      }
    };
    fetchEducationWindow();
  }, [apiBaseUrl]);

  // Handle OTP user restoration
  useEffect(() => {
    const restoreOtpUser = async () => {
      // Skip restoration when the inactive-reactivation flow is in progress.
      // In that flow isOtpVerified is temporarily forced to true so ValidateOTP
      // can render; running restoreOtpUser here would call checkUserStatus,
      // see "Inactive", and show the modal again on top of the OTP screen.
      if (isInactiveReactivationFlow) return;

      if (isOtpVerified && !user) {
        setPostAuthBridge(true);
        const otpUserRaw = Session.getOtpUserRaw();

        if (otpUserRaw) {
          try {
            const parsedUser = JSON.parse(otpUserRaw);

            // Fail-closed privilege until checkUserStatus / verify-session confirms.
            setUserRole(normalizeAppRole(parsedUser.role || parsedUser.Role));

            // Verify account still exists before trusting cached otpUser / dbUserId.
            const attachResult = await verifyAndAttachDbUserId(parsedUser);
            if (attachResult.userNotFound) {
              await revokeDeletedAccountSessionRef.current?.();
              setPostAuthBridge(false);
              return;
            }
            if (attachResult.ok && attachResult.user) {
              Object.assign(parsedUser, attachResult.user);
            }

            // Store user email in localStorage for API calls
            const userEmail = parsedUser.email || parsedUser.Email;
            if (userEmail) {
              Session.setUserEmail(userEmail);
              debugLog(
                "? [OTP Restore] Stored user email in localStorage:",
                userEmail,
              );
            }

            // Load user context for AI personalization
            if (parsedUser.id) {
              debugLog("?? [OTP Restore] Loading user context...");
              setUserContextLoading(true);
              try {
                const context = await getUserContext(parsedUser.id);
                setUserContext(context);
                debugLog("? [OTP Restore] User context stored in state");
              } catch (error) {
                console.error("? [OTP Restore] Failed to load context:", error);
              } finally {
                setUserContextLoading(false);
              }
            }

            // Check user status before restoring
            const isActive = await checkUserStatus(parsedUser);

            if (!isActive) {
              // Set user state so modal can show
              setUser(parsedUser);
              setPostAuthBridge(false);
              // Modal close handler will clear localStorage
              return;
            }

            setUser(parsedUser);
            setAuthLoading(false); // safety net: clear loading gate for fresh OTP logins
            handleSaveUserCache(parsedUser);

            // Consent: DB is source of truth. Never trust stale otpUser.consentRequired
            // (that flag can remain true after Agree and wrongly re-prompt on every login).
            if (isFlagEnabled("ff.consent-gate")) {
              try {
                const consent = await fetchConsentStatus({
                  userId: parsedUser.id || parsedUser.UserId,
                  email: userEmail || undefined,
                });
                if (consent.ok) {
                  if (
                    shouldOpenConsentGate(consent.consentRequired, parsedUser)
                  ) {
                    setShowConsentGate(true);
                  } else {
                    setShowConsentGate(false);
                    const refreshed = { ...parsedUser, consentRequired: false };
                    Session.setOtpUser(refreshed);
                    setUser(refreshed);
                  }
                } else if (
                  shouldOpenConsentGate(
                    parsedUser?.consentRequired === true,
                    parsedUser,
                  )
                ) {
                  setShowConsentGate(true);
                }
              } catch {
                if (
                  shouldOpenConsentGate(
                    parsedUser?.consentRequired === true,
                    parsedUser,
                  )
                ) {
                  setShowConsentGate(true);
                }
              }
            }

            // Check profile completion after OTP user is restored on refresh
            // (email optional — phone users use userId until Profile KYC).
            await checkProfileCompletion(userEmail || null, parsedUser, {
              silent: true,
            });
            setPostAuthBridge(false);
          } catch (error) {
            console.error("Failed to restore OTP user:", error);
            Session.clearOtpUser();
            setIsOtpVerified(false);
            setPostAuthBridge(false);
          }
        } else {
          // isOtpVerified=true but no user data in localStorage � stale flag
          // from a previous session (e.g. data was cleared while the flag
          // remained). Clear it so the render shows Login instead of a blank page.
          Session.clearOtpVerified();
          Session.clearOtpUser();
          setIsOtpVerified(false);
          setAuthLoading(false);
          setPostAuthBridge(false);
        }
      }
    };

    restoreOtpUser();
  }, [
    isOtpVerified,
    user,
    isInactiveReactivationFlow,
    checkUserStatus,
    checkProfileCompletion,
  ]);

  // Background validation for cache-restored OTP sessions.
  // When user was pre-loaded synchronously (no loading screen), the standard
  // OTP restore waterfall is skipped. This effect runs the essential checks
  // in the background without blocking the home screen or camera.
  useEffect(() => {
    if (!otpCacheRestoredRef.current || !user) return;
    otpCacheRestoredRef.current = false; // run exactly once
    (async () => {
      try {
        // Verify session before trusting cached ids (hard-deleted accounts).
        const attachResult = await verifyAndAttachDbUserId(user);
        if (attachResult.userNotFound) {
          await revokeDeletedAccountSessionRef.current?.();
          return;
        }
        if (attachResult.ok && attachResult.user) {
          user.id = attachResult.user.id;
          user.UserId = attachResult.user.id;
          setUser({
            ...user,
            id: attachResult.user.id,
            UserId: attachResult.user.id,
          });
        }
        // Status check ? shows inactive modal if account was deactivated.
        await checkUserStatus(user, isInactiveReactivationFlow);
        // Profile completion ? silent:true so Gate 3 (profileChecking spinner)
        // never fires on app open. CompleteProfilePage still shows if needed.
        const email = user.email || user.Email;
        await checkProfileCompletion(email || null, user, { silent: true });
      } catch (err) {
        console.warn(
          "?? [OTP Cache Restore] Background validation error:",
          err,
        );
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally empty ? run once on mount only

  // ? Immediate profile check when app comes back to foreground.
  // NOTE: this is a SEPARATE appStateChange listener from the gallery
  // monitoring effect above. Capacitor allows multiple listeners on the
  // same event ? the gallery effect now removes only its own handle
  // (not removeAllListeners), so this one survives gallery effect re-runs.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    if (!user) return undefined;

    let handle = null;
    let cancelled = false;

    // ? NATIVE LIFECYCLE PHASE: registration plumbing routed through
    // nativeLifecycle.addAppStateListener. Each consumer still receives its
    // own PluginListenerHandle so this effect can clean up independently of
    // the gallery effect's listener (which lives above).
    Promise.resolve(
      nativeLifecycle.addAppStateListener(({ isActive }) => {
        if (isActive && user) {
          refreshUserLocationCache();
          // Guard: skip while CompleteProfilePage is visible. Returning from
          // camera/gallery triggers this listener; re-running checkProfileCompletion
          // would set profileChecking=true, unmounting the form and discarding
          // all typed input (height, phone, diet, selected photo).
          if (_profileGateActiveRef.current) return;
          const userEmail = user.email || user.Email;
          const uid =
            user.id || user.UserId || user.userId || Session.getDbUserId();
          if (userEmail || uid) {
            debugLog(
              "?? [Foreground] App resumed ? running immediate profile check",
            );
            checkProfileCompletion(userEmail || null, user, { silent: true });
          }
        }
      }),
    )

      .then((h) => {
        if (cancelled) {
          h?.remove?.();
        } else {
          handle = h;
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      try {
        handle?.remove?.();
      } catch {
        /* ignore */
      }
    };
  }, [user, checkProfileCompletion]);

  // Periodic user status check (every 60 seconds; pauses while tab is hidden)
  useEffect(() => {
    if (!user) return undefined;

    return setVisibilityAwareInterval(async () => {
      // Skip showing inactive modal if we're in reactivation flow
      await checkUserStatus(user, isInactiveReactivationFlow);
    }, 60000);
  }, [user, checkUserStatus, isInactiveReactivationFlow]);

  // Permission resume listener � fires whenever the app returns from background.
  //
  //   Case A: showGpsRequired � re-check GPS; dismiss when enabled.
  //
  //   Case B: a PermissionBlockedDialog is visible (activePermission != null).
  //           The user may have gone to device Settings and granted the permission.
  //           Re-check the specific permission only; clear the dialog if now granted.
  //           Do NOT call requestPermission() here � that would show the OS dialog
  //           unexpectedly on every resume while the custom dialog is visible.
  //
  //   Case C: no dialog, permissions already verified (permissionsReady) �
  //           a permission may have been revoked from Settings mid-session.
  //           Re-run advancePermissionFlow to detect and handle it.
  //
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    if (!user) return undefined;

    let handle = null;
    let cancelled = false;

    Promise.resolve(
      nativeLifecycle.addAppStateListener(async ({ isActive }) => {
        if (!isActive || cancelled) return;

        // Case A.
        if (showGpsRequired) {
          const gpsOn = await nativeLifecycle.checkGpsEnabled();
          if (!cancelled && gpsOn) {
            setShowGpsRequired(false);
            _permissionFlowRunningRef.current = false;
            await advancePermissionFlow();
          }
          return;
        }

        // Case B: dialog is visible � check if user granted from Settings.
        if (activePermission !== null) {
          const { granted } = await PermissionManager.checkPermission(
            activePermission.type,
          );
          if (!cancelled && granted) {
            setActivePermission(null);
            // Reset lock so advancePermissionFlow can continue with remaining perms.
            _permissionFlowRunningRef.current = false;
            await advancePermissionFlow();
          }
          return;
        }

        // Case C: finish soft permission flow if not ready. Never re-gate the
        // app when Location/Camera were denied (App Store 5.1.1(iv)).
        if (!cancelled && !permissionsReady) {
          await advancePermissionFlow();
        }
      }),
    )
      .then((h) => {
        if (cancelled) h?.remove?.();
        else handle = h;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      try {
        handle?.remove?.();
      } catch {
        /* ignore */
      }
    };
    // Re-register when any of these change so the handler has fresh closure values.
  }, [
    user,
    showGpsRequired,
    activePermission,
    permissionsReady,
    advancePermissionFlow,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sponsor setup / OTP — after display name, before remaining profile + activity.
  // May run with userId only when email is collected later on CompleteProfile.
  const resolveCoachSetupStatus = useCallback(
    async (userEmail, { openRemainingProfile = true, userId = null } = {}) => {
      const email = (userEmail || "").trim();
      const uid =
        userId ||
        user?.id ||
        user?.UserId ||
        user?.userId ||
        Session.getDbUserId() ||
        null;
      if (!email && !uid) return;
      const epoch = ++coachSetupEpochRef.current;

      const openRemaining = async () => {
        if (!openRemainingProfile) return;
        // Photos gate owns the next screen after Complete Profile — do not force CompleteProfile
        // again (both flags true ⇒ neither overlay mounts; Profile tab stays blocked).
        if (transformationPhotosGateRef.current) return;
        // Shared gate supports email or userId (phone users without Profile KYC email).
        await checkProfileCompletion(email || null, user, {
          silent: true,
          allowRemainingProfile: true,
        });
      };

      // Demo phone must always re-check the server. A prior Cashfree login may
      // have left localStorage setupSkipped=true and would otherwise skip coach UI.
      const phoneHint =
        user?.phoneNumber ||
        user?.PhoneNumber ||
        user?.phone ||
        user?.Phone ||
        "";
      const demoPhoneNeedsCoach = isDemoPhone(phoneHint);
      if (demoPhoneNeedsCoach) {
        Session.clearSetupSkipped();
        Session.clearCoachOtpVerified();
      }

      if (Session.isSetupSkipped() && !demoPhoneNeedsCoach) {
        Session.markSetupSkipped();
        markSponsorReady(true);
        await openRemaining();
        return;
      }
      try {
        const status = await fetchSetupStatus({
          apiBaseUrl,
          email: email || undefined,
          userId: email ? undefined : uid,
        });
        if (epoch !== coachSetupEpochRef.current) return;
        authFsm.send({
          type: authFsm.E.SETUP_STATUS_RESOLVED,
          result: status.result,
          isDemo: email.toLowerCase() === DEMO_EMAIL,
          coachOtpVerified: Session.isCoachOtpVerified(),
        });

        if (status.result === "skipped") {
          // Stale Cashfree skip in DB: force coach UI only until a coach is linked.
          if (demoPhoneNeedsCoach && !status.raw?.hasUpline) {
            Session.clearSetupSkipped();
            markSponsorReady(false);
            setShowValidateOTP(false);
            setShowSetupWizard(true);
          } else {
            Session.markSetupSkipped();
            markSponsorReady(true);
            setShowSetupWizard(false);
            setShowValidateOTP(false);
            await openRemaining();
          }
        } else if (status.result === "pendingOtp") {
          if (email.toLowerCase() === DEMO_EMAIL) {
            await silentlyCompleteDemoSetup(email);
            markSponsorReady(true);
            setShowSetupWizard(false);
            setShowValidateOTP(false);
            await openRemaining();
          } else if (!isInactiveReactivationFlowRef.current) {
            markSponsorReady(false);
            setShowSetupWizard(false);
            setShowValidateOTP(true);
          }
        } else if (status.result === "incomplete") {
          if (email.toLowerCase() === DEMO_EMAIL) {
            await silentlyCompleteDemoSetup(email);
            markSponsorReady(true);
            setShowSetupWizard(false);
            setShowValidateOTP(false);
            await openRemaining();
          } else {
            markSponsorReady(false);
            setShowValidateOTP(false);
            setShowSetupWizard(true);
          }
        } else if (status.result === "complete") {
          markSponsorReady(true);
          setShowSetupWizard(false);
          setShowValidateOTP(false);
          await openRemaining();
        }
      } catch (setupError) {
        console.warn(
          "?? [Setup Check] Failed to check setup status:",
          setupError,
        );
      }
    },
    [apiBaseUrl, checkProfileCompletion, user, markSponsorReady],
  );

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    if (!user || !isOtpVerified) return undefined;

    let handle = null;
    let cancelled = false;
    Promise.resolve(
      nativeLifecycle.addAppStateListener(({ isActive }) => {
        if (!isActive || cancelled) return;
        if (_profileGateActiveRef.current) return;
        if (showOnboardingIdentity) return;
        const userEmail = user.email || user.Email || Session.getUserEmail();
        const uid =
          user.id || user.UserId || user.userId || Session.getDbUserId();
        if (!userEmail && !uid) return;
        void resolveCoachSetupStatus(userEmail, {
          userId: uid,
          openRemainingProfile: false,
        });
      }),
    )
      .then((h) => {
        if (cancelled) h?.remove?.();
        else handle = h;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      try {
        handle?.remove?.();
      } catch {
        /* ignore */
      }
    };
  }, [user, isOtpVerified, showOnboardingIdentity, resolveCoachSetupStatus]);

  useEffect(() => {
    if (!user || !isUserActive || isInactiveReactivationFlow) {
      return undefined;
    }
    if (!identityResolved || showOnboardingIdentity || profileChecking) {
      setCoachSetupResolved(false);
      return undefined;
    }
    // Do not re-enter sponsor/remaining while photos or activity overlays own the flow.
    if (
      showOnboardingTransformationPhotos ||
      transformationPhotosGateRef.current ||
      showPhysicalActivitySetup ||
      showCompleteProfile
    ) {
      setCoachSetupResolved(true);
      return undefined;
    }

    const userEmail = user.email || user.Email;
    const userId =
      user.id || user.UserId || user.userId || Session.getDbUserId();
    if (!userEmail && !userId) {
      setCoachSetupResolved(false);
      return undefined;
    }

    // Already showing coach UI from an eager onComplete handoff — don't flicker.
    if (showSetupWizard || showValidateOTP) {
      setCoachSetupResolved(true);
      return undefined;
    }

    let cancelled = false;
    // Keep last resolved=true while re-checking — flipping false blocked tab taps.

    (async () => {
      await resolveCoachSetupStatus(userEmail, { userId });
      if (!cancelled) setCoachSetupResolved(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    user,
    isUserActive,
    isInactiveReactivationFlow,
    identityResolved,
    showOnboardingIdentity,
    profileChecking,
    showSetupWizard,
    showValidateOTP,
    showCompleteProfile,
    showOnboardingTransformationPhotos,
    showPhysicalActivitySetup,
    resolveCoachSetupStatus,
  ]);

  // ? PERFORMANCE: Preload user context when user logs in (warm the cache)
  useEffect(() => {
    const preloadUserContext = async () => {
      if (!user || !user.id) return;

      try {
        debugLog("? [PRELOAD] Warming user context cache...");
        const context = await getUserContext(user.id);
        if (context) {
          setUserContext(context);
          debugLog(
            "? [PRELOAD] Context cached - image analysis will be faster",
          );
        }
      } catch (error) {
        console.warn("?? [PRELOAD] Failed to preload context:", error);
      }
    };

    // Preload after a short delay to avoid blocking auth flow
    const timeoutId = setTimeout(preloadUserContext, 500);
    return () => clearTimeout(timeoutId);
  }, [user]); // Re-run when user changes

  // Convert profile photo to base64 for CORS-safe use in html2canvas share cards.
  // Never fetch R2/Google URLs directly from the browser — bucket CORS blocks
  // localhost (and often production). Prefer same-origin /api/user/avatar?inline=1.
  // AbortController cancels in-flight work on logout / photo change.
  useEffect(() => {
    const photoUrl = user?.photoURL;
    const userId = user?.id || user?.UserId || user?.userId;
    if (photoUrl && String(photoUrl).startsWith("data:image/")) {
      setSharePhotoBase64(photoUrl);
      return undefined;
    }
    const inlineUrl = buildUserAvatarUrl(
      apiBaseUrl,
      userId,
      getAvatarDisplayVersion(),
      { inline: true },
    );
    const fetchUrl = inlineUrl || photoUrl;
    if (!fetchUrl) {
      setSharePhotoBase64(null);
      return undefined;
    }
    const { signal, cancel } = createAbortGroup();
    fetch(fetchUrl, { signal })
      .then((res) => {
        if (!res.ok) throw new Error(`avatar fetch ${res.status}`);
        return res.blob();
      })
      .then(
        (blob) =>
          new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          }),
      )
      .then((dataUrl) => {
        if (!signal.aborted) setSharePhotoBase64(dataUrl);
      })
      .catch((err) => {
        if (isAbortError(err)) return; // expected on cleanup
        if (!signal.aborted) setSharePhotoBase64(null);
      });
    return cancel;
  }, [user?.photoURL, user?.id, user?.UserId, user?.userId, apiBaseUrl]);

  // Keep Manual Entry JS chunk warm while user is on Home (photo → classify stays instant).
  useEffect(() => {
    if (!user?.id && !user?.email) return undefined;
    let idleId = null;
    let timeoutId = null;
    const warm = () => prefetchManualEntryPage();
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(warm, { timeout: 2500 });
    } else {
      timeoutId = setTimeout(warm, 400);
    }
    return () => {
      if (idleId != null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId != null) clearTimeout(timeoutId);
    };
  }, [user?.id, user?.email]);

  // Fetch saved custom profile image for share card
  useEffect(() => {
    savedUserNameRef.current = savedUserName;
  }, [savedUserName]);

  useEffect(() => {
    const email = user?.email || user?.Email;
    const phoneNumber = user?.phoneNumber || user?.PhoneNumber || user?.phone;
    const uid =
      user?.id || user?.UserId || user?.userId || Session.getDbUserId();
    if (!email && !uid) return;

    const cached = email ? getCachedProfileUserName(email) : null;
    if (hasValidProfileName(cached, { email, phoneNumber })) {
      setSavedUserName((prev) =>
        hasValidProfileName(prev, { email, phoneNumber }) ? prev : cached,
      );
      return;
    }
    const authName = (
      user?.userName ||
      user?.username ||
      user?.displayName ||
      ""
    ).trim();
    if (hasValidProfileName(authName, { email, phoneNumber })) {
      setSavedUserName((prev) =>
        hasValidProfileName(prev, { email, phoneNumber }) ? prev : authName,
      );
    } else {
      // Never keep phone placeholder names like user_91… in the greeting.
      setSavedUserName((prev) =>
        hasValidProfileName(prev, { email, phoneNumber }) ? prev : null,
      );
    }
  }, [
    user?.email,
    user?.Email,
    user?.username,
    user?.userName,
    user?.displayName,
    user?.phoneNumber,
    user?.PhoneNumber,
    user?.phone,
    user?.id,
  ]);

  useEffect(() => {
    const email = user?.email || user?.Email;
    const uid =
      user?.id || user?.UserId || user?.userId || Session.getDbUserId();
    if ((!email && !uid) || !apiBaseUrl) {
      setSavedProfileImage(null);
      return undefined;
    }
    const phoneNumber = user?.phoneNumber || user?.PhoneNumber || user?.phone;
    const { signal, cancel } = createAbortGroup();
    // Shared getProfile cache/dedup — avoids duplicate Home + Header profile storms.
    getProfile(email ? { email } : { userId: uid })
      .then((data) => {
        if (signal.aborted) return;
        if (
          isFlagEnabled("ff.consent-gate") &&
          data?.success &&
          shouldOpenConsentGate(data?.data?.consentRequired === true, user)
        ) {
          setShowConsentGate(true);
        }

        if (data?.success && data?.data) {
          setSavedProfileImage(
            data.data.profileImage ||
              user?.photoURL ||
              user?.ProfileImage ||
              null,
          );
        } else {
          setSavedProfileImage(user?.photoURL || user?.ProfileImage || null);
        }

        const profileName = data?.success ? data?.data?.userName : null;
        const profilePhone = data?.data?.phoneNumber || phoneNumber;
        const profileEmail = data?.data?.email || email;
        if (
          hasValidProfileName(profileName, {
            email: profileEmail,
            phoneNumber: profilePhone,
          })
        ) {
          setSavedUserName(profileName);
          if (profileEmail) cacheProfileUserName(profileEmail, profileName);
        } else {
          const cached = profileEmail
            ? getCachedProfileUserName(profileEmail)
            : null;
          setSavedUserName(
            hasValidProfileName(cached, {
              email: profileEmail,
              phoneNumber: profilePhone,
            })
              ? cached
              : null,
          );
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setSavedProfileImage(null);
        const cached = email ? getCachedProfileUserName(email) : null;
        setSavedUserName(
          hasValidProfileName(cached, { email, phoneNumber }) ? cached : null,
        );
      });
    return cancel;
  }, [
    user?.email,
    user?.Email,
    user?.phoneNumber,
    user?.PhoneNumber,
    user?.phone,
    user?.id,
    apiBaseUrl,
  ]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanup();
    };
  }, []);

  // Auto-dismiss save error after 5 seconds
  useEffect(() => {
    if (saveError) {
      const timer = setTimeout(() => {
        setSaveError(null);
      }, 5000); // 5 seconds

      return () => clearTimeout(timer); // Cleanup on unmount or when saveError changes
    }
  }, [saveError]);

  // ? ANDROID PERFORMANCE: Optimized image compression with async processing
  const compressImage = (base64, quality = 0.7, maxWidth = 1920) => {
    return new Promise((resolve, reject) => {
      try {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", {
          alpha: false, // Disable alpha for JPEG (faster)
          willReadFrequently: false,
        });
        const img = new Image();

        img.onload = () => {
          try {
            // Calculate new dimensions
            let { width, height } = img;

            if (width > maxWidth) {
              height = Math.floor((height * maxWidth) / width);
              width = maxWidth;
            }

            canvas.width = width;
            canvas.height = height;

            // Use faster rendering
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, width, height);

            // Convert to JPEG with specified quality
            const compressedBase64 = canvas.toDataURL("image/jpeg", quality);

            // Clean up
            canvas.width = 0;
            canvas.height = 0;
            img.src = "";

            resolve(compressedBase64);
          } catch (err) {
            reject(err);
          }
        };

        img.onerror = (err) =>
          reject(new Error("Failed to load image for compression"));
        img.src = base64;
      } catch (err) {
        reject(err);
      }
    });
  };

  /**
   * Fetch the user's height (from profile) and compute their ideal weight range
   * using BMI 19 (lower) and BMI 23 (upper) of the WHO normal range (18.5?24.9).
   * Formula: idealWeight (kg) = BMI ? (heightInMeters)?
   * Updates `idealWeight` state so the share card / visible card can show it.
   */
  const refreshIdealWeight = async () => {
    try {
      if (!user?.email) return;
      const profileData = await getProfile(user.email);
      const heightCm = parseFloat(profileData?.data?.height);
      if (!heightCm || heightCm < 50 || heightCm > 250) {
        setIdealWeight(null);
        return;
      }
      const heightM = heightCm / 100;
      const idealMin = 19 * heightM * heightM;
      const idealMax = 23 * heightM * heightM;
      setIdealWeight({
        min: Math.round(idealMin * 100) / 100, // BMI 19 lower bound
        value: Math.round(idealMax * 100) / 100, // BMI 23 upper bound
        unit: "kg",
        heightCm: Math.round(heightCm),
      });
    } catch (_) {
      /* non-critical ? share card just won't show ideal weight */
    }
  };

  /**
   * Trigger reverse progress modal after weight save
   * Checks if user's weight moved in wrong direction (reverse progress)
   * and shows personalized tips if needed
   */
  // Weight capture state + save pipeline (hooks/useWeightCapture.js)
  const {
    weightResult,
    setWeightResult,
    savedWeightId,
    setSavedWeightId,
    savedWeightIdRef,
    weightDiff,
    setWeightDiff,
    showWeightCelebration,
    setShowWeightCelebration,
    weightCelebrationMessage,
    weightEntrySaved,
    setWeightEntrySaved,
    pendingWeightImage,
    setPendingWeightImage,
    showWeightProgressModal,
    setShowWeightProgressModal,
    weightProgressCheck,
    lastWeight,
    isEditingWeight,
    setIsEditingWeight,
    editWeightValue,
    setEditWeightValue,
    isSavingWeightEdit,
    weightEditError,
    showDuplicateWeightModal,
    setShowDuplicateWeightModal,
    duplicateWeightInfo,
    setDuplicateWeightInfo,
    pendingWeightSaveData,
    setPendingWeightSaveData,
    saveWeightEntry,
    performWeightSave,
    handleWeightEditSave,
    fetchLastWeight,
    clearWeightState,
  } = useWeightCapture({
    user,
    apiBaseUrl,
    foodCaptureIdRef,
    captureLocationByIdRef,
    setAlertModal,
    setSaveLoading,
    setLoadingState,
    setBmrUpdateKey,
    handleLeaderboardRefresh,
    setError,
    refreshIdealWeight,
    onLocationPermissionNeeded: () => setMediaPermissionNeeded("location"),
  });

  // Ref-sync: keep weightResultRef current so mount-only resume listener can
  // read the latest value without stale closure.
  useEffect(() => {
    weightResultRef.current = weightResult;
  }, [weightResult]);

  // Pre-capture the weight share image in the background as soon as the result
  // card is rendered. Tap -> share sheet then skips html2canvas entirely.
  useEffect(() => {
    cachedWeightShareDataUrlRef.current = null;
    if (imageType !== "weight" || !weightResult || !imagePreview) return;
    let cancelled = false;
    const t = setTimeout(() => {
      if (!weightAnalysisShareRef.current) return;
      precaptureShareImage(weightAnalysisShareRef.current).then((dataUrl) => {
        if (!cancelled) cachedWeightShareDataUrlRef.current = dataUrl;
      });
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    imageType,
    weightResult,
    imagePreview,
    savedProfileImage,
    sharePhotoBase64,
    idealWeight,
    weightDiff,
  ]);

  /**
   * Handle manual weight entry from modal
   */
  const handleManualWeightSave = async (manualData) => {
    try {
      setShowManualWeightModal(false); // Close modal first
      setLoadingState("saving");
      setSaveLoading(true); // Show saving overlay
      setImageType("weight"); // Ensure weight type is set

      await saveWeightEntry(
        {
          weightValue: manualData.weightValue,
          unit: manualData.unit,
          bmi: null,
          bodyFat: null,
          muscleMass: null,
          bmr: manualData.bmr || null,
        },
        currentWeightImage,
      );

      setCurrentWeightImage(null);
      setLoading(false);
    } catch (err) {
      console.error("? Manual weight save error:", err);
      throw err; // Re-throw to show error in modal
    }
  };

  /** Determine meal type label from a Date object based on hour */
  const getMealTypeFromTime = (date) => {
    const h = (date || new Date()).getHours();
    if (h < 10) return "Breakfast";
    if (h < 14) return "Lunch";
    if (h < 18) return "Dinner";
    return "Snack";
  };

  /**
   * Returns the two alt-switch buttons for a given modal type (the other two options).
   * Used to render "No, it's X" inside each auto-opened modal.
   */
  const getAltSwitchButtons = (currentType) => {
    const now = new Date();
    return [
      currentType !== "food" && {
        label: "Food",
        icon: "??",
        sub: `It's ${getMealTypeFromTime(now).toLowerCase()} time`,
        onClick: () => {
          setShowManualWeightModal(false);
          setShowManualEducationModal(false);
          setManualMealType(getMealTypeFromTime(now));
          setShowManualFoodModal(true);
        },
      },
      currentType !== "weight" && {
        label: "Weight",
        icon: "??",
        sub: weightWindow
          ? `${weightWindow.start?.slice(0, 5)}?${weightWindow.end?.slice(
              0,
              5,
            )}`
          : null,
        onClick: () => {
          setShowManualFoodModal(false);
          setShowManualEducationModal(false);
          fetchLastWeight();
          setCurrentWeightImage(null);
          setShowManualWeightModal(true);
        },
      },
      currentType !== "education" && {
        label: "Education",
        icon: "??",
        sub: educationWindow
          ? `${educationWindow.start?.slice(0, 5)}?${educationWindow.end?.slice(
              0,
              5,
            )}`
          : null,
        onClick: () => {
          setShowManualFoodModal(false);
          setShowManualWeightModal(false);
          setShowManualEducationModal(true);
        },
      },
    ].filter(Boolean);
  };

  /** When AI is unavailable, auto-open the best manual entry modal based on time windows */
  const openBestManualModal = () => {
    setError(null); // clear AI Unavailable card ? modal handles the UI
    const now = imageTimestamp ? new Date(imageTimestamp) : new Date();
    const mins = now.getHours() * 60 + now.getMinutes();

    const inWindow = (win) => {
      if (!win?.start || !win?.end) return false;
      const [sh, sm] = win.start.split(":").map(Number);
      const [eh, em] = win.end.split(":").map(Number);
      return mins >= sh * 60 + sm && mins <= eh * 60 + em;
    };

    if (inWindow(weightWindow)) {
      fetchLastWeight();
      setCurrentWeightImage(null);
      setShowManualWeightModal(true);
    } else if (inWindow(educationWindow)) {
      setShowManualEducationModal(true);
    } else {
      // Default ? food
      setManualMealType(getMealTypeFromTime(now));
      setShowManualFoodModal(true);
    }
  };

  /** Fetch the user's most recent weight entry for the hint card */

  /**
   * Handle manual food entry from modal (used when AI is unavailable)
   */
  const handleManualFoodSave = async (manualData) => {
    try {
      setShowManualFoodModal(false);
      setError(null);
      setImageType("food");
      setLoadingState("saving");
      setSaveLoading(true);

      // Build detailedItems ? either a full plate (multiple) or a single food
      let detailedItems;
      let totalNutrition;
      let categoryName;

      if (manualData.isPlate && Array.isArray(manualData.items)) {
        detailedItems = manualData.items.map((f) => ({
          name: f.name,
          portionDescription: "1 serving",
          estimatedWeight: "Unknown",
          calories: f.calories ?? 0,
          protein: f.protein ?? 0,
          carbs: f.carbs ?? 0,
          fat: f.fat ?? 0,
          fiber: f.fiber ?? 0,
          nutrition: {
            calories: f.calories ?? 0,
            protein: f.protein ?? 0,
            carbs: f.carbs ?? 0,
            fat: f.fat ?? 0,
            fiber: f.fiber ?? 0,
          },
        }));
        totalNutrition =
          manualData.total ||
          detailedItems.reduce(
            (acc, f) => ({
              calories: acc.calories + f.calories,
              protein: acc.protein + f.protein,
              carbs: acc.carbs + f.carbs,
              fat: acc.fat + f.fat,
              fiber: acc.fiber + f.fiber,
            }),
            { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 },
          );
        categoryName = manualData.plateName || "Mixed Plate";
      } else {
        detailedItems = [
          {
            name: manualData.foodName,
            portionDescription: manualData.portion,
            estimatedWeight: "Unknown",
            calories: manualData.calories,
            protein: manualData.protein,
            carbs: manualData.carbs,
            fat: manualData.fat,
            fiber: manualData.fiber,
            nutrition: {
              calories: manualData.calories,
              protein: manualData.protein,
              carbs: manualData.carbs,
              fat: manualData.fat,
              fiber: manualData.fiber,
            },
          },
        ];
        totalNutrition = {
          calories: manualData.calories,
          protein: manualData.protein,
          carbs: manualData.carbs,
          fat: manualData.fat,
          fiber: manualData.fiber,
        };
        categoryName = manualData.foodName;
      }

      const result = {
        nutrition: totalNutrition,
        category: { name: categoryName },
        source: "manual",
        isRealData: true,
        isManualEntry: true,
        itemCount: detailedItems.length,
        confidence: "high",
        detailedItems,
        loggedAt: new Date().toISOString(),
      };

      setNutritionData(result);

      let actualUserId = user?.id;
      if (!actualUserId) {
        actualUserId = await getUserId(user);
      }

      await performNutritionSave({
        userId: actualUserId,
        imagePath: "manual-entry",
        imageBase64: null,
        analysisResult: result,
        deviceInfo: window.navigator.userAgent,
        userEmail: user?.email || user?.Email || "unknown",
        captureTimestamp: null,
      });
    } catch (err) {
      console.error("? Manual food save error:", err);
      throw err;
    } finally {
      setSaveLoading(false);
    }
  };

  // -- PR-E / ADR-0003 � Unknown share viewer Retry / Edit actions -----------

  // Convert a stored base64 image back into a File for Gemini re-analysis.
  const base64ToImageFile = (b64, filename = "capture.jpg") => {
    const dataUrl = b64.startsWith("data:")
      ? b64
      : `data:image/jpeg;base64,${b64}`;
    const [meta, content] = dataUrl.split(",");
    const mime = (meta.match(/data:(.*?);/) || [, "image/jpeg"])[1];
    const bin = atob(content);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], filename, { type: mime });
  };

  // Build the analysisResult envelope extractNutrition() understands from a
  // SmartFoodSearchModal manual payload (single food or plate).
  const buildAnalysisFromManualFood = (m) => buildManualFoodAnalysis(m);

  // Retry: re-run Gemini on the stored image and, if confident, promote the
  // capture unknown ? food. Still-low-confidence keeps the row as unknown.
  const handleUnknownShareRetry = async () => {
    const { captureId, imageBase64 } = unknownShareView;
    if (!captureId || !imageBase64 || !user?.id) return;
    setUnknownShareView((v) => ({ ...v, retrying: true, error: null }));
    let reservationId = null;
    const creditsEnabled = isFlagEnabled("ff.ai-credits");
    try {
      if (creditsEnabled) {
        const reserved = await reserveAiCredit({ userId: user.id, apiBaseUrl });
        if (!reserved?.allowed || !reserved.reservationId) {
          setUnknownShareView((v) => ({
            ...v,
            retrying: false,
            error: reserveFailureMessage(reserved?.reason),
          }));
          return;
        }
        reservationId = reserved.reservationId;
      }

      const file = base64ToImageFile(imageBase64);

      // Same orchestrate path as Manual Entry AI Mode; credit-gated when flag ON.
      const detectedType = await orchestrateAnalyzeImage(file, {
        captureId: String(captureId),
        userId: user
          ? String((await getUserId(user).catch(() => null)) || user.id)
          : null,
        userName: user?.userName || user?.username || user?.name || null,
        userEmail: user?.email || user?.Email || null,
        reservationId,
        creditGated: Boolean(creditsEnabled && !!reservationId),
      });

      const creditPayload = {
        imageType: detectedType.type,
        type: detectedType.type,
        confidence: detectedType.confidence,
        defaulted: detectedType.details?.defaulted === true,
        error: detectedType.details?.error || null,
        details: detectedType.details,
        fastNutrition: detectedType.fastNutrition,
      };
      const settleRetryCredit = async () => {
        if (!creditsEnabled || !reservationId) return;
        await confirmAiCredit({
          userId: user.id,
          reservationId,
          analysisResult: creditPayload,
          apiBaseUrl,
        }).catch(() => {});
      };

      if (detectedType.type === "food") {
        const analysis = detectedType.details;
        if (!hasRecognizedFood(analysis)) {
          if (creditsEnabled && !!reservationId) {
            await releaseReservedAiCredit({
              userId: user.id,
              reservationId,
              apiBaseUrl,
              reason: "unknown_share_food_unrecognized",
            });
          }
          setUnknownShareView((v) => ({
            ...v,
            retrying: false,
            error: "Still couldn't recognise it — try Edit instead.",
          }));
          return;
        }
        const analysisResult = buildAnalysisFromGeminiAnalysis(analysis);
        const allowShake = await allowHerbalifeShakePost({
          userId: user.id,
          analysisResult,
        });
        if (!allowShake) {
          setUnknownShareView((v) => ({ ...v, retrying: false }));
          return;
        }
        const promoteResult = await promoteUnknownToFood({
          captureId,
          viewerUserId: user.id,
          analysisResult,
          originalCapturedAt: unknownShareView.createdAt ?? null,
        });
        await settleRetryCredit();
        seedMealAfterPromotion({
          ownerUserId: user.id,
          result: promoteResult,
          analysisResult,
          capturedAt: unknownShareView.createdAt ?? null,
        });
        setUnknownShareView((v) => ({ ...v, open: false, retrying: false }));
        showToast("Saved to your diary");
        triggerNutritionRefresh({ immediate: true, source: "unknown-retry" });
      } else if (
        detectedType.type === "weight" &&
        detectedType.details?.weightValue
      ) {
        const weightValue = detectedType.details.weightValue;
        const unit = detectedType.details.unit || "kg";
        await updatePendingCaptureType(
          Promise.resolve({ id: captureId }),
          "weight",
        );
        await settleRetryCredit();
        setUnknownShareView((v) => ({ ...v, open: false, retrying: false }));
        showToast(`Weight ${weightValue} ${unit} saved`);
      } else if (detectedType.type === "education") {
        await updatePendingCaptureType(
          Promise.resolve({ id: captureId }),
          "education",
        );
        await settleRetryCredit();
        setUnknownShareView((v) => ({ ...v, open: false, retrying: false }));
        showToast("Education session saved");
      } else if (detectedType.type === "smartwatch") {
        await updatePendingCaptureType(
          Promise.resolve({ id: captureId }),
          "smartwatch",
        );
        await settleRetryCredit();
        setUnknownShareView((v) => ({ ...v, open: false, retrying: false }));
        showToast("Activity saved");
      } else {
        // other / unknown — still a completed classification → charge
        await settleRetryCredit();
        setUnknownShareView((v) => ({
          ...v,
          retrying: false,
          error: "Still couldn't recognise it — try Edit instead.",
        }));
      }
    } catch (e) {
      if (creditsEnabled && !!reservationId) {
        await releaseReservedAiCredit({
          userId: user.id,
          reservationId,
          apiBaseUrl,
          reason: "unknown_share_retry_failed",
        });
      }
      setUnknownShareView((v) => ({
        ...v,
        retrying: false,
        error: "Couldn't analyse the photo — try Edit instead.",
      }));
    }
  };

  // Edit: open SmartFoodSearchModal whose save promotes the capture to food.
  const handleUnknownShareEdit = () => {
    if (!unknownShareView.captureId) return;
    setShareEditView({ open: true, captureId: unknownShareView.captureId });
  };

  // Delete: soft-delete the unknown capture (2026-06-09).
  // Updated to use undo pattern (shows banner for 10s).
  const handleUnknownShareDelete = async () => {
    const { captureId, imageBase64 } = unknownShareView;
    if (!captureId || !user?.id) return;
    setUnknownShareView((v) => ({ ...v, retrying: true, error: null }));
    try {
      await deleteCapture({ captureId, userId: user.id });
      setUnknownShareView((v) => ({ ...v, open: false, retrying: false }));
      // Show undo banner
      setUnknownShareUndo({
        captureId,
        userId: user.id,
        imageBase64,
        expiresAt: Date.now() + UNDO_SECONDS * 1000,
      });
    } catch (e) {
      setUnknownShareView((v) => ({
        ...v,
        retrying: false,
        error: "Couldn't delete � please try again.",
      }));
    }
  };

  const handleShareEditSave = async (manualData) => {
    const { captureId } = shareEditView;
    if (!captureId || !user?.id) return;
    let analysisResult;
    try {
      analysisResult = buildAnalysisFromManualFood(manualData);
    } catch (e) {
      showToast("Couldn't save — please try again");
      return;
    }
    const allowShake = await allowHerbalifeShakePost({
      userId: user.id,
      analysisResult,
    });
    if (!allowShake) return;
    // Close immediately; promote continues in background.
    setShareEditView({ open: false, captureId: null });
    setUnknownShareView((v) => ({ ...v, open: false }));
    showToast("Saved to your diary");
    void promoteUnknownToFood({
      captureId,
      viewerUserId: user.id,
      analysisResult,
      originalCapturedAt: unknownShareView.createdAt ?? null,
    })
      .then((result) => {
        seedMealAfterPromotion({
          ownerUserId: user.id,
          result,
          analysisResult,
          capturedAt: unknownShareView.createdAt ?? null,
        });
        triggerNutritionRefresh({ immediate: true, source: "unknown-edit" });
      })
      .catch(() => {
        showToast("Couldn't save — please try again");
      });
  };

  /**
   * Persist smartwatch / fitness-app screenshot activity without mounting UI.
   */
  const saveWatchActivityLog = async ({
    userId,
    imageBase64,
    caloriesBurned,
    source,
    captureId,
  }) => {
    const storageImage = imageBase64
      ? await toStorageThumbnail(imageBase64)
      : null;
    const response = await fetch(`${apiBaseUrl}/api/education/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        imageBase64: storageImage,
        platform: source || "Smartwatch",
        topic: `Calories Burned: ${caloriesBurned || 0} kcal`,
        confidence: 0.9,
        deviceInfo: window.navigator.userAgent,
        clientTimestamp: new Date().toISOString(),
        clientTimezoneOffset: new Date().getTimezoneOffset(),
        captureId: captureId || undefined,
      }),
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || "Failed to save activity log");
    }
    return data;
  };

  /**
   * Background AI after user taps Analyze on the capture classify sheet.
   * Closes the sheet first; results land in Diary (analyzing badge → typed row).
   * Credits: confirm only on successful food recognition; otherwise release.
   */
  const startBackgroundCaptureAi = useCallback(
    ({ captureId, imageBase64, userId: uid, reservationId = null }) => {
      const ownerUserId = uid || user?.id || null;
      const hasReservedCredit =
        isFlagEnabled("ff.ai-credits") && !!reservationId;
      if (!captureId || !imageBase64) {
        if (hasReservedCredit && ownerUserId) {
          void releaseReservedAiCredit({
            userId: ownerUserId,
            reservationId,
            apiBaseUrl,
            reason: "missing_capture_inputs",
          });
        }
        console.error(
          "[Background AI] missing captureId or imageBase64 — orchestrate skipped",
          {
            hasReservedCredit,
            ownerUserId,
            reservationId,
          },
        );
        return;
      }

      markCaptureAnalyzing(captureId, {
        ownerUserId,
        imageBase64,
        capturedAt: new Date().toISOString(),
        currentAttempt: 1,
        totalAttempts: 3,
      });
      triggerNutritionRefresh({
        immediate: true,
        source: "capture-ai-started",
      });

      void (async () => {
        const pendingSharePromise = Promise.resolve({ id: captureId });
        let file;
        try {
          file = base64ToImageFile(imageBase64);
        } catch (err) {
          console.error("[Background AI] file build failed:", err);
          if (hasReservedCredit && ownerUserId) {
            await releaseReservedAiCredit({
              userId: ownerUserId,
              reservationId,
              apiBaseUrl,
              reason: "image_file_build_failed",
            });
          }
          updatePendingCaptureType(pendingSharePromise, "unknown");
          clearCaptureAnalyzing(captureId);
          return;
        }

        let detectedType;
        try {
          const dbOwnerUserId =
            user && ownerUserId === user.id
              ? (await getUserId(user).catch(() => null)) || ownerUserId
              : ownerUserId;

          detectedType = await orchestrateAnalyzeImage(file, {
            userId: dbOwnerUserId ? String(dbOwnerUserId) : null,
            userName: user?.userName || user?.username || user?.name || null,
            userEmail: user?.email || user?.Email || null,
            captureId: String(captureId),
            reservationId,
            creditGated: hasReservedCredit,
            onAttempt: ({ attempt, total }) => {
              markCaptureAnalyzing(captureId, {
                ownerUserId,
                currentAttempt: attempt,
                totalAttempts: total,
              });
            },
          });
        } catch (orchErr) {
          console.error("[Background AI] orchestrate failed:", orchErr);
          if (hasReservedCredit && ownerUserId) {
            await releaseReservedAiCredit({
              userId: ownerUserId,
              reservationId,
              apiBaseUrl,
              reason: "orchestrate_failed",
            });
          }
          updatePendingCaptureType(pendingSharePromise, "unknown");
          clearCaptureAnalyzing(captureId);
          triggerNutritionRefresh({
            immediate: true,
            source: "capture-analysis-failed",
          });
          return;
        }

        const analysisPayload = {
          imageType: detectedType?.type,
          type: detectedType?.type,
          confidence: detectedType?.confidence,
          defaulted: detectedType?.details?.defaulted === true,
          error: detectedType?.details?.error || null,
          details: detectedType?.details,
          fastNutrition: detectedType?.fastNutrition,
        };
        const foodOk =
          detectedType?.type === "food" &&
          hasRecognizedFood(detectedType.details);

        const settleCredit = async () => {
          if (!hasReservedCredit || !ownerUserId) return;
          // Confirm with result — backend deducts for completed classifications
          // (including other) and releases only on technical-failure shaped payloads.
          await confirmAiCredit({
            userId: ownerUserId,
            reservationId,
            analysisResult: analysisPayload,
            apiBaseUrl,
          }).catch(() => {});
        };

        const releaseCredit = async (reason) => {
          if (!hasReservedCredit || !ownerUserId) return;
          await releaseReservedAiCredit({
            userId: ownerUserId,
            reservationId,
            apiBaseUrl,
            reason,
          });
        };

        try {
          if (foodOk) {
            const analysisResult = buildAnalysisFromGeminiAnalysis(
              detectedType.details,
            );
            const allowShake = await allowHerbalifeShakePost({
              userId: ownerUserId,
              analysisResult,
            });
            if (!allowShake) {
              await releaseCredit("shake_repost_declined");
              updatePendingCaptureType(pendingSharePromise, "unknown");
              clearCaptureAnalyzing(captureId);
              return;
            }
            const promoteResult = await promoteUnknownToFood({
              captureId,
              viewerUserId: ownerUserId,
              analysisResult,
              originalCapturedAt: null,
            });
            // Charge only after diary save succeeds — avoids Other + 1 credit.
            await settleCredit();
            seedMealAfterPromotion({
              ownerUserId,
              result: promoteResult,
              analysisResult,
            });
            clearCaptureAnalyzing(captureId);
            triggerNutritionRefresh({
              immediate: true,
              source: "capture-food-saved",
            });
            void refreshDailyWellnessScoreAfterSave({
              user,
              userId: ownerUserId,
              apiBaseUrl,
            });
            showToast("Food saved to Diary");
            return;
          }

          if (
            detectedType?.type === "weight" &&
            detectedType.details?.weightValue
          ) {
            await saveWeight({
              userId: ownerUserId,
              weightValue: detectedType.details.weightValue,
              unit: detectedType.details.unit || "kg",
              captureId,
              imageBase64ToSave: imageBase64,
            });
            await settleCredit();
            clearCaptureAnalyzing(captureId);
            triggerNutritionRefresh({
              immediate: true,
              source: "capture-weight-saved",
            });
            void refreshDailyWellnessScoreAfterSave({
              user,
              userId: ownerUserId,
              apiBaseUrl,
            });
            showToast("Weight saved to Diary");
            return;
          }

          if (detectedType?.type === "education") {
            await saveEducationLog(
              {
                platform: detectedType.details?.platform || "Online Meeting",
                topic: detectedType.details?.topic || "Education Meeting",
                confidence: detectedType.confidence,
              },
              imageBase64,
              null,
              null,
              captureId,
              { silent: true },
            );
            await settleCredit();
            clearCaptureAnalyzing(captureId);
            triggerNutritionRefresh({
              immediate: true,
              source: "capture-education-saved",
            });
            void refreshDailyWellnessScoreAfterSave({
              user,
              userId: ownerUserId,
              apiBaseUrl,
            });
            return;
          }

          if (detectedType?.type === "smartwatch") {
            await saveWatchActivityLog({
              userId: ownerUserId,
              imageBase64,
              caloriesBurned: detectedType.details?.caloriesBurned || 0,
              source: detectedType.details?.source || "Smartwatch",
              captureId,
            });
            await settleCredit();
            clearCaptureAnalyzing(captureId);
            triggerNutritionRefresh({
              immediate: true,
              source: "capture-watch-saved",
            });
            void refreshDailyWellnessScoreAfterSave({
              user,
              userId: ownerUserId,
              apiBaseUrl,
            });
            return;
          }

          // No domain save for unknown/other — do not permanently consume credit.
          await releaseCredit(
            detectedType?.details?.defaulted === true
              ? "orchestrate_defaulted"
              : "capture_unidentified",
          );
          updatePendingCaptureType(pendingSharePromise, "unknown");
          clearCaptureAnalyzing(captureId);
          triggerNutritionRefresh({
            immediate: true,
            source: "capture-unknown",
          });
          showToast("Couldn’t identify — open Diary to log manually");
        } catch (saveErr) {
          console.error("[Background AI] save failed:", saveErr);
          await releaseCredit("capture_save_failed");
          updatePendingCaptureType(pendingSharePromise, "unknown");
          clearCaptureAnalyzing(captureId);
          triggerNutritionRefresh({
            immediate: true,
            source: "capture-ai-save-failed",
          });
        }
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- App helpers / setters are stable for this capture lifecycle
    [
      user,
      apiBaseUrl,
      markCaptureAnalyzing,
      clearCaptureAnalyzing,
      updatePendingCaptureType,
      triggerNutritionRefresh,
      showToast,
    ],
  );

  /**
   * Save education meeting log to database (AUTO-SAVE)
   * @param {Object} educationData - { platform, topic, confidence, participantCount }
   * @param {string} imageBase64 - Base64 encoded image
   * @param {Object|null} selectedClub - Selected club (optional)
   * @param {string|null} captureTimestamp - EXIF/capture timestamp passed directly to avoid stale state
   */
  const saveEducationLog = async (
    educationData,
    imageBase64,
    selectedClub = null,
    captureTimestamp = null,
    captureId = null,
    { silent = false } = {},
  ) => {
    try {
      debugLog("?? Auto-saving education log:", educationData);

      // Get the actual database UserId
      let userId = user?.id;
      if (!userId) {
        userId = await getUserId(user);
      }

      if (!userId) {
        throw new Error("User not authenticated or not found in database");
      }

      // Resolve GPS + nutrition-center attendance. Prefer capture-time stash when present.
      const captureIdForLoc = foodCaptureIdRef.current
        ? String(foodCaptureIdRef.current)
        : null;
      const stashedLocation = captureIdForLoc
        ? captureLocationByIdRef.current.get(captureIdForLoc)
        : null;
      let locationFields = stashedLocation
        ? stripLocationDiagnostics(stashedLocation)
        : {};
      let gpsDenied = false;
      if (!locationFields.latitude || !locationFields.longitude) {
        const resolved = await resolveLocationFields(apiBaseUrl, userId);
        const {
          permissionDenied,
          locationStatus,
          locationErrorCode,
          locationErrorDetail,
          locationLatencyMs,
          geocodeOk,
          ...fields
        } = resolved;
        gpsDenied = !!permissionDenied;
        locationFields = {
          ...locationFields,
          ...stripLocationDiagnostics(fields),
        };
        console.warn("[EDU-SAVE-LOCATION]", {
          status: locationStatus,
          errorCode: locationErrorCode,
          errorDetail: locationErrorDetail,
          latencyMs: locationLatencyMs,
          geocodeOk,
          usedCaptureTimeLocation: false,
          captureId: captureIdForLoc,
        });
      } else {
        console.warn("[EDU-SAVE-LOCATION]", {
          status: "success",
          usedCaptureTimeLocation: true,
          captureId: captureIdForLoc,
          hasCoords: true,
        });
      }
      if (gpsDenied) {
        // Soft notice only — never Allow Again / Exit (App Store 5.1.1(iv)).
        setMediaPermissionNeeded("location");
      }

      // selectedClub (from club-selection modal) overrides the auto-detected club.
      const finalCenterId =
        selectedClub?.id || locationFields.nutritionCenterId;
      const finalCenterName =
        selectedClub?.center_name || locationFields.centerName;
      const finalPlatform =
        locationFields.attendanceType === "club"
          ? "Club"
          : educationData.platform;

      // Use captureTimestamp (passed directly) ? imageTimestamp state ? current time
      // Using the direct parameter avoids reading stale React state
      const logTimestamp =
        captureTimestamp || imageTimestamp || new Date().toISOString();
      debugLog(
        "?? Education log timestamp:",
        logTimestamp,
        captureTimestamp
          ? "(from EXIF param)"
          : imageTimestamp
            ? "(from state)"
            : "(current time)",
      );

      const storageImage = imageBase64
        ? await toStorageThumbnail(imageBase64)
        : null;

      const response = await fetch(`${apiBaseUrl}/api/education/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId,
          imageBase64: storageImage,
          platform: finalPlatform,
          topic: educationData.topic,
          confidence: educationData.confidence,
          participantCount: educationData.participantCount || null,
          deviceInfo: window.navigator.userAgent,
          clientTimestamp: new Date().toISOString(),
          clientTimezoneOffset: new Date().getTimezoneOffset(),
          latitude: locationFields.latitude,
          longitude: locationFields.longitude,
          attendanceType: locationFields.attendanceType,
          nutritionCenterId: finalCenterId,
          centerName: finalCenterName,
          imageTimestamp: logTimestamp, // Pass EXIF timestamp to backend
          city: locationFields.city,
          village: locationFields.village,
          // PR 6 � captureId is passed explicitly as a param so it is always
          // the value resolved BEFORE the GPS / geocoding awaits, not the
          // potentially-stale ref value read after several async hops.
          captureId: captureId || foodCaptureIdRef.current || undefined,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to save education log");
      }

      debugLog("? Education log auto-saved successfully:", data.id);

      // Refresh discipline scores and leaderboards after education save
      handleLeaderboardRefresh();

      debugLog(
        `   ?? Attendance: ${locationFields.attendanceType.toUpperCase()}`,
      );
      if (finalCenterName) {
        debugLog(`   ?? Club: ${finalCenterName}`);
      }
      if (educationData.participantCount) {
        debugLog(`   ?? Participants: ${educationData.participantCount}`);
      }
      if (data.isOnTime !== undefined) {
        const status = data.isOnTime
          ? "? ON-TIME (Present)"
          : "?? LATE (Absent)";
        debugLog(`   ? Timing: ${status}`);
        debugLog(
          `   ?? Upload Time: ${data.uploadTime} (Window: ${data.timeWindow?.start}-${data.timeWindow?.end})`,
        );
      }
      setSaveLoading(false);
      setLoadingState("idle");
    } catch (error) {
      console.error("? Failed to auto-save education log:", error);
      if (!silent) {
        setError(
          error.message || "Failed to save education log. Please try again.",
        );
      }
      setSaveLoading(false);
      setLoadingState("idle");
    }
  };

  // Handle club selection from modal
  const handleClubSelection = async (selectedCenter) => {
    debugLog("?? Club selected:", selectedCenter);
    setShowClubSelectionModal(false);

    // Handle education attendance
    if (pendingEducationData) {
      setSaveLoading(true);
      setLoadingState("saving");
      await saveEducationLog(
        pendingEducationData.educationData,
        pendingEducationData.imageBase64,
        selectedCenter,
        pendingEducationData.captureTimestamp || null,
        pendingEducationData.captureId || null,
      );
      setPendingEducationData(null);
      return;
    }

    // Handle weight save
    if (pendingWeightData) {
      setSaveLoading(true);
      setLoadingState("saving");

      const { weightData, imageBase64, attendance, captureTimestamp } =
        pendingWeightData;

      // Get userId
      let userId = user?.id;
      if (!userId) {
        userId = await getUserId(user);
      }

      const payload = {
        userId,
        weightValue: weightData.weightValue,
        unit: weightData.unit,
        bmi: weightData.bmi,
        bodyFat: weightData.bodyFat,
        muscleMass: weightData.muscleMass,
        bmr: weightData.bmr,
        imageBase64ToSave: imageBase64,
        clientTimestamp: captureTimestamp || new Date().toISOString(),
        clientTimezoneOffset: new Date().getTimezoneOffset(),
        captureId: foodCaptureIdRef.current || undefined,
        // Add selected club location
        latitude: attendance.latitude,
        longitude: attendance.longitude,
        attendanceType: "club",
        nutritionCenterId: selectedCenter.id,
        centerName: selectedCenter.center_name,
      };

      // Reverse-geocode to city + village
      const { city, village } = await fetchCityVillage(
        attendance.latitude,
        attendance.longitude,
      );
      payload.city = city;
      payload.village = village;

      // Continue with weight save
      try {
        const response = await fetch(`${apiBaseUrl}/api/weight/save`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
          debugLog("? Weight validation failed:", data.validation);
          setAlertModal({
            isOpen: true,
            title: data.validation?.title || "Weight Entry Issue",
            message:
              data.validation?.message ||
              data.message ||
              "Failed to save weight entry",
            type: data.validation?.severity || "warning",
          });
          setSaveLoading(false);
          setLoadingState("idle");
          setPendingWeightData(null);
          return;
        }

        debugLog("? Weight entry saved successfully:", data.id);

        if (data?.id) {
          setSavedWeightId(data.id);
          savedWeightIdRef.current = data.id;
        }

        setSaveLoading(false);
        setLoadingState("idle");
        setPendingWeightData(null);

        handleLeaderboardRefresh();
        await triggerReverseProgressModal(userId, data?.id || null);
      } catch (error) {
        console.error("? Error saving weight:", error);
        setAlertModal({
          isOpen: true,
          title: "Save Failed",
          message: "Failed to save weight entry. Please try again.",
          type: "error",
        });
        setSaveLoading(false);
        setLoadingState("idle");
        setPendingWeightData(null);
      }
      return;
    }

    // Handle food save
    if (pendingFoodData) {
      setSaveLoading(true);
      setLoadingState("saving");

      const { saveData, attendance, captureId } = pendingFoodData;

      const clubLocationFields = {
        latitude: attendance.latitude,
        longitude: attendance.longitude,
        attendanceType: "club",
        nutritionCenterId: selectedCenter.id,
        centerName: selectedCenter.center_name,
      };

      // Reverse-geocode to city + village
      const { city, village } = await fetchCityVillage(
        attendance.latitude,
        attendance.longitude,
      );
      clubLocationFields.city = city;
      clubLocationFields.village = village;

      // Continue with food save
      try {
        const saveRes = await saveNutritionAnalysis({
          ...saveData,
          ...clubLocationFields,
          captureId: captureId || undefined,
        });

        // saveNutritionAnalysis returns data directly, not { ok, data }
        // Success is indicated by not throwing an error
        debugLog("? Nutrition analysis saved successfully:", saveRes);

        // Store meal ID for auto-save updates
        setSavedNutritionMealId(saveRes.id || saveRes.insertId);

        setSaveLoading(false);
        setLoadingState("idle");
        setPendingFoodData(null);
        setShowClubSelectionModal(false);

        // Refresh data
        handleLeaderboardRefresh();

        // Trigger nutrition refresh for home screen cards
        triggerNutritionRefresh({ immediate: true, source: "club-modal-save" });
      } catch (error) {
        console.error("? Error saving nutrition:", error);
        setAlertModal({
          isOpen: true,
          title: "Save Failed",
          message:
            error.message ||
            "Failed to save nutrition analysis. Please try again.",
          type: "error",
        });
        setSaveLoading(false);
        setLoadingState("idle");
        setPendingFoodData(null);
        setShowClubSelectionModal(false);
      }
      return;
    }
  };

  // Helper function to perform nutrition save
  const performNutritionSave = async (
    saveData,
    {
      silent = false,
      captureId: boundCaptureId = null,
      pendingSharePromise: boundPendingSharePromise = null,
    } = {},
  ) => {
    const saveStart = Date.now();
    let resolvedCaptureId = boundCaptureId ?? foodCaptureIdRef.current;
    const useGlobalCaptureRefs =
      boundCaptureId == null && boundPendingSharePromise == null;
    try {
      debugLog("?? [App] Starting nutrition save:", {
        userId: saveData.userId,
        imagePath: saveData.imagePath,
        hasImageBase64: !!saveData.imageBase64,
      });
      if (!silent) setSaveLoading(true);
      // Stage 8 � performNutritionSave entered
      _ctLog(8, "performNutritionSave entered", {
        userId: saveData.userId,
        hasImageBase64: !!saveData.imageBase64,
        hasCaptureTimestamp: !!saveData.captureTimestamp,
      });

      // Await the captures POST if it hasn't resolved yet, so captureId is
      // always populated before saveNutritionAnalysis fires.  Without this,
      // a fast Gemini response races ahead of a slow /captures network call
      // and captureId arrives as null ? the backend INSERTs a new row instead
      // of UPDATing the pre-created pending row ? two records in the DB.
      const pendingSharePromise =
        boundPendingSharePromise ?? pendingSharePromiseRef.current;
      if (pendingSharePromise) {
        const share = await pendingSharePromise;
        if (share && !resolvedCaptureId) {
          resolvedCaptureId = share.id;
        }
        if (useGlobalCaptureRefs) {
          pendingSharePromiseRef.current = null;
        }
      }
      // Stage 9 � pendingSharePromise resolved (captureId now settled)
      _ctLog(9, "pendingSharePromise settled", {
        captureIdAfterSettle: resolvedCaptureId ?? "null",
        pendingShareRefCleared: useGlobalCaptureRefs
          ? pendingSharePromiseRef.current == null
          : true,
      });

      // Prefer capture-time location (already on captures_table). Only re-resolve
      // GPS when the first save had no coords — avoids missing club/city when the
      // later domain save races or GPS fails the second time.
      const captureIdForLoc = resolvedCaptureId
        ? String(resolvedCaptureId)
        : null;
      const stashedLocation = captureIdForLoc
        ? captureLocationByIdRef.current.get(captureIdForLoc)
        : null;
      const _gpsStart = Date.now();
      _ctLog(10, "GPS started", {
        hasCaptureTimeLocation: !!(
          stashedLocation?.latitude && stashedLocation?.longitude
        ),
      });
      let clubLocationFields = stashedLocation
        ? stripLocationDiagnostics(stashedLocation)
        : {};
      let gpsDenied = false;
      if (!clubLocationFields.latitude || !clubLocationFields.longitude) {
        const resolved = await resolveLocationFields(
          apiBaseUrl,
          saveData.userId,
        );
        const {
          permissionDenied,
          locationStatus,
          locationErrorCode,
          locationErrorDetail,
          locationLatencyMs,
          geocodeOk,
          ...fields
        } = resolved;
        gpsDenied = !!permissionDenied;
        clubLocationFields = {
          ...clubLocationFields,
          ...stripLocationDiagnostics(fields),
        };
        console.warn("[FOOD-SAVE-LOCATION]", {
          status: locationStatus,
          errorCode: locationErrorCode,
          errorDetail: locationErrorDetail,
          latencyMs: locationLatencyMs,
          geocodeOk,
          usedCaptureTimeLocation: false,
          captureId: captureIdForLoc,
        });
        if (captureIdForLoc) {
          captureLocationByIdRef.current.set(captureIdForLoc, {
            ...clubLocationFields,
          });
        }
      } else {
        console.warn("[FOOD-SAVE-LOCATION]", {
          status: "success",
          errorCode: null,
          errorDetail: null,
          usedCaptureTimeLocation: true,
          captureId: captureIdForLoc,
          hasCoords: true,
          hasCity: !!clubLocationFields.city,
        });
      }
      _ctLog(11, "GPS finished", {
        attendanceType: clubLocationFields.attendanceType,
        hasCoords: !!(
          clubLocationFields.latitude && clubLocationFields.longitude
        ),
        gpsLatencyMs: Date.now() - _gpsStart,
        locationError: gpsDenied ? "PERMISSION_DENIED" : null,
        usedCaptureTimeLocation: !!(
          stashedLocation?.latitude && stashedLocation?.longitude
        ),
      });
      if (!silent && gpsDenied) {
        setMediaPermissionNeeded("location");
      }

      const saveRes = await saveNutritionAnalysis({
        ...saveData,
        ...clubLocationFields,
        // Pass captureId so the backend updates the pre-created pending row
        // instead of inserting a duplicate.  Reset the ref immediately after
        // so a retry cannot accidentally reuse the same row.
        captureId: resolvedCaptureId || undefined,
      });
      if (captureIdForLoc) {
        captureLocationByIdRef.current.delete(captureIdForLoc);
      }
      if (useGlobalCaptureRefs) {
        foodCaptureIdRef.current = null;
      }
      debugLog("? [App] Save successful:", saveRes);
      debugLog(`?? [PERF] Database save: ${Date.now() - saveStart}ms`);

      // Stage 13 � backend response received (DB write committed)
      _ctLog(13, "backend response received (DB committed)", {
        foodRowId: saveRes?.id ?? saveRes?.insertId ?? null,
        success: saveRes?.success ?? true,
        saveLatencyMs: Date.now() - saveStart,
      });

      if (process.env.NODE_ENV !== "production") {
        // debugLog('? Save successful:', saveRes);
      }

      // Store meal ID for NutritionCard auto-save updates
      setSavedNutritionMealId(saveRes.id || saveRes.insertId);
      debugLog("? [App] Meal ID stored:", saveRes.id || saveRes.insertId);

      // Refresh discipline scores and leaderboards after meal save
      handleLeaderboardRefresh();

      // triggerNutritionRefresh fires ONLY after DB commit � this is the
      // single safe point. savePromiseRef will resolve after this function
      // returns, so Dashboard navigation that awaited it sees committed data.

      // Signal HomeNutritionCarousel to re-fetch today's stats live.
      // Stage 14 � triggerNutritionRefresh about to be called
      _ctLog(14, "triggerNutritionRefresh called", {
        source: "camera-save",
        foodRowId: saveRes?.id ?? saveRes?.insertId ?? null,
      });
      triggerNutritionRefresh({ immediate: true, source: "camera-save" });
      void refreshDailyWellnessScoreAfterSave({ user, apiBaseUrl });

      // ? ANDROID FIX: Don't auto-show popup - data is saved silently
      // Users can view saved data from Dashboard/Insights button
    } catch (err) {
      console.error("? [App] Save failed:", err);
      console.error("? [App] Error message:", err.message);
      console.error("? [App] Error stack:", err.stack);
      const friendlySaveError = getFriendlyErrorMessage(err);
      if (!silent) setSaveError(friendlySaveError);
      throw err;
    } finally {
      if (!silent) setSaveLoading(false);
      debugLog("? [App] Save loading finished");
    }
  };

  // Club/GPS lookup + DB persist after food analysis � runs in the background
  // so the Share button is available as soon as nutritionData is set.
  const scheduleNutritionSaveInBackground = ({
    user: saveUser,
    file: saveFile,
    processedImage: saveProcessedImage,
    analysisResult,
    exifTimestamp: saveExifTimestamp,
    captureId: boundCaptureId = null,
    pendingSharePromise: boundPendingSharePromise = null,
    silent = false,
  }) => {
    if (!silent) setLoadingState("saving");

    // Return the Promise so callers can store it in savePromiseRef and await
    // it before opening the Dashboard. The IIFE catches all errors internally,
    // so this Promise always resolves (never rejects). Callers do not need
    // .catch() but .finally() is used to clear savePromiseRef when done.
    return (async () => {
      try {
        if (!saveUser) {
          throw new Error("Please sign in to save nutrition data");
        }

        let actualUserId = saveUser?.id;
        if (!actualUserId) {
          actualUserId = await getUserId(saveUser);
        }
        if (!actualUserId) {
          throw new Error(
            "Unable to resolve user account. Please try again or contact support.",
          );
        }

        const savePayload = {
          userId: actualUserId,
          imagePath: saveFile.name,
          imageBase64: saveProcessedImage,
          analysisResult:
            analysisResult && typeof analysisResult === "object"
              ? { ...analysisResult, source: analysisResult.source || "ai" }
              : analysisResult,
          deviceInfo: window.navigator.userAgent,
          userEmail: saveUser?.email || saveUser?.Email || "unknown",
          captureTimestamp: saveExifTimestamp || null,
        };

        const allowShake = await allowHerbalifeShakePost({
          userId: actualUserId,
          analysisResult: savePayload.analysisResult,
        });
        if (!allowShake) {
          if (!silent) setSaveLoading(false);
          if (!silent) setLoadingState("idle");
          return;
        }

        let duplicateCheck;
        try {
          duplicateCheck =
            await duplicateDetectionService.checkForDuplicateFood({
              userId: actualUserId,
              analysisResult,
            });
        } catch (duplicateError) {
          console.error(
            "Duplicate check failed, proceeding with save:",
            duplicateError,
          );
          await performNutritionSave(savePayload, {
            silent,
            captureId: boundCaptureId,
            pendingSharePromise: boundPendingSharePromise,
          });
          return;
        }

        if (!duplicateCheck || typeof duplicateCheck !== "object") {
          console.warn(
            "Invalid duplicate check response, proceeding with save",
          );
          await performNutritionSave(savePayload, {
            silent,
            captureId: boundCaptureId,
            pendingSharePromise: boundPendingSharePromise,
          });
          return;
        }

        if (false && duplicateCheck.isDuplicate) {
          debugLog("?? Duplicate food detected:", duplicateCheck);
          setDuplicateInfo(duplicateCheck);
          setPendingSaveData(savePayload);
          setShowDuplicateModal(true);
          setSaveLoading(false);
        } else {
          await performNutritionSave(savePayload, {
            silent,
            captureId: boundCaptureId,
            pendingSharePromise: boundPendingSharePromise,
          });
        }
      } catch (err) {
        console.error("? Save failed:", err?.message || err);
        if (!silent) setSaveError(getFriendlyErrorMessage(err));
        if (!silent) setSaveLoading(false);
        // Trigger a refresh even on failure: a partial write (food row inserted
        // but capture promotion failed) leaves data in DB that the Dashboard
        // should discover. If nothing was written the fetch returns the same
        // empty result � no harm done.
        triggerNutritionRefresh({
          immediate: true,
          source: "camera-save-error",
        });
      }
    })(); // void � caller captures the returned promise into savePromiseRef
  };

  // Handle duplicate modal confirmation
  const handleDuplicateConfirm = async () => {
    // Edge case: Prevent double-click/double-tap
    if (!showDuplicateModal) {
      console.warn("Duplicate confirm called but modal already closed");
      return;
    }

    // Edge case: No pending data (shouldn't happen but be safe)
    if (!pendingSaveData) {
      console.error("No pending save data found");
      setShowDuplicateModal(false);
      setSaveLoading(false);
      return;
    }

    // Edge case: Validate pending data structure
    if (!pendingSaveData.userId || !pendingSaveData.analysisResult) {
      console.error("Invalid pending save data:", pendingSaveData);
      setShowDuplicateModal(false);
      setSaveLoading(false);
      setPendingSaveData(null);
      setDuplicateInfo(null);
      return;
    }

    try {
      await performNutritionSave(pendingSaveData);
    } catch (err) {
      // Error already handled in performNutritionSave
      console.error("Error during duplicate confirm save:", err);
    } finally {
      // Close modal and cleanup state after save completes
      setShowDuplicateModal(false);
      setPendingSaveData(null);
      setDuplicateInfo(null);
    }
  };

  // Handle duplicate modal cancellation
  const handleDuplicateCancel = () => {
    // Edge case: Prevent double-click/double-tap
    if (!showDuplicateModal) {
      console.warn("Duplicate cancel called but modal already closed");
      return;
    }

    setShowDuplicateModal(false);
    setPendingSaveData(null);
    setDuplicateInfo(null);
    setSaveLoading(false);

    // Clear the analysis and image to allow new upload
    // Edge case: Check if states exist before clearing
    if (nutritionData) setNutritionData(null);
    if (imagePreview) setImagePreview(null);
    if (selectedImage) setSelectedImage(null);

    // Reset ALL file inputs to allow selecting the same image again
    if (fileInputRef.current && fileInputRef.current.resetInputs) {
      fileInputRef.current.resetInputs();
    }
  };

  // Handle duplicate weight modal confirmation
  const handleDuplicateWeightConfirm = async () => {
    if (pendingWeightSaveData) {
      try {
        setSaveLoading(true); // Show saving overlay
        setLoadingState("saving");
        // Use cached userId from pendingWeightSaveData
        await performWeightSave(
          pendingWeightSaveData.weightData,
          pendingWeightSaveData.imageBase64,
          pendingWeightSaveData.userId,
          pendingWeightSaveData.captureTimestamp || null,
        );
      } catch (err) {
        console.error("? Weight save error after duplicate confirmation:", err);
      } finally {
        // Close modal and reset state after save completes
        setShowDuplicateWeightModal(false);
        setPendingWeightSaveData(null);
        setDuplicateWeightInfo(null);
      }
    }
  };

  // Handle duplicate weight modal cancellation
  const handleDuplicateWeightCancel = () => {
    setShowDuplicateWeightModal(false);
    setPendingWeightSaveData(null);
    setDuplicateWeightInfo(null);
    setLoading(false);

    // Clear the weight data and image to allow new upload
    setWeightResult(null);
    setPendingWeightImage(null);
    setWeightEntrySaved(false);
    setSavedWeightId(null);
    savedWeightIdRef.current = null;
    setImagePreview(null);
    setSelectedImage(null);

    // Reset ALL file inputs to allow selecting the same image again
    if (fileInputRef.current && fileInputRef.current.resetInputs) {
      fileInputRef.current.resetInputs();
    }
  };

  const handleImageSelect = async (
    file,
    exifTimestamp = null,
    selectOptions = {},
  ) => {
    if (imageProcessingInProgress.current) {
      debugLog("Image processing already in progress, skipping duplicate call");
      return;
    }
    imageProcessingInProgress.current = true;
    // Web file-input path never fires onCameraStateChange — gate Home refetches here too.
    setCaptureFlowBusy(true);

    const previewDataUrl =
      typeof selectOptions?.previewDataUrl === "string" &&
      selectOptions.previewDataUrl.length > 0
        ? selectOptions.previewDataUrl
        : null;

    // Pre-generate share token/code synchronously so POST /captures can persist
    // the row immediately. Share sheet opens only after Classify photo completes.
    const instantToken = createCaptureShareToken();
    const generateInstantShareCode = (length = 8) => {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
      let out = "";
      for (let i = 0; i < length; i += 1) {
        out += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      return out;
    };
    const instantShareCode = generateInstantShareCode();

    foodAutoSharedRef.current = false;

    // Store EXIF timestamp for education logs
    if (exifTimestamp) {
      debugLog("?? EXIF Timestamp received:", exifTimestamp);
      setImageTimestamp(exifTimestamp);
    } else {
      setImageTimestamp(null);
    }

    if (!user) {
      setAlertModal({
        isOpen: true,
        title: "Sign in required",
        message: "Please sign in to save photos.",
        type: "warning",
      });
      imageProcessingInProgress.current = false;
      setCaptureFlowBusy(false);
      return;
    }

    // No pick-time size cap — compress to ≤800px / q0.7 before upload.

    // Warm classify chunk while FileReader runs — do not wait on status/network.
    prefetchManualEntryPage();

    // Status check runs in parallel; Manual Log opens as soon as bytes are readable.
    const statusPromise = checkUserStatus(user);
    // Native camera/gallery already has Base64 — skip FileReader round-trip so
    // Android paints the preview immediately.
    const readPromise = previewDataUrl
      ? Promise.resolve(previewDataUrl)
      : new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

    // ? MANUAL MODE: skip AI entirely, open best manual modal
    if (manualModeActive) {
      imageProcessingInProgress.current = false;
      setCaptureFlowBusy(false);
      openBestManualModal();
      return;
    }

    // TODO: Re-enable gallery date restrictions before production release.
    // TEMPORARILY DISABLED: web image freshness validation is commented out to allow users
    // to select images from WhatsApp, older gallery photos, and any available folder.
    /* GALLERY_DATE_RESTRICTION_ENABLED — begin disabled block
    // ?? FRAUD PREVENTION: On web only ? native handles this per-source in ImageUpload
    // (native camera = always live; native gallery = checked via Capacitor photo.exif)
    if (!Capacitor.isNativePlatform()) {
      debugLog("?? Validating image freshness (web)...");
      const validation = await validateImageFreshness(file, 0);
      if (!validation.isValid) {
        console.error("? Image validation failed:", validation);
        setAlertModal({
          isOpen: true,
          title: validation.message || "Photo Not From Today",
          message:
            "Please use a photo taken today to continue. Select or capture a new image from today.",
          type: "error",
        });
        imageProcessingInProgress.current = false;
        setCaptureFlowBusy(false);
        return;
      }
      debugLog("? Image validated:", validation.message);
    }
    GALLERY_DATE_RESTRICTION_ENABLED — end disabled block */

    setSelectedImage(file);
    setError(null);
    setNutritionData(null);
    setWeightResult(null);
    setPendingWeightImage(null);
    setWeightEntrySaved(false);
    setSavedWeightId(null);
    savedWeightIdRef.current = null;
    setImageType(null);
    setSaveError(null);
    setDetectedFoodNames([]);
    setLoading(false);
    setLoadingState(null);
    lastImageFileRef.current = file;
    savePromiseRef.current = null; // Clear any completed prior save

    // Stage 1 — handleImageSelect entered
    const _ct1Id = Math.random().toString(36).slice(2, 8).toUpperCase();
    captureTraceRef.current = { id: _ct1Id, t0: Date.now(), traceId: null };
    window.__captureTrace = { id: _ct1Id, t0: Date.now() };
    _ctLog(1, "handleImageSelect entered", {
      fileSize: file?.size,
      hasExif: !!exifTimestamp,
    });

    // ? PERFORMANCE TRACKING
    const perfStart = Date.now();
    debugLog("?? [PERF] ?? Image processing started");
    let capturePersisted = false;

    // ? ANDROID PERFORMANCE: Use async FileReader for non-blocking operation
    try {
      const readStart = Date.now();
      const imageBase64 = await readPromise;
      debugLog(`?? [PERF] File reading: ${Date.now() - readStart}ms`);

      // Open Manual Log immediately with the raw preview — do not wait for
      // compress / account status / POST. Compression + upload continue below.
      setImagePreview(imageBase64);
      setLoading(false);
      setLoadingState(null);
      processedImageRef.current = imageBase64;
      foodCaptureIdRef.current = null;
      setFoodShareUrl(null);
      setDashboardInitialDate(null);
      imageProcessingInProgress.current = false;

      debugLog(
        `?? [PERF] Opening Manual Entry ASAP (+${Date.now() - perfStart}ms) — compress + capture POST in background`,
      );

      manualEntrySessionRef.current = {
        clientKey: instantToken,
        abandoned: false,
      };
      // Open classify sync so Android paints the photo immediately.
      // Chunk is prefetched above; Suspense only flashes if the import is still pending.
      setManualEntryPayload({
        clientKey: instantToken,
        captureId: null,
        imageBase64,
        userId: user?.id ?? null,
      });
      showManualEntryRef.current = true;
      setShowManualEntry(true);
      window.history.pushState({ wvPage: "manual-entry" }, "");

      // Soft account gate — if inactive, close classify and stop upload.
      const isActive = await statusPromise;
      if (!isActive) {
        showManualEntryRef.current = false;
        setShowManualEntry(false);
        setManualEntryPayload(null);
        Session.clearPendingClassifyCapture();
        setImagePreview(null);
        setAlertModal({
          isOpen: true,
          title: "Unable to continue",
          message:
            "We could not continue with this account right now. Please sign in again and try once more.",
          type: "warning",
        });
        setCaptureFlowBusy(false);
        return;
      }

      // Always compress to ≤800px / quality 0.7 before AI / storage thumb.
      // Gemini tiles at 768px — larger images waste tokens and slow inference.
      const compressStart = Date.now();
      let processedImage = imageBase64;
      let compressionApplied = false;
      try {
        processedImage = await compressImage(imageBase64, 0.7, 800);
        compressionApplied = true;
      } catch (_) {
        // Compression failed — proceed with original image
      }

      if (compressionApplied) {
        const origMB = imageBase64.length / (1024 * 1024);
        const newMB = processedImage.length / (1024 * 1024);
        debugLog(
          `?? [PERF] Compression: ${Date.now() - compressStart}ms (${origMB.toFixed(2)}MB → ${newMB.toFixed(2)}MB)`,
        );
        // Swap preview to compressed only if this classify session is still active.
        setImagePreview(processedImage);
        processedImageRef.current = processedImage;
        setManualEntryPayload((prev) => {
          if (!prev || prev.clientKey !== instantToken) return prev;
          return { ...prev, imageBase64: processedImage };
        });
      } else {
        debugLog(`?? [PERF] Compression skipped (fallback to original)`);
      }

      // Offline: queue the image locally and exit.
      // The online listener below will automatically resubmit when connected.
      // Supports continuous shooting — multiple photos can be queued in a row.
      if (!navigator.onLine) {
        const n = captureQueue.enqueue({
          imageBase64: processedImage,
          userId: user?.id ?? null,
          exifTimestamp: exifTimestamp ?? null,
        });
        showToast(
          `No internet — photo queued${n > 0 ? ` (${n} waiting)` : ""}, will analyse when online`,
        );
        setCaptureFlowBusy(false);
        return;
      }

      // Instant location from background cache — never wait on GPS at photo time.
      const captureLocation = getCachedLocationFields();
      const {
        permissionDenied: captureGpsDenied,
        locationStatus,
        locationErrorCode,
        locationErrorDetail,
        locationLatencyMs,
        geocodeOk,
        gpsAccuracyM,
        fromCache,
        cacheAgeMs,
        ...captureLocationFields
      } = captureLocation || {
        attendanceType: "remote",
        locationStatus: "failed",
        locationErrorCode: "NO_CACHED_LOCATION",
        locationErrorDetail: "No cached location available at capture time",
      };
      const hasCoords = !!(
        captureLocationFields.latitude && captureLocationFields.longitude
      );
      // Client console (device) — also sent to Vercel via POST /captures diagnostics.
      console.warn("[CAPTURE-LOCATION]", {
        status: locationStatus || (hasCoords ? "success" : "failed"),
        errorCode: locationErrorCode || null,
        errorDetail: locationErrorDetail || null,
        attendanceType: captureLocationFields.attendanceType,
        hasCoords,
        hasCity: !!captureLocationFields.city,
        hasVillage: !!captureLocationFields.village,
        geocodeOk: !!geocodeOk,
        fromCache: !!fromCache,
        cacheAgeMs: cacheAgeMs ?? null,
        latencyMs: locationLatencyMs ?? 0,
        gpsAccuracyM: gpsAccuracyM ?? null,
      });
      _ctLog("loc", "capture-time location from cache", {
        locationStatus: locationStatus || (hasCoords ? "success" : "failed"),
        locationErrorCode: locationErrorCode || null,
        locationErrorDetail: locationErrorDetail || null,
        attendanceType: captureLocationFields.attendanceType,
        hasCoords,
        hasCity: !!captureLocationFields.city,
        geocodeOk: !!geocodeOk,
        fromCache: !!fromCache,
        cacheAgeMs: cacheAgeMs ?? null,
      });
      // Soft hint only when cache never got a fix (watcher still warming / denied).
      // Do not block the photo save.
      if (captureGpsDenied && !hasCoords) {
        setMediaPermissionNeeded("location");
      }

      let resolvedUserIdForOrchestrate = user?.id;
      if (!resolvedUserIdForOrchestrate) {
        try {
          resolvedUserIdForOrchestrate = await getUserId(user);
        } catch (_) {}
      }
      if (
        resolvedUserIdForOrchestrate &&
        resolvedUserIdForOrchestrate !== user?.id
      ) {
        setManualEntryPayload((prev) => {
          if (!prev || prev.clientKey !== instantToken) return prev;
          return { ...prev, userId: resolvedUserIdForOrchestrate };
        });
      }

      const captureApiStart = Date.now();
      debugLog(
        `?? [PERF] POST /captures started (+${
          captureApiStart - perfStart
        }ms from capture start)`,
      );

      let captureShare = null;
      // Retry Phase 1 up to 3 times on transient server / network errors.
      // 4xx (auth, bad request) are not retried — they won't self-heal.
      const CAPTURE_MAX_ATTEMPTS = 3;
      let captureLastErr = null;
      for (
        let capAttempt = 1;
        capAttempt <= CAPTURE_MAX_ATTEMPTS;
        capAttempt++
      ) {
        try {
          const capUserId =
            resolvedUserIdForOrchestrate || user?.id || (await getUserId(user));
          if (!capUserId) {
            throw new Error("Unable to resolve user account");
          }
          // DB stores a ~22 KB thumb; in-memory `processedImage` stays at AI size.
          const storageImage = await toStorageThumbnail(processedImage);
          const capRes = await fetch(
            `${apiBaseUrl}/api/background-analysis/captures`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                userId: capUserId,
                imageBase64: storageImage,
                token: instantToken,
                shareCode: instantShareCode,
                // Capture-time location / club from background cache
                latitude: captureLocationFields.latitude ?? null,
                longitude: captureLocationFields.longitude ?? null,
                city: captureLocationFields.city ?? null,
                village: captureLocationFields.village ?? null,
                attendanceType: captureLocationFields.attendanceType ?? null,
                nutritionCenterId:
                  captureLocationFields.nutritionCenterId ?? null,
                centerName: captureLocationFields.centerName ?? null,
                locationStatus:
                  locationStatus || (hasCoords ? "success" : "failed"),
                locationErrorCode: locationErrorCode || null,
                locationErrorDetail: locationErrorDetail || null,
                locationLatencyMs: locationLatencyMs ?? 0,
                geocodeOk: geocodeOk ?? null,
                gpsAccuracyM: gpsAccuracyM ?? null,
              }),
            },
          );
          if (!capRes.ok) {
            const retryable = capRes.status >= 500;
            const err = new Error(`Capture save failed (${capRes.status})`);
            err._retryable = retryable;
            throw err;
          }
          // Accept flat { ok, data } or accidental nested { httpStatus, body }.
          const capRaw = await capRes.json();
          const capData = capRaw?.body?.ok != null ? capRaw.body : capRaw;
          const capDuration = Date.now() - captureApiStart;
          if (!capData.ok || !capData.data?.id) {
            throw new Error("Capture save returned no id");
          }
          captureShare = {
            id: capData.data.id,
            url: `${apiBaseUrl}/share/${
              capData.data.shareCode || capData.data.token
            }`,
          };
          captureLocationByIdRef.current.set(
            String(captureShare.id),
            stripLocationDiagnostics(captureLocationFields),
          );
          debugLog(
            `?? [PERF] POST /captures: ${capDuration}ms (+${
              Date.now() - perfStart
            }ms from capture start) — token ready (attempt ${capAttempt})`,
          );
          _ctLog(2, "capture row created", {
            captureRowId: captureShare.id,
            shareCode: capData.data.shareCode || capData.data.token,
            latencyMs: capDuration,
            attempt: capAttempt,
          });
          captureLastErr = null;
          break; // success
        } catch (capErr) {
          captureLastErr = capErr;
          const retryable =
            capErr?._retryable !== false && capAttempt < CAPTURE_MAX_ATTEMPTS;
          debugLog(
            `?? [PERF] POST /captures attempt ${capAttempt} FAILED: ${capErr?.message || capErr}${
              retryable ? ` — retrying in 1s` : ""
            }`,
          );
          if (!retryable) break;
          await new Promise((r) => setTimeout(r, 1_000 * capAttempt));
        }
      }
      if (!captureShare) {
        debugLog(
          `?? [PERF] POST /captures FAILED after ${
            Date.now() - captureApiStart
          }ms: ${captureLastErr?.message || captureLastErr}`,
        );
        setShowManualEntry(false);
        setManualEntryPayload(null);
        Session.clearPendingClassifyCapture();
        setAlertModal({
          isOpen: true,
          title: "Photo not saved",
          message:
            "Could not save your photo. Please check your connection and try again.",
          type: "error",
        });
        setLoading(false);
        setImagePreview(null);
        imageProcessingInProgress.current = false;
        setCaptureFlowBusy(false);
        return;
      }

      foodCaptureIdRef.current = captureShare.id;
      pendingSharePromiseRef.current = Promise.resolve(captureShare);

      // User left classify before POST finished — discard orphan unknown capture.
      const session = manualEntrySessionRef.current;
      if (session?.clientKey === instantToken && session.abandoned) {
        const discardUserId = resolvedUserIdForOrchestrate ?? user?.id ?? null;
        if (discardUserId) {
          void deleteCapture({
            captureId: captureShare.id,
            userId: discardUserId,
          }).catch(() => {});
        }
        setCaptureFlowBusy(false);
        return;
      }

      // Phase 1 complete — image is safe; unlock Log-as buttons on classify screen.
      capturePersisted = true;
      setLoadingState("saved");
      setLoading(false);
      setImageType(null);
      setNutritionData(null);
      setWeightResult(null);
      setEducationResult(null);
      setWatchResult(null);
      setError(null);

      // Do NOT refresh Home here — nothing is logged yet. A capture-saved
      // refresh was flooding stats/daily/watch-calories and starving POST.
      // Home refreshes on classify-saved (onSaved) after the user logs.

      setManualEntryPayload((prev) => {
        if (!prev || prev.clientKey !== instantToken) return prev;
        return {
          ...prev,
          captureId: captureShare.id,
          imageBase64: processedImage,
          userId:
            prev.userId ?? resolvedUserIdForOrchestrate ?? user?.id ?? null,
        };
      });
      // Defer large localStorage write so it does not compete with first classify paint.
      // Must not run after Cancel/leave — a late idle write used to resurrect
      // pendingClassifyCapture and permanently block tab navigation on Diary.
      const pendingPayload = {
        captureId: captureShare.id,
        imageBase64: processedImage,
        userId: resolvedUserIdForOrchestrate ?? user?.id ?? null,
      };
      const persistPending = () => {
        if (
          !Session.shouldPersistPendingClassifyCapture(
            manualEntrySessionRef.current,
            instantToken,
          )
        ) {
          return;
        }
        Session.setPendingClassifyCapture(pendingPayload);
      };
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(persistPending, { timeout: 2000 });
      } else {
        setTimeout(persistPending, 0);
      }

      setCaptureFlowBusy(false);
      debugLog(
        `?? [PERF] Phase 1 complete (+${Date.now() - perfStart}ms) — captureId ready on Manual Entry`,
      );

      return;
    } catch (err) {
      // Better error handling for undefined or missing error messages
      let errorMessage = "Unknown error occurred";
      if (err) {
        if (err.message) {
          errorMessage = err.message;
        } else if (typeof err === "string") {
          errorMessage = err;
        } else if (err.toString && err.toString() !== "[object Object]") {
          errorMessage = err.toString();
        }
      }

      // Provide more specific error messages for common Android gallery issues
      if (
        errorMessage === "Unknown error occurred" ||
        errorMessage.includes("undefined")
      ) {
        errorMessage =
          "Could not read the selected image. Please try selecting a different image or use the camera.";
      }

      // Handle iOS "Load failed" network error � use alert modal, not home error banner
      if (
        errorMessage.toLowerCase() === "load failed" ||
        errorMessage.includes("Failed to fetch")
      ) {
        setAlertModal({
          isOpen: true,
          title: "Connection problem",
          message:
            "Please check your internet connection (WiFi or mobile data) and try again.",
          type: "error",
        });
      } else {
        setAlertModal({
          isOpen: true,
          title: "Could not process photo",
          message: errorMessage,
          type: "error",
        });
      }
      console.error("? Image processing error:", err);
    } finally {
      if (!capturePersisted) {
        setLoading(false);
        imageProcessingInProgress.current = false;
        setCaptureFlowBusy(false);
      }
      debugLog(
        `?? [PERF] ? TOTAL PROCESSING TIME: ${Date.now() - perfStart}ms`,
      );
      debugLog("????????????????????????????????????????????");
    }
  };

  // Offline capture queue: drain queued photos on network reconnection.
  useOfflineCaptureQueue(handleImageSelect, showToast);

  const getFriendlyErrorMessage = (error) => {
    const rawMessage = error.message || "";

    // API/Service availability errors
    if (rawMessage.includes("429") || rawMessage.includes("rate limit")) {
      return "The AI model is temporarily unavailable. Please try again later.";
    } else if (
      rawMessage.includes("503") ||
      rawMessage.includes("overloaded")
    ) {
      return "The AI model is temporarily unavailable. Please try again later.";
    } else if (
      rawMessage.includes("quota") ||
      rawMessage.includes("exceeded")
    ) {
      return "The AI model is temporarily unavailable. Please try again later.";
    } else if (rawMessage.includes("API key is not configured")) {
      return "The AI model is temporarily unavailable. Please try again later.";
    } else if (
      rawMessage.includes("models/") &&
      rawMessage.includes("not found")
    ) {
      return "The AI model is temporarily unavailable. Please try again later.";
    }

    // Network and connectivity errors
    else if (
      rawMessage.includes("network") ||
      rawMessage.includes("Failed to fetch") ||
      rawMessage.toLowerCase().includes("load failed") ||
      rawMessage.includes("timeout") ||
      rawMessage.includes("connection")
    ) {
      return "?? Please check your internet connection (WiFi or mobile data) and try again.";
    } else if (rawMessage.includes("timeout")) {
      return "?? Please check your internet connection (WiFi or mobile data) and try again.";
    } else if (rawMessage.includes("connection")) {
      return "?? Please check your internet connection (WiFi or mobile data) and try again.";
    }

    // Server errors
    else if (
      rawMessage.includes("500") ||
      rawMessage.includes("Internal Server Error")
    ) {
      return "The AI model is temporarily unavailable. Please try again later.";
    } else if (
      rawMessage.includes("Server returned an unexpected response format")
    ) {
      return "?? Unable to save your analysis right now. Your food data is still displayed above.";
    }

    // Image and analysis errors
    else if (rawMessage.includes("Image file is too large")) {
      return "Could not send this photo. Please try again.";
    } else if (rawMessage.includes("No food items detected")) {
      return "??? Could not detect food items. Please take a clear photo of your meal.";
    } else if (rawMessage.includes("Invalid response format")) {
      return "?? The AI model is temporarily unavailable. Please try again later.";
    }

    // Generic fallback
    else if (rawMessage.toLowerCase().includes("analysis")) {
      return "?? Unable to save your analysis. The nutrition data is still shown above.";
    }

    return "? Something went wrong. Please try again.";
  };

  const resetApp = () => {
    setSelectedImage(null);
    setImagePreview(null);
    setNutritionData(null);
    setError(null);
    setUser(null);
    setIsOtpVerified(false);
    // Privilege hygiene: never carry role / nav ACL / admin screens across logout.
    setUserRole(ROLE_USER);
    navAccessPagesRef.current = null;
    setNavAccessPages(null);
    // Drop keep-alive nav mounts so the next login starts clean.
    setActiveOverlayPage(null);
    setShowDashboard(false);
    setShowWellnessCounselling(false);
    setShowUniversityEnrollment(false);
    setShowNutritionCentersMap(false);
    setShowActivityReport(false);
    setShowActivityTimeReport(false);
    setShowTestimonials(false);
    setShowEvents(false);
    setShowBroadcast(false);
    setShowCreateEvent(false);
    setShowPaidFeatures(false);
    setShowMapBusiness(false);
    setShowReports(false);
    setShowProfilePage(false);
    setShowManualEntry(false);
    setManualEntryPayload(null);
    setShowWellnessScore(false);
    setShowAdminConfigSetup(false);
    physicalActivityConfirmedRef.current = false;
    setShowPhysicalActivitySetup(false);
    setPhysicalActivityResolved(false);
    setCoachSetupResolved(false);
    setShowOnboardingIdentity(false);
    setIdentityResolved(false);
    identityConfirmedRef.current = false;
    identityFetchGenRef.current += 1;
    setShowCompleteProfile(false);
    transformationPhotosGateRef.current = false;
    transformationPhotosConfirmedRef.current = false;
    setShowOnboardingTransformationPhotos(false);
    setShowSetupWizard(false);
    setShowValidateOTP(false);
    setShowConsentGate(false);
    setConsentSubmitting(false);
    setPostAuthBridge(false);
    setSaveError(null);
    setLoadingState("analyzing"); // Reset loading state

    // Clear weight-related states
    setWeightResult(null);
    setPendingWeightImage(null);
    setWeightEntrySaved(false);
    setSavedWeightId(null);
    savedWeightIdRef.current = null;
    setEducationResult(null); // Clear education results
    setWatchResult(null); // Clear watch results
    setImageType(null);
    setCurrentWeightImage(null);
    setShowManualWeightModal(false);
    setShowDuplicateWeightModal(false);
    setDuplicateWeightInfo(null);
    setPendingWeightSaveData(null);

    // Clear duplicate food states
    setShowDuplicateModal(false);
    setDuplicateInfo(null);
    setPendingSaveData(null);

    Session.clearOtpVerified();
    Session.clearOtpUser();
    Session.clearCurrentPage();

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSignIn = async (forceRedirect = false) => {
    try {
      setLoading(true);
      setError(null);

      // ? User is intentionally signing in ? clear the sign-out block flags
      Session.clearUserSignedOut();
      Session.clearAccountDeleted();
      setForceLoggedOut(false);

      // Flag should already be set by Login component
      // But set it here too for redirect flow safety
      if (!sessionStorage.getItem("freshGoogleSignIn")) {
        sessionStorage.setItem("freshGoogleSignIn", "true");
      }

      // Safety timeout to clear flag if something goes wrong (30 seconds for slow sign-in)
      const safetyTimeout = setTimeout(() => {
        sessionStorage.removeItem("freshGoogleSignIn");
      }, 30000);

      const user = await signInWithGoogle(forceRedirect);
      if (user) {
        try {
          // Store user email in localStorage for API calls
          const userEmail = user.email || user.Email;
          if (userEmail) {
            Session.setUserEmail(userEmail);
            debugLog(
              "? [handleSignIn] Stored user email in localStorage:",
              userEmail,
            );
          }

          // Save user to backend first
          const saveResult = await saveUserToBackend(user);
          debugLog("?? [handleSignIn] saveResult:", saveResult);
          const isNewUser = saveResult?.isNewUser === true;
          debugLog("?? [handleSignIn] isNewUser:", isNewUser);

          // Clear the safety timeout immediately after save completes
          clearTimeout(safetyTimeout);

          // ?? CRITICAL: Check if sign-out was triggered while we were saving
          if (signOutInProgress.current) {
            sessionStorage.removeItem("freshGoogleSignIn");
            return;
          }

          // ? CRITICAL: Clear the fresh sign-in flag NOW
          // This ensures checkUserStatus will run (not skip) for user validation
          sessionStorage.removeItem("freshGoogleSignIn");

          // Now set up GalleryMonitor with the saved user
          if (Capacitor.isNativePlatform()) {
            await handleSaveUserCache(user);

            // Check again if sign-out was triggered
            if (signOutInProgress.current) {
              return;
            }
          }

          // Now check user status after ensuring DB record exists
          // Flag is cleared, so checkUserStatus will actually run the check
          const isActive = await checkUserStatus(user);

          // Check again if sign-out was triggered during status check
          if (signOutInProgress.current) {
            return;
          }

          if (isActive) {
            setUser(snapshotUserWithDbId(user));
            // Check mandatory profile fields (covers both new and returning users)
            const userEmail = user.email || user.Email;
            if (userEmail) {
              setTimeout(() => {
                checkProfileCompletion(userEmail);
                // After profile completion check, check for profile picture
                setTimeout(() => checkProfilePicture(user), 800);
              }, 600);
            }
            if (isNewUser) {
              debugLog("?? [handleSignIn] New user detected");
            }
          } else {
            // User was saved but is inactive or not found - modal will show
            setUser(snapshotUserWithDbId(user)); // Keep user state so modal can show user email
          }
        } catch (saveError) {
          // If save fails, still allow user to proceed (fail-open for backend issues)
          console.error(
            "?? Backend save/check failed, allowing user access:",
            saveError,
          );
          setError(
            "Warning: Could not verify account status. You can still use the app.",
          );
          setUser(snapshotUserWithDbId(user)); // Allow access despite backend failure
          clearTimeout(safetyTimeout); // Clear timeout even on error
          sessionStorage.removeItem("freshGoogleSignIn"); // Clean up flag
        }

        // Flag is already cleared above - no need to clear again
      } else {
        debugLog("?? Redirect initiated, waiting for result...");
        // Don't clear timeout yet for redirect flow
      }
    } catch (error) {
      console.error("? Sign in error:", error);
      sessionStorage.removeItem("freshGoogleSignIn"); // Clean up on error

      if (error.code === "auth/popup-blocked") {
        setError(
          "Popup blocked by your browser. Please enable popups for this site in your browser settings, then try again.",
        );
        setLoading(false);
        return;
      }

      if (error.message?.includes("Popup was blocked")) {
        setError(
          "Popup blocked. Please enable popups for this site in your browser settings.",
        );
        setLoading(false);
        return;
      }

      if (error.code === "auth/popup-closed-by-user") {
        setError("Sign-in popup was closed. Please try again.");
        setLoading(false);
        return;
      }
      setError(getAuthErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const handlePopupSignIn = async () => {
    try {
      setLoading(true);
      setError(null);

      // ? User is intentionally signing in ? clear the sign-out block flags
      Session.clearUserSignedOut();
      Session.clearAccountDeleted();
      setForceLoggedOut(false);

      // Flag is already set by Login component before this function is called
      // Safety timeout to clear flag if something goes wrong (30 seconds for slow sign-in)
      const safetyTimeout = setTimeout(() => {
        sessionStorage.removeItem("freshGoogleSignIn");
      }, 30000);

      const user = await signInWithGooglePopup();

      if (user) {
        try {
          // Store user email in localStorage for API calls
          const userEmail = user.email || user.Email;
          if (userEmail) {
            Session.setUserEmail(userEmail);
            debugLog(
              "? [handlePopupSignIn] Stored user email in localStorage:",
              userEmail,
            );
          }

          // Save user to backend first
          const saveResult = await saveUserToBackend(user);
          debugLog("?? [handlePopupSignIn] saveResult:", saveResult);
          const isNewUser = saveResult?.isNewUser === true;
          debugLog("?? [handlePopupSignIn] isNewUser:", isNewUser);

          // Clear the safety timeout immediately after save completes
          clearTimeout(safetyTimeout);

          // ?? CRITICAL: Check if sign-out was triggered while we were saving
          if (signOutInProgress.current) {
            sessionStorage.removeItem("freshGoogleSignIn");
            return;
          }

          // ? CRITICAL: Clear the fresh sign-in flag NOW
          // This ensures checkUserStatus will run (not skip) for user validation
          sessionStorage.removeItem("freshGoogleSignIn");

          // Now set up GalleryMonitor with the saved user
          if (Capacitor.isNativePlatform()) {
            await handleSaveUserCache(user);

            // Check again if sign-out was triggered
            if (signOutInProgress.current) {
              return;
            }
          }

          // Now check user status after ensuring DB record exists
          // Flag is cleared, so checkUserStatus will actually run the check
          const isActive = await checkUserStatus(user);

          // Check again if sign-out was triggered during status check
          if (signOutInProgress.current) {
            return;
          }

          if (isActive) {
            setUser(snapshotUserWithDbId(user));
            // Check mandatory profile fields (covers both new and returning users)
            const userEmail = user.email || user.Email;
            if (userEmail) {
              setTimeout(() => {
                checkProfileCompletion(userEmail);
                // After profile completion check, check for profile picture
                setTimeout(() => checkProfilePicture(user), 800);
              }, 600);
            }
            if (isNewUser) {
              debugLog("?? [handlePopupSignIn] New user detected");
            }
          } else {
            // User was saved but is inactive or not found - modal will show
            setUser(snapshotUserWithDbId(user)); // Keep user state so modal can show user email
          }
        } catch (saveError) {
          // If save fails, still allow user to proceed (fail-open for backend issues)
          console.error(
            "?? Backend save/check failed, allowing user access:",
            saveError,
          );
          setError(
            "Warning: Could not verify account status. You can still use the app.",
          );
          setUser(snapshotUserWithDbId(user)); // Allow access despite backend failure
          clearTimeout(safetyTimeout); // Clear timeout even on error
          sessionStorage.removeItem("freshGoogleSignIn"); // Clean up flag
        }

        // Flag is already cleared above - no need to clear again
      }
    } catch (error) {
      console.error("? Popup sign-in error:", error);
      sessionStorage.removeItem("freshGoogleSignIn"); // Clean up on error
      setError(getAuthErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const getAuthErrorMessage = (error) => {
    switch (error.code) {
      case "auth/popup-blocked":
        return "Popup blocked by your browser. Please enable popups for this site in your browser settings.";
      case "auth/popup-closed-by-user":
        return "Sign in was cancelled. Please try again.";
      case "auth/network-request-failed":
        return "Network error. Please check your connection and try again.";
      case "auth/too-many-requests":
        return "Too many attempts. Please wait a moment and try again.";
      case "auth/user-disabled":
        return "This account has been disabled. Please contact support.";
      case "auth/developer-error":
        return "Google Sign-In setup error. Please update the app or contact support.";
      default:
        // Check for popup-related error messages
        if (error.message?.toLowerCase().includes("popup")) {
          return "Popup blocked. Please enable popups for this site in your browser settings.";
        }
        return error.message || "Authentication failed. Please try again.";
    }
  };

  const saveUserToBackend = async (user) => {
    try {
      const response = await apiFetch(`${apiBaseUrl}/api/user/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: user.email,
          displayName: user.displayName || user.email.split("@")[0],
          photoURL: user.photoURL || null,
          uid: user.uid,
          timezoneIana: getDeviceTimezoneIana() ?? "",
          ...consentPayload(),
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (handlePossibleAppUpdateRequired(response, data)) {
        throw new Error(data.message || "Please update the app to continue.");
      }

      if (!response.ok) {
        throw new Error(`Failed to save user: ${response.status}`);
      }

      if (data.success) {
        attachNumericDbUserId(user, data.user?.userId);
        debugLog(
          "? [saveUserToBackend] User saved successfully, isNewUser:",
          data.isNewUser,
        );
        if (
          shouldOpenConsentGate(data.user?.consentRequired === true, data.user)
        ) {
          setShowConsentGate(true);
        }

        // If this is a new user, trigger the profile modal
        if (data.isNewUser) {
          debugLog(
            "?? [saveUserToBackend] New user detected, will show profile modal",
          );
        }
      } else {
        console.warn(
          "?? [saveUserToBackend] Save completed with warning:",
          data,
        );
      }

      return data;
    } catch (error) {
      console.error(
        "? [saveUserToBackend] Failed to save user to backend:",
        error,
      );
      throw error; // Re-throw so caller can handle
    }
  };

  const handleSignOut = async () => {
    try {
      // Phase 3d-a: Observe in shadow FSM (no behaviour change).
      authFsm.send({ type: authFsm.E.SIGN_OUT_REQUESTED, reason: "user" });

      // Do NOT set loading=true here ? it would pass loading=true to Login
      // which immediately shows "Signing in..." on the Google button after sign-out.

      // Set sign-out in progress flag to prevent concurrent sign-in
      signOutInProgress.current = true;

      // ? Ensure loading is false BEFORE showing Login screen
      setLoading(false);

      // Keep device consent acceptance across logout (do not clear consent.acceptedVersion).
      // Only show Consent Form again if they never Agreed, or declined.
      setShowConsentGate(false);
      setConsentSubmitting(false);
      setPostAuthBridge(false);

      // ? Set React gate FIRST ? this immediately shows Login screen
      // and blocks any Firebase re-auth callbacks from re-logging in
      setForceLoggedOut(true);

      // Clear the fresh sign-in flag immediately to prevent re-login issues
      sessionStorage.removeItem("freshGoogleSignIn");

      // Clear user context cache
      clearContextCache();
      clearHomeDashboardSnapshot();
      setUserContext(null);
      setUserContextLoading(false);
      debugLog("??? [Sign Out] User context cache and state cleared");

      // Clear userId session cache
      clearUserIdCache();
      Session.clearDbUserId();
      // Clear demo meal history on sign-out
      Session.clearDemoMeals();
      Session.clearPendingClassifyCapture();
      // Clear profile-complete flag so a new/different user sees the gate if needed
      const emailKey = Session.getUserEmail() || "";
      Session.clearProfileComplete(emailKey);
      profileCompletedRef.current = false;
      debugLog("??? [Sign Out] UserId cache cleared");

      if (Capacitor.isNativePlatform()) {
        try {
          await GalleryMonitor.clearCurrentUser();
        } catch (clearError) {
          console.error(
            "?? Failed to clear GalleryMonitor user (method may not exist):",
            clearError,
          );
          // Continue with sign out even if this fails
        }
      }
      await signOutUser();
      // Phase 3d-a: Observe in shadow FSM (no behaviour change).
      authFsm.send({ type: authFsm.E.SIGN_OUT_COMPLETED });
      // ? Clear all auth-related localStorage keys
      Session.clearUserEmail();
      Session.clearOtpVerified();
      Session.clearOtpUser();
      Session.clearCoachOtpVerified();
      Session.clearCurrentPage();
      Session.clearDbUserId();
      // ? Clear nutrition / background analysis caches so a new login never sees old images
      localStorage.removeItem("backgroundAnalyses");
      localStorage.removeItem("wellnessBuddy_lastBgNutritionId");
      localStorage.removeItem("dashboard_activeTab");
      GalleryMonitor.clearLocalBackgroundAnalyses();
      // Keep "userSignedOut" flag ? set by signOutUser() to block iOS silent re-auth
      sessionStorage.clear();
      resetApp();
    } catch (error) {
      console.error("? Sign out error:", error);
      // ? Even if signOut throws, force clear the UI so user isn't stuck
      Session.clearUserEmail();
      Session.clearOtpVerified();
      Session.clearOtpUser();
      Session.clearCoachOtpVerified();
      Session.clearCurrentPage();
      Session.clearDbUserId();
      localStorage.removeItem("backgroundAnalyses");
      localStorage.removeItem("wellnessBuddy_lastBgNutritionId");
      localStorage.removeItem("dashboard_activeTab");
      try {
        GalleryMonitor.clearLocalBackgroundAnalyses();
      } catch (err) {
        debugLog(
          "[signOut] clearLocalBackgroundAnalyses failed (non-critical)",
          { err: err?.message },
        );
      }
      // Keep "userSignedOut" flag to block re-auth
      sessionStorage.clear();
      resetApp();
    } finally {
      setLoading(false);
      // Reset the sign-out flag after a longer delay on iOS to prevent re-auth
      setTimeout(() => {
        signOutInProgress.current = false;
      }, 3000);
    }
  };

  handleSignOutRef.current = handleSignOut;
  revokeDeletedAccountSessionRef.current = async () => {
    setShowUserNotFoundModal(false);
    await handleSignOut();
  };

  const handleOtpVerified = async (isNewUser = false) => {
    debugLog("?? [handleOtpVerified] Called with isNewUser:", isNewUser);

    // Hold a logo bridge so Login never remounts while status/consent resolve.
    setPostAuthBridge(true);
    Session.clearUserSignedOut();
    setForceLoggedOut(false);

    // Get the OTP user from localStorage
    const otpUserRaw = Session.getOtpUserRaw();
    try {
      const preview = otpUserRaw ? JSON.parse(otpUserRaw) : null;
      const phoneHint =
        preview?.phoneNumber ||
        preview?.PhoneNumber ||
        preview?.phone ||
        preview?.Phone ||
        "";
      if (isDemoPhone(phoneHint)) {
        Session.clearSetupSkipped();
        Session.clearCoachOtpVerified();
      }
    } catch {
      /* ignore malformed otpUser */
    }

    // Phase 3d-a: Observe in shadow FSM (no behaviour change).
    authFsm.send({
      type: authFsm.E.OTP_VERIFIED,
      isNewUser,
      email: Session.getUserEmail(),
    });

    if (otpUserRaw) {
      try {
        const parsedUser = JSON.parse(otpUserRaw);
        attachNumericDbUserId(
          parsedUser,
          parsedUser.id || parsedUser.UserId || parsedUser.userId,
        );

        // Apply role from verify-otp immediately (fail-closed to Customer if absent).
        setUserRole(normalizeAppRole(parsedUser.role || parsedUser.Role));

        // DEBUG: Log the parsed user object to see what status value we're getting
        console.log("?? [handleOtpVerified] Parsed user object:", parsedUser);
        console.log("?? [handleOtpVerified] Status field:", parsedUser?.status);
        console.log(
          "?? [handleOtpVerified] Status (capital):",
          parsedUser?.Status,
        );

        // Fast-path inactive check is intentionally ignored so inactive users
        // can continue into the app without the Account Restricted modal.
        // Check both lowercase 'status' and capital 'Status' for compatibility
        const userStatus = (
          parsedUser?.status ||
          parsedUser?.Status ||
          ""
        ).toLowerCase();
        console.log("?? [handleOtpVerified] Normalized status:", userStatus);

        // Check user status with timeout for iOS
        let isActive = true;
        try {
          const statusPromise = checkUserStatus(parsedUser);
          const timeoutPromise = new Promise((resolve) =>
            setTimeout(() => resolve(true), 5000),
          );
          isActive = await Promise.race([statusPromise, timeoutPromise]);
        } catch (statusError) {
          console.warn(
            "?? [handleOtpVerified] Status check failed, proceeding:",
            statusError,
          );
          isActive = true; // Default to active on error
        }

        const userEmail = parsedUser.email || parsedUser.Email;
        if (userEmail) {
          Session.setUserEmail(userEmail);
          debugLog(
            "? [handleOtpVerified] Stored user email in localStorage:",
            userEmail,
          );
        }

        if (!isActive) {
          // User is inactive � set user + mark OTP verified so the app renders
          // past the login gate and shows the InactiveUserModal (which fires in
          // checkUserStatus via setShowInactiveModal). Without isOtpVerified=true
          // the modal never renders and the user is stuck on the OTP screen.
          setUser(snapshotUserWithDbId(parsedUser));
          setIsOtpVerified(true);
          Session.markOtpVerified();
          setPostAuthBridge(false);
          return;
        }

        // Consent from verify-otp payload (DB). Resolve before leaving the bridge
        // so we never flash Login → consent/home.
        const needsConsent =
          isFlagEnabled("ff.consent-gate") &&
          shouldOpenConsentGate(
            parsedUser?.consentRequired === true,
            parsedUser,
          );
        setShowConsentGate(needsConsent);
        setUser(snapshotUserWithDbId(parsedUser));
        setIsOtpVerified(true);
        Session.markOtpVerified();
        setPostAuthBridge(false);

        // Unified CompleteProfile (name/email/gender/height/diet/photo) runs as the
        // first gate via the profile-completion effects — before activity and coach.
      } catch (error) {
        console.error("Failed to check OTP user status:", error);
        // On iOS, if everything fails, still try to log in
        setIsOtpVerified(true);
        Session.markOtpVerified();
        setPostAuthBridge(false);
      }
    } else {
      // No OTP user found, proceed with verification
      Session.clearAccountDeleted();
      setIsOtpVerified(true);
      Session.markOtpVerified();
      setPostAuthBridge(false);
    }
  };

  // Navigation flags are used directly (no useDeferredValue) so that tapping
  // any tab opens the page immediately even when image analysis is in-flight.
  // useDeferredValue was the root cause of the "navigation blocked" bug:
  // it always returns the stale false value first and only commits the new
  // true value in a background render, which gets interrupted by ongoing
  // urgent updates (setLoading, setImagePreview, setNutritionData�) and
  // never completes while analysis runs.

  // [BUG 3 FIX] No full-screen loading spinners anywhere. New installs and
  // returning users alike fall straight through to Login / Home. The native
  // Capacitor splash already covers app cold-start; once React mounts we go
  // directly to the correct route. Background auth/profile checks continue
  // silently � they just don't show a UI spinner.

  // silently they just don't show a UI spinner.

  const inactiveModalPortal = showInactiveModal ? (
    <InactiveUserModal
      userEmail={
        user?.email || user?.Email || Session.getUserEmail() || "your account"
      }
      coachName={inactiveCoachName}
      coachNameLoading={inactiveCoachNameLoading}
      onClose={handleInactiveModalClose}
      onContactCoach={handleContactCoach}
    />
  ) : null;

  const alertModalPortal = (
    <CustomAlertModal
      isOpen={alertModal.isOpen}
      onClose={() => setAlertModal((prev) => ({ ...prev, isOpen: false }))}
      title={alertModal.title}
      message={alertModal.message}
      type={alertModal.type}
      confirmText={alertModal.confirmText}
      cancelText={alertModal.cancelText}
      onConfirm={alertModal.onConfirm}
    />
  );

  // -------------------------------------------------------------------------
  // HIGHEST PRIORITY: App version hard block (server update_required).
  // Must win over Home / login / coach OTP so old clients cannot bypass.
  // -------------------------------------------------------------------------
  if (versionPolicy.blocked) {
    return (
      <AppVersionHardBlock
        policy={versionPolicy.policy}
        onUpdateNow={mandatoryUpdate.retryUpdate}
        playUnavailable={mandatoryUpdate.playUnavailable}
        androidUpdating={
          mandatoryUpdate.phase === "play_flow" ||
          mandatoryUpdate.phase === "starting"
        }
        awaitingRetry={mandatoryUpdate.phase === "awaiting_retry"}
      />
    );
  }

  // -------------------------------------------------------------------------
  // HIGHEST PRIORITY: Show waiting modal if contacting coach
  // This MUST be before ALL other render branches so nothing can block it
  // -------------------------------------------------------------------------
  if (isWaitingForCoachOTP) {
    return (
      <>
        {alertModalPortal}
        <WaitingForCoachModal />
      </>
    );
  }
  // -------------------------------------------------------------------------

  // HIGHEST PRIORITY: Inactive reactivation — full-screen coach OTP entry.
  // Must replace Login entirely; overlay-on-Login was hidden behind lazy Suspense.
  if (showValidateOTP && isInactiveReactivationFlow) {
    return (
      <>
        {alertModalPortal}
        <Suspense
          fallback={
            <div
              className="fixed inset-0 z-[999999] flex items-center justify-center bg-white"
              aria-busy="true"
              aria-label="Loading verification screen"
            >
              <LoadingSpinner />
            </div>
          }
        >
          <ValidateOTP
            key="reactivation"
            isReactivationFlow
            userEmail={
              user?.email || user?.Email || Session.getUserEmail() || ""
            }
            coachName={inactiveCoachName || undefined}
            onClose={() => {
              isInactiveReactivationFlowRef.current = false;
              setShowValidateOTP(false);
              setIsInactiveReactivationFlow(false);
              handleSignOut();
            }}
            onSuccess={handleInactiveReactivationSuccess}
            onLogout={handleSignOut}
          />
        </Suspense>
      </>
    );
  }
  // -------------------------------------------------------------------------

  // Shared logo bridge — used after OTP while consent/status resolve (no Login flash).
  const authBridgeScreen = (
    <>
      {inactiveModalPortal}
      <div
        aria-busy="true"
        aria-label="Signing you in"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 10000,
          background: "#ffffff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <img
          src={wellnessValleyIcon}
          alt="Wellness Valley"
          style={{ width: 120, height: 120, objectFit: "contain" }}
        />
      </div>
    </>
  );

  if (postAuthBridge && !authBridgeExpired) {
    return authBridgeScreen;
  }

  if (authLoading && !authBridgeExpired) {
    // On native, show the logo overlay instead of a blank screen.
    if (Capacitor.isNativePlatform()) {
      return authBridgeScreen;
    }
    // On web, show the Login page while Firebase resolves.
    return (
      <>
        {inactiveModalPortal}
        <Login
          onSignIn={isMobileDevice() ? handleSignIn : handlePopupSignIn}
          loading={loading}
          error={error}
          onOtpVerified={handleOtpVerified}
        />
      </>
    );
  }

  // OTP user restore / post-OTP handoff — never remount Login (looks like a glitch).
  if (isOtpVerified && !user && !authBridgeExpired) {
    return authBridgeScreen;
  }

  // ADR-0006 — existing + returning users without DB consent cannot use the app.
  // Placed before profileChecking so consent is never skipped for logged-in users.
  if (
    isFlagEnabled("ff.consent-gate") &&
    showConsentGate &&
    user &&
    isOtpVerified
  ) {
    const consentUserId = user.id || user.UserId || user.userId;
    const consentEmail =
      user.email || user.Email || Session.getUserEmail() || "";
    const consentPhone = user.phone || user.PhoneNumber || "";
    const identityLabel =
      consentPhone ||
      consentEmail ||
      (consentUserId ? `User #${consentUserId}` : "");
    return (
      <ConsentForm
        mode="post-auth"
        identityLabel={identityLabel}
        submitting={consentSubmitting}
        onAgree={async () => {
          setConsentSubmitting(true);
          try {
            const result = await recordConsentAcceptance({
              userId: consentUserId,
              email: consentEmail || undefined,
            });
            if (!result.ok) {
              setAlertModal({
                isOpen: true,
                title: "Consent required",
                message:
                  result.data?.message ||
                  "Could not save your consent. Please try again.",
                type: "error",
                confirmText: "OK",
              });
              return;
            }
            persistLocalConsentAcceptance(CURRENT_CONSENT_VERSION);
            clearProfileCache({
              email: consentEmail || undefined,
              userId: consentUserId,
            });
            setUser((prev) => {
              if (!prev) return prev;
              const next = { ...prev, consentRequired: false };
              try {
                Session.setOtpUser(next);
              } catch {
                /* non-fatal */
              }
              return next;
            });
            setShowConsentGate(false);
          } catch (err) {
            setAlertModal({
              isOpen: true,
              title: "Consent required",
              message:
                err?.message ||
                "Could not save your consent. Please try again.",
              type: "error",
              confirmText: "OK",
            });
          } finally {
            setConsentSubmitting(false);
          }
        }}
        onDecline={async () => {
          setConsentSubmitting(true);
          try {
            // New / never-consented accounts: remove the identified row so we
            // do not keep an account without consent. Existing consented users
            // are never deleted here (server enforces that).
            await discardUnconsentedUser({
              userId: consentUserId,
              email: consentEmail || undefined,
            });
          } catch {
            // still sign out
          } finally {
            clearLocalConsentAcceptance();
            setShowConsentGate(false);
            setConsentSubmitting(false);
            await handleSignOut();
          }
        }}
      />
    );
  }

  // Profile check in progress — logo bridge (never flash Login after OTP).
  if (profileChecking) {
    return authBridgeScreen;
  }

  // ? iOS Sign-out gate: user explicitly signed out ? always show Login
  // This prevents Firebase silent re-auth from bypassing the logout
  if (forceLoggedOut) {
    return (
      <>
        {inactiveModalPortal}
        <Login
          onSignIn={isMobileDevice() ? handleSignIn : handlePopupSignIn}
          loading={loading}
          error={error}
          onOtpVerified={handleOtpVerified}
        />
      </>
    );
  }

  // Authentication flow
  if (!user && !isOtpVerified) {
    return (
      <>
        <Login
          onSignIn={isMobileDevice() ? handleSignIn : handlePopupSignIn}
          loading={loading}
          error={error}
          onOtpVerified={handleOtpVerified}
        />
        {showInactiveModal && (
          <InactiveUserModal
            userEmail={
              user?.email ||
              user?.Email ||
              Session.getUserEmail() ||
              "your account"
            }
            coachName={inactiveCoachName}
            coachNameLoading={inactiveCoachNameLoading}
            onClose={handleInactiveModalClose}
            onContactCoach={handleContactCoach}
          />
        )}
        {showUserNotFoundModal && (
          <UserNotFoundModal
            userEmail={user?.email || user?.Email || "your account"}
            onClose={handleUserNotFoundModalClose}
          />
        )}
        {isWaitingForCoachOTP &&
          ReactDOM.createPortal(<WaitingForCoachModal />, document.body)}
      </>
    );
  }
  const isGoogleUserCheck = user && isGoogleUser(user);

  if (!isOtpVerified && !isGoogleUserCheck) {
    return (
      <>
        {alertModalPortal}
        <Login
          onSignIn={isMobileDevice() ? handleSignIn : handlePopupSignIn}
          loading={loading}
          error={error}
          onOtpVerified={handleOtpVerified}
        />
        {showInactiveModal && (
          <InactiveUserModal
            userEmail={
              user?.email ||
              user?.Email ||
              Session.getUserEmail() ||
              "your account"
            }
            coachName={inactiveCoachName}
            coachNameLoading={inactiveCoachNameLoading}
            onClose={handleInactiveModalClose}
            onContactCoach={handleContactCoach}
          />
        )}
        {showUserNotFoundModal && (
          <UserNotFoundModal
            userEmail={user?.email || user?.Email || "your account"}
            onClose={handleUserNotFoundModalClose}
          />
        )}
        {/* Waiting for Coach OTP - Portal renders to document.body */}
        {isWaitingForCoachOTP &&
          ReactDOM.createPortal(<WaitingForCoachModal />, document.body)}
      </>
    );
  }

  const adminLikeRole = isAdminLikeRole(userRole);

  // Home + nav keep-alive: visited modules stay mounted (display:none when
  // inactive) so scroll / search / filters survive tab switches. Exclusive
  // overlays (profile, classify, wellness-score, admin) still mount on top.
  // (see homeDashboardActivity + NutritionRefreshContext.triggerRefresh).
  const keepAlivePanels = [];
  let exclusiveOverlay = null;

  // Inline Profile Page — full-screen, below nav bar (no modal overlay)
  // Hard onboarding wizards only — soft resolve flags must not hide Profile on Home.
  if (showProfilePage && !onboardingHardBlocking) {
    exclusiveOverlay = (
      <div className="ios-full-page bg-gray-50">
        <Header
          navOnly
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage={null}
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
        />
        <div className="ios-scroll-body">
          <ProfilePageErrorBoundary onBack={() => navigateTo("home")}>
            <UserProfilePage
              user={user}
              userRole={userRole}
              allowedPages={navAccessPages}
              onBack={() => navigateTo("home")}
              onSignOut={handleSignOut}
              onProfileUpdate={(profileData) => {
                const email =
                  profileData?.email ||
                  user?.email ||
                  Session.getUserEmail() ||
                  "";
                if (profileData?.email) {
                  Session.setUserEmail(profileData.email);
                }
                if (profileData?.adopted && profileData?.userId) {
                  Session.setDbUserId(profileData.userId);
                  clearUserIdCache();
                }
                // Persist otpUser so refresh restores the recovered account
                // (same pattern as OnboardingIdentityPage). Without this, refresh
                // reloads the pre-recover id/email from localStorage.
                if (profileData?.email || profileData?.adopted) {
                  const cachedRaw = Session.getOtpUserRaw();
                  if (cachedRaw) {
                    try {
                      const cached = JSON.parse(cachedRaw);
                      Session.setOtpUser({
                        ...cached,
                        ...(profileData.email
                          ? {
                              email: profileData.email,
                              Email: profileData.email,
                            }
                          : {}),
                        ...(profileData.adopted && profileData.userId
                          ? {
                              id: profileData.userId,
                              UserId: profileData.userId,
                              userId: profileData.userId,
                            }
                          : {}),
                        ...(profileData.phone
                          ? {
                              phone: profileData.phone,
                              phoneNumber: profileData.phone,
                              PhoneNumber: profileData.phone,
                            }
                          : {}),
                        ...(profileData.name?.trim()
                          ? {
                              username: profileData.name.trim(),
                              userName: profileData.name.trim(),
                              UserName: profileData.name.trim(),
                            }
                          : {}),
                      });
                    } catch {
                      /* non-fatal */
                    }
                  }
                }
                if (profileData?.email || profileData?.adopted) {
                  setUser((prevUser) => {
                    if (!prevUser) return prevUser;
                    return {
                      ...prevUser,
                      email: profileData.email || prevUser.email,
                      Email: profileData.email || prevUser.Email,
                      ...(profileData.name?.trim()
                        ? {
                            username: profileData.name.trim(),
                            userName: profileData.name.trim(),
                            displayName: profileData.name.trim(),
                          }
                        : {}),
                      ...(profileData.adopted && profileData.userId
                        ? {
                            id: profileData.userId,
                            UserId: profileData.userId,
                            userId: profileData.userId,
                            phone: profileData.phone || prevUser.phone,
                            phoneNumber:
                              profileData.phone || prevUser.phoneNumber,
                          }
                        : {}),
                    };
                  });
                }
                profileCompletedRef.current = false;
                // silent: stay on My Profile — non-silent sets profileChecking and
                // swaps the whole app to the auth bridge (looks like a full reload).
                checkProfileCompletion(email, user, {
                  afterSave: true,
                  silent: true,
                });
                if (profileData?.name?.trim()) {
                  setSavedUserName(profileData.name.trim());
                  if (email) cacheProfileUserName(email, profileData.name);
                }
                // Keep share cards + any prop-drilled avatars on the same photo source.
                if (profileData?.profileImage) {
                  setSavedProfileImage(profileData.profileImage);
                  setUser((prevUser) => ({
                    ...prevUser,
                    profileImage: profileData.profileImage,
                    ProfileImage: profileData.profileImage,
                    photoURL: profileData.profileImage,
                  }));
                }
                if (profileData?.bmr || profileData?.physicalActivityLevel) {
                  setBmrUpdateKey((prev) => prev + 1);
                }
                if (profileData?.physicalActivityLevel) {
                  physicalActivityConfirmedRef.current = true;
                }
                if (profileData?.teamSearchRefresh) {
                  setTeamSearchRefreshKey((k) => k + 1);
                }
                // Increment profileKey so Header re-fetches avatar/name
                setHeaderProfileKey((k) => k + 1);
                // Refresh Home cards under the profile overlay (no full-app gate).
                triggerNutritionRefresh({
                  immediate: true,
                  source: "profile-update",
                });
                setBodyParamsRefreshKey((k) => k + 1);
              }}
            />
          </ProfilePageErrorBoundary>
        </div>
      </div>
    );
  }

  if (showDashboard) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-dashboard"
        pageId="dashboard"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-[#e8f5e9]"
      >
        {/* Full Wellness Valley header + nav on every main tab. */}
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="dashboard"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense fallback={null}>
            <Dashboard
              user={user}
              onBack={showMainPage}
              apiBaseUrl={apiBaseUrl}
              tabVisitKey={tabVisitKeys.dashboard ?? 0}
              initialTab={dashboardInitialTab}
              userRole={userRole}
              bmrUpdateKey={bmrUpdateKey}
              teamSearchRefreshKey={teamSearchRefreshKey}
              educationRefreshKey={educationRefreshKey}
              watchBurnedCalories={watchBurnedCalories}
              onWatchBurnedCaloriesReset={() => setWatchBurnedCalories(0)}
              initialSelectedMember={dashboardInitialSelectedMember}
              initialDate={dashboardInitialDate}
              initialMealId={dashboardInitialMealId}
              onStartBackgroundCaptureAi={startBackgroundCaptureAi}
              onToast={(msg) => showToast(msg)}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showWellnessCounselling) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-counselling"
        pageId="counselling"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="counselling"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense fallback={null}>
            <WellnessCounselling
              user={user}
              tabVisitKey={tabVisitKeys.counselling ?? 0}
              refreshKey={bodyParamsRefreshKey}
              onCardSaved={() => {
                setHeaderProfileKey((k) => k + 1);
                setBmrUpdateKey((k) => k + 1);
              }}
              onBack={() => navigateTo("home")}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showUniversityEnrollment) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-enrollment"
        pageId="enrollment"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="enrollment"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense fallback={null}>
            <WellnessUniversityEnrollment
              embedded
              user={user}
              userRole={userRole}
              savedUserName={savedUserName}
              tabVisitKey={tabVisitKeys.enrollment ?? 0}
              teamSearchRefreshKey={teamSearchRefreshKey}
              onBack={() => {
                enrollmentHistoryPushedRef.current = false;
                setActiveOverlayPage(null);
                window.history.replaceState({ wvPage: "main" }, "");
                Session.setCurrentPage("main");
              }}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showActivityReport) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-activity-report"
        pageId="activity-report"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="activity-report"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense fallback={null}>
            <ActivityReport
              user={user}
              userRole={userRole}
              apiBaseUrl={apiBaseUrl}
              tabVisitKey={tabVisitKeys["activity-report"] ?? 0}
              teamSearchRefreshKey={teamSearchRefreshKey}
              onBack={() => navigateTo("home")}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showActivityTimeReport) {
    exclusiveOverlay = exclusiveOverlay ?? (
      <div className="ios-full-page">
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="activity-report"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense fallback={null}>
            <ActivityTimeReport
              user={user}
              userRole={userRole}
              apiBaseUrl={apiBaseUrl}
              onBack={() => {
                setShowActivityTimeReport(false);
                setActiveOverlayPage(null);
                Session.setCurrentPage("main");
                const currentWvPage = window.history.state?.wvPage;
                if (currentWvPage && currentWvPage !== "main")
                  window.history.back();
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (showNutritionCentersMap) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-physical-club"
        pageId="physical-club"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-[#e8f5e9]"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="physical-club"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense
            fallback={
              <LoadingSpinner message="Loading nutrition centers map..." />
            }
          >
            <NutritionCentersMap
              embedded
              user={user}
              tabVisitKey={tabVisitKeys["physical-club"] ?? 0}
              mineFocusKey={clubMineFocusKey}
              savedCenter={savedClub}
              onSavedCenterConsumed={() => setSavedClub(null)}
              onBack={() => navigateTo("home")}
              onEditCenter={(center) => {
                setEditCenterData(center);
                setShowRegisterCenter(true);
              }}
              onRegisterCenter={() => {
                setEditCenterData(null);
                setShowRegisterCenter(true);
              }}
            />
          </Suspense>
        </div>
        {showRegisterCenter && (
          <Suspense fallback={null}>
            <NutritionCenterRegistration
              user={user}
              initialCenter={editCenterData}
              forceComplete={forceCompleteClub}
              onSaved={returnToMyClubs}
              onBack={() => {
                if (forceCompleteClub) return;
                setShowRegisterCenter(false);
                setEditCenterData(null);
                setForceCompleteClub(false);
              }}
            />
          </Suspense>
        )}
      </KeepAlivePanel>,
    );
  }

  if (showTestimonials) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-testimonials"
        pageId="testimonials"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="testimonials"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense
            fallback={<LoadingSpinner message="Loading testimonials�" />}
          >
            <TestimonialsPage
              user={{
                userId: user?.id ?? userContext?.userId ?? null,
                userName:
                  savedUserName ||
                  user?.userName ||
                  user?.username ||
                  user?.displayName ||
                  user?.name ||
                  null,
                profileImage: savedProfileImage || user?.photoURL || null,
                phoneNumber: user?.phoneNumber || user?.PhoneNumber || null,
              }}
              userRole={userRole}
              tabVisitKey={tabVisitKeys.testimonials ?? 0}
              onBack={() => navigateTo("home")}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showEvents && isFlagEnabled("ff.events")) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-events"
        pageId="events"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="events"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <EventsPage
            user={user}
            initialTab={eventsInitialTab}
            allowedPages={navAccessPages}
          />
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showBroadcast && isFlagEnabled("ff.broadcast")) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-broadcast"
        pageId="broadcast"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="broadcast"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense
            fallback={<LoadingSpinner message="Loading BroadCast..." />}
          >
            <BroadcastPage />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showCreateEvent && isFlagEnabled("ff.create-event")) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-create-event"
        pageId="create-event"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage={
            createEventTab === "checkin" ? "event-check-in" : "create-event"
          }
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense
            fallback={<LoadingSpinner message="Loading Create Event..." />}
          >
            <CreateEventPage user={user} initialTab={createEventTab} />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showPaidFeatures && isFlagEnabled("ff.coach-portfolio")) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-paid-features"
        pageId="paid-features"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="paid-features"
          onShowHome={() => navigateTo("home")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense
            fallback={<LoadingSpinner message="Loading Paid Feature..." />}
          >
            <PaidFeaturesPage
              userId={user?.id || user?.UserId || user?.userId || null}
              allowedPages={navAccessPages}
              onClose={() => navigateTo("home")}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showMapBusiness && isFlagEnabled("ff.gbp-listing")) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-map-business"
        pageId="map-business"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="map-business"
          onShowHome={() => navigateTo("home")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense
            fallback={
              <LoadingSpinner message="Loading Google Map Business..." />
            }
          >
            <MapBusinessNavPage
              userId={user?.id || user?.UserId || user?.userId || null}
              onClose={() => navigateTo("home")}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  if (showAdminConfigSetup && adminLikeRole) {
    exclusiveOverlay = exclusiveOverlay ?? (
      <Suspense
        fallback={<LoadingSpinner message="Loading Admin Config Setup..." />}
      >
        <AdminConfigSetup
          user={user}
          apiBaseUrl={apiBaseUrl}
          initialTab={adminConfigTab}
          onNavAccessSaved={reloadNavAccess}
          onBack={() => {
            setShowAdminConfigSetup(false);
            setActiveOverlayPage(null);
            void reloadNavAccess();
            refreshOnTabFocus();
            const currentWvPage = window.history.state?.wvPage;
            if (currentWvPage && currentWvPage !== "main")
              window.history.back();
          }}
        />
      </Suspense>
    );
  }

  if (showManualEntry && manualEntryPayload) {
    exclusiveOverlay = exclusiveOverlay ?? (
      <Suspense fallback={<LoadingSpinner message="Loading…" />}>
        <ManualEntryPage
          key={manualEntryPayload.clientKey || manualEntryPayload.captureId}
          userId={manualEntryPayload.userId}
          userEmail={user?.email || user?.Email || null}
          userName={user?.userName || user?.username || user?.name || null}
          apiBaseUrl={apiBaseUrl}
          captureId={manualEntryPayload.captureId}
          imageBase64={manualEntryPayload.imageBase64}
          onBack={() => {
            const pending = manualEntryPayload;
            // Always mark abandoned for this classify session so a deferred
            // requestIdleCallback cannot rewrite pendingClassifyCapture after
            // Cancel (that resurrected the tab-nav lock). Also tells the
            // in-flight POST path to discard an orphan capture when captureId
            // had not arrived yet.
            if (pending?.clientKey) {
              manualEntrySessionRef.current = {
                clientKey: pending.clientKey,
                abandoned: true,
              };
            }
            Session.clearPendingClassifyCapture();
            setCaptureFlowBusy(false);
            showManualEntryRef.current = false;
            setShowManualEntry(false);
            setManualEntryPayload(null);
            // Keep preview when AI food result is shown on Home NutritionCard.
            if (!keepHomeFoodPreviewRef.current) {
              setImagePreview(null);
            }
            keepHomeFoodPreviewRef.current = false;
            setActiveOverlayPage(null);
            Session.setCurrentPage("main");
            // Always land on Home — history.back() can pop to a stale Diary entry.
            window.history.replaceState({ wvPage: "main" }, "");
          }}
          onSaved={async (shareMeta) => {
            // Read image before onBack clears payload (exit awaits onSaved then onBack).
            // Do NOT refresh score here — ManualEntryPage refreshes after DB promote/save
            // so Home + sheet do not lock in a pre-save total.
            const image =
              shareMeta?.shareImage || manualEntryPayload?.imageBase64;
            if (shareMeta?.aiHomeResult?.cardData) {
              keepHomeFoodPreviewRef.current = true;
              const {
                cardData,
                imageBase64: aiImage,
                mealId,
                foodNames,
              } = shareMeta.aiHomeResult;
              setNutritionData(cardData);
              setImageType("food");
              setImagePreview(aiImage || image);
              setSelectedImage(null);
              setSavedNutritionMealId(mealId || null);
              setDetectedFoodNames(Array.isArray(foodNames) ? foodNames : []);
              processedImageRef.current = aiImage || image || null;
            }
            await shareCaptureAfterClassify(image, {
              activityCaption: shareMeta?.activityCaption || null,
              currentMarathonDay0Weight:
                shareMeta?.currentMarathonDay0Weight ?? null,
              wellnessScore: shareMeta?.wellnessScore ?? null,
            });
          }}
          onToast={(msg) => showToast(msg)}
          originalCapturedAt={manualEntryPayload.originalCapturedAt ?? null}
          onStartBackgroundAi={({
            reservationId,
            captureId,
            imageBase64,
            userId: uid,
          }) => {
            startBackgroundCaptureAi({
              captureId,
              imageBase64,
              userId: uid,
              reservationId: reservationId || null,
            });
          }}
        />
      </Suspense>
    );
  }

  if (showWellnessScore && isFlagEnabled("ff.wellness-score-sheet")) {
    exclusiveOverlay = exclusiveOverlay ?? (
      <Suspense
        fallback={<LoadingSpinner message="Loading Wellness Score..." />}
      >
        <WellnessScorePage
          key={wellnessScoreSession}
          user={user}
          userRole={userRole}
          apiBaseUrl={apiBaseUrl}
          nutritionRefreshKey={nutritionRefreshKey}
          teamSearchRefreshKey={teamSearchRefreshKey}
          initialDateRange={wellnessScoreInitialRange.dateRange}
          initialCustomStartDate={wellnessScoreInitialRange.customStartDate}
          initialCustomEndDate={wellnessScoreInitialRange.customEndDate}
          canManageTimeWindows={adminLikeRole}
          onBack={(rangeOpts = {}) => {
            setShowWellnessScore(false);
            setActiveOverlayPage(null);
            // Sync sheet date filter back to Home (e.g. Yesterday → Today).
            if (rangeOpts.dateRange) {
              const next = {
                dateRange: rangeOpts.dateRange,
                customStartDate: rangeOpts.customStartDate ?? null,
                customEndDate: rangeOpts.customEndDate ?? null,
              };
              setHomeCarouselDateRange(next);
              setWellnessScoreInitialRange(next);
            }
            // Record activity first, then seed with that watermark so the
            // Home invalidate+refetch restores this pin instead of wiping it
            // (old order seeded then refresh cleared the seed → Home stayed stale).
            triggerNutritionRefresh({
              immediate: true,
              source: "wellness-score-closed",
            });
            if (
              rangeOpts.scoreData &&
              rangeOpts.userId &&
              rangeOpts.scoreDate &&
              !rangeOpts.isMultiDay
            ) {
              seedDailyWellnessScoreCache(
                rangeOpts.userId,
                rangeOpts.scoreDate,
                rangeOpts.scoreData,
              );
            }
            const currentWvPage = window.history.state?.wvPage;
            if (currentWvPage && currentWvPage !== "main")
              window.history.back();
          }}
        />
      </Suspense>
    );
  }

  if (
    showReports &&
    isFlagEnabled("ff.reports-module") &&
    canAccessReportsModule(userRole)
  ) {
    keepAlivePanels.push(
      <KeepAlivePanel
        key="ka-reports"
        pageId="reports"
        activeOverlayPage={activeOverlayPage}
        className="ios-full-page bg-gray-50"
      >
        <Header
          user={user}
          userRole={userRole}
          allowedPages={navAccessPages}
          activePage="reports"
          onShowHome={() => navigateTo("home")}
          onShowEvents={() => navigateTo("events")}
          onShowBackgroundHistory={() => navigateTo("dashboard")}
          onShowWellnessEnrollment={() => navigateTo("enrollment")}
          onShowWellnessCounselling={() => navigateTo("counselling")}
          onShowNutritionCentersMap={() => navigateTo("physical-club")}
          onShowActivityReport={() => navigateTo("activity-report")}
          onShowTestimonials={() => navigateTo("testimonials")}
          onShowBroadcast={() => navigateTo("broadcast")}
          onShowCreateEvent={() => navigateTo("create-event")}
          onShowPaidFeatures={() => navigateTo("paid-features")}
          onShowMapBusiness={() => navigateTo("map-business")}
          onShowEventCheckIn={() => navigateTo("event-check-in")}
          onShowReports={() => navigateTo("reports")}
          onOpenProfile={() => navigateTo("profile")}
          profileKey={headerProfileKey}
          isIdealWeight={
            lastWeight && idealWeight
              ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                Number(lastWeight) <= idealWeight.value + 0.5
              : undefined
          }
        />
        <div className="ios-scroll-body">
          <Suspense fallback={<LoadingSpinner message="Loading reports…" />}>
            <ReportsDashboard
              user={user}
              userRole={userRole}
              tabVisitKey={tabVisitKeys.reports ?? 0}
              teamSearchRefreshKey={teamSearchRefreshKey}
              initialTab={reportsDashboardTab}
              onLeave={() => navigateTo("home")}
            />
          </Suspense>
        </div>
      </KeepAlivePanel>,
    );
  }

  // Main app interface — Home + visited nav modules stay mounted (display:none)
  const overlayVisible = Boolean(activeOverlayPage);
  return (
    <>
      <NetworkStatusNotice />
      <div
        style={{ display: overlayVisible ? "none" : undefined }}
        aria-hidden={overlayVisible}
      >
        <LocationGuard>
          <div
            className="ios-full-page"
            style={{
              background: "var(--wv-page-wash)",
            }}
          >
            {/* -- Permission denied modal (canRequest: true) ---------------------
          Location only. Camera must NEVER use this gate (App Store 5.1.1(iv)).
          Small overlay card: "<Perm> permission is required to continue."
          [ Allow Again ] immediately re-invokes the native OS dialog.
          [ Exit ] closes the app. */}
            {/* Legacy hard gates disabled for Camera/Photos/Location (5.1.1(iv)).
          Soft Settings notices use CameraPermissionNeededModal below. */}
            {false && activePermission?.canRequest === true && (
              <PermissionDeniedModal
                type={activePermission.type}
                config={
                  PermissionManager.PERMISSION_CONFIG[activePermission.type]
                }
                onAllow={() => handlePermissionAllow(activePermission.type)}
                onExit={() => {
                  import("@capacitor/app").then(({ App: CApp }) =>
                    CApp.exitApp(),
                  );
                }}
                loading={permissionDialogLoading}
              />
            )}
            {false && activePermission?.canRequest === false && (
              <PermissionBlockedPage
                type={activePermission.type}
                config={
                  PermissionManager.PERMISSION_CONFIG[activePermission.type]
                }
                onOpenSettings={() => PermissionManager.openAppSettings()}
                onExit={() => {
                  import("@capacitor/app").then(({ App: CApp }) =>
                    CApp.exitApp(),
                  );
                }}
              />
            )}

            {/* Camera feature-use notice — dismissible; Settings link only.
          Shown when the user taps Take Photo after Camera was denied.
          Never "Allow Again" / never Exit / never blocks the whole app. */}
            {mediaPermissionNeeded && (
              <CameraPermissionNeededModal
                kind={mediaPermissionNeeded}
                onOpenSettings={async () => {
                  try {
                    if (mediaPermissionNeeded === "location") {
                      await nativeLifecycle.openLocationPermissionSettings();
                    } else {
                      await PermissionManager.openAppSettings();
                    }
                  } catch (err) {
                    console.warn("[App] openAppSettings failed:", err);
                  } finally {
                    setMediaPermissionNeeded(null);
                  }
                }}
                onDismiss={() => setMediaPermissionNeeded(null)}
              />
            )}

            {/* GPS hard-block disabled (App Store 5.1.1(iv) — do not trap the app).
          Location Services issues are handled at feature use with a soft notice. */}
            {false && showGpsRequired && (
              <GpsRequiredModal
                platform={Capacitor.getPlatform()}
                onOpenSettings={() => nativeLifecycle.openLocationSettings()}
              />
            )}
            {/* Launch overlay � covers the home screen from app start until the
          native camera overlay appears. Looks identical to the native splash
          (white + centred logo) so the transition is seamless: native splash
          fades, our overlay is already there, then camera opens on top.
          Dismissed right before openCamera() is called (see camera effect). */}
            {showLaunchOverlay && (
              <div
                aria-hidden="true"
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 10000,
                  background: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <img
                  src={wellnessValleyIcon}
                  alt=""
                  style={{ width: 120, height: 120, objectFit: "contain" }}
                />
              </div>
            )}

            {/* ? Share-pending overlay � covers the home screen during the brief
          window between native-camera close and WhatsApp share-sheet open.
          Glitter animations keep the user engaged so they don't navigate away. */}
            {sharingPendingImage && (
              <>
                <style>{`
            @keyframes _wb_shimmer {
              0%   { transform: translateX(-120%) skewX(-18deg); }
              100% { transform: translateX(350%)  skewX(-18deg); }
            }
            @keyframes _wb_sparkle {
              0%   { opacity: 0; transform: translateY(0)    scale(0);   }
              15%  { opacity: 1; transform: translateY(-14px) scale(1.1); }
              75%  { opacity: 0.9; transform: translateY(-55px) scale(0.75); }
              100% { opacity: 0; transform: translateY(-75px) scale(0);   }
            }
            @keyframes _wb_glow_pulse {
              0%, 100% { box-shadow: 0 0 0 0 rgba(255,215,0,0.55), 0 0 24px 6px rgba(255,140,0,0.25); }
              50%       { box-shadow: 0 0 0 14px rgba(255,215,0,0), 0 0 40px 12px rgba(255,140,0,0.4); }
            }
            @keyframes _wb_dot {
              0%, 80%, 100% { transform: scale(0.55); opacity: 0.35; }
              40%           { transform: scale(1.05); opacity: 1; }
            }
            @keyframes _wb_pill_in {
              from { opacity: 0; transform: translateY(18px) scale(0.95); }
              to   { opacity: 1; transform: translateY(0)    scale(1);    }
            }
            @keyframes _wb_stars_spin {
              from { transform: rotate(0deg);   }
              to   { transform: rotate(360deg); }
            }
          `}</style>

                <div
                  aria-hidden="true"
                  style={{
                    position: "fixed",
                    inset: 0,
                    zIndex: 9999,
                    background: "linear-gradient(160deg,#0a0a0a 0%,#111 100%)",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "16px 12px 32px",
                    gap: 0,
                  }}
                >
                  {/* -- Photo with shimmer + glow ring -- */}
                  <div
                    style={{
                      position: "relative",
                      maxWidth: "100%",
                      width: "100%",
                      flex: "1 1 auto",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: 18,
                      animation: "_wb_glow_pulse 2s ease-in-out infinite",
                      overflow: "hidden",
                    }}
                  >
                    <img
                      src={sharingPendingImage}
                      alt=""
                      style={{
                        maxWidth: "100%",
                        maxHeight: "100%",
                        width: "100%",
                        objectFit: "contain",
                        display: "block",
                        borderRadius: 18,
                      }}
                    />

                    {/* Shimmer sweep */}
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        overflow: "hidden",
                        borderRadius: 18,
                        pointerEvents: "none",
                      }}
                    >
                      <div
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "45%",
                          height: "100%",
                          background:
                            "linear-gradient(90deg,transparent 0%,rgba(255,255,255,0.22) 50%,transparent 100%)",
                          animation: "_wb_shimmer 1.7s ease-in-out infinite",
                          animationDelay: "0.4s",
                        }}
                      />
                    </div>

                    {/* Sparkle particles � distributed across image width */}
                    {[
                      { color: "#FFD700", left: "8%", delay: 0 },
                      { color: "#FF69B4", left: "20%", delay: 0.25 },
                      { color: "#00CFFF", left: "35%", delay: 0.1 },
                      { color: "#7CFC00", left: "50%", delay: 0.45 },
                      { color: "#FFD700", left: "63%", delay: 0.15 },
                      { color: "#FF8C00", left: "76%", delay: 0.35 },
                      { color: "#E88EFF", left: "88%", delay: 0.05 },
                      { color: "#00CFFF", left: "30%", delay: 0.55 },
                      { color: "#FFD700", left: "55%", delay: 0.65 },
                      { color: "#FF69B4", left: "72%", delay: 0.3 },
                    ].map((p, i) => (
                      <div
                        key={i}
                        style={{
                          position: "absolute",
                          bottom: "8%",
                          left: p.left,
                          width: 7,
                          height: 7,
                          borderRadius: "50%",
                          background: p.color,
                          boxShadow: `0 0 6px 2px ${p.color}99`,
                          animation: `_wb_sparkle ${
                            1.3 + i * 0.12
                          }s ease-out infinite`,
                          animationDelay: `${p.delay}s`,
                          pointerEvents: "none",
                        }}
                      />
                    ))}
                  </div>

                  {/* -- Bottom status pill -- */}
                  <div
                    style={{
                      marginTop: 24,
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      background: "rgba(255,255,255,0.10)",
                      backdropFilter: "blur(12px)",
                      WebkitBackdropFilter: "blur(12px)",
                      borderRadius: 999,
                      padding: "11px 24px",
                      border: "1px solid rgba(255,255,255,0.18)",
                      animation:
                        "_wb_pill_in 0.45s cubic-bezier(0.34,1.56,0.64,1) both",
                      animationDelay: "0.1s",
                      boxShadow: "0 4px 24px rgba(0,0,0,0.4)",
                      flexShrink: 0,
                    }}
                  >
                    <Sparkles
                      size={20}
                      color="#FFD700"
                      aria-hidden="true"
                      style={{
                        flexShrink: 0,
                        animation: "_wb_stars_spin 3s linear infinite",
                      }}
                    />

                    <span
                      style={{
                        color: "#fff",
                        fontSize: 14,
                        fontWeight: 700,
                        letterSpacing: 0.3,
                        whiteSpace: "nowrap",
                      }}
                    >
                      Getting ready to share
                    </span>

                    {/* Bouncing dots */}
                    <div
                      style={{ display: "flex", gap: 5, alignItems: "center" }}
                    >
                      {[0, 1, 2].map((i) => (
                        <div
                          key={i}
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: "50%",
                            background: "#FFD700",
                            boxShadow: "0 0 4px 1px #FFD70088",
                            animation: "_wb_dot 1.3s ease-in-out infinite",
                            animationDelay: `${i * 0.22}s`,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
            <Header
              user={user}
              userRole={userRole}
              allowedPages={navAccessPages}
              onShowBackgroundHistory={() => navigateTo("dashboard")}
              onShowHome={() => navigateTo("home")}
              onShowEvents={() => navigateTo("events")}
              onShowWellnessEnrollment={() => navigateTo("enrollment")}
              onShowWellnessCounselling={() => navigateTo("counselling")}
              onShowNutritionCentersMap={() => navigateTo("physical-club")}
              onShowActivityReport={() => navigateTo("activity-report")}
              onShowTestimonials={() => navigateTo("testimonials")}
              onShowBroadcast={() => navigateTo("broadcast")}
              onShowCreateEvent={() => navigateTo("create-event")}
              onShowPaidFeatures={() => navigateTo("paid-features")}
              onShowMapBusiness={() => navigateTo("map-business")}
              onShowEventCheckIn={() => navigateTo("event-check-in")}
              onShowReports={() => navigateTo("reports")}
              onShowWellnessScoreSetup={() =>
                navigateTo("wellness-score-setup")
              }
              wellnessScoreSetupEnabled={
                ["admin", "developer"].includes(userRole) &&
                isFlagEnabled("ff.wellness-score-sheet")
              }
              activePage={
                showDashboard
                  ? "dashboard"
                  : showUniversityEnrollment
                    ? "enrollment"
                    : showWellnessCounselling
                      ? "counselling"
                      : showNutritionCentersMap
                        ? "physical-club"
                        : showActivityReport || showActivityTimeReport
                          ? "activity-report"
                          : showTestimonials
                            ? "testimonials"
                            : showEvents
                              ? "events"
                              : showBroadcast
                                ? "broadcast"
                                : showCreateEvent
                                  ? createEventTab === "checkin"
                                    ? "event-check-in"
                                    : "create-event"
                                  : showMapBusiness
                                    ? "map-business"
                                    : showPaidFeatures
                                      ? "paid-features"
                                      : showReports
                                        ? "reports"
                                        : showAdminConfigSetup
                                          ? "admin-config-setup"
                                          : "home"
              }
              onShowRegisterCenter={null}
              onSignOut={handleSignOut}
              onLeaderboardRefresh={handleLeaderboardRefresh}
              onOpenProfile={() => {
                if (onboardingHardBlockingRef.current) return;
                navigateTo("profile");
              }}
              profileKey={headerProfileKey}
              isIdealWeight={
                lastWeight && idealWeight
                  ? Number(lastWeight) >= idealWeight.min - 0.5 &&
                    Number(lastWeight) <= idealWeight.value + 0.5
                  : undefined
              }
              // manualModeActive={manualModeActive}   // AI TOGGLE DISABLED
              // onToggleManualMode={toggleManualMode}  // AI TOGGLE DISABLED
              onProfileSaved={(profileData) => {
                const email = user?.email || Session.getUserEmail() || "";
                profileCompletedRef.current = false;
                // silent: avoid full-app auth bridge / profileChecking gate on save.
                checkProfileCompletion(email, user, {
                  afterSave: true,
                  silent: true,
                });
                if (profileData?.name?.trim()) {
                  setSavedUserName(profileData.name.trim());
                  cacheProfileUserName(email, profileData.name);
                }
                // If a new BMR was saved, force NutritionDashboard to re-fetch it
                if (profileData?.bmr || profileData?.physicalActivityLevel) {
                  setBmrUpdateKey((prev) => prev + 1);
                }
                if (profileData?.physicalActivityLevel) {
                  physicalActivityConfirmedRef.current = true;
                }
                triggerNutritionRefresh({
                  immediate: true,
                  source: "profile-saved",
                });
                setBodyParamsRefreshKey((k) => k + 1);
              }}
            />

            <div
              className="flex-1 overflow-y-auto px-2 xs:px-3 pt-0.5 flex flex-col"
              style={{
                paddingBottom: "max(env(safe-area-inset-bottom, 0px), 16px)",
              }}
            >
              <div className="max-w-lg w-full mx-auto space-y-2 xs:space-y-3 py-1 flex-1 flex flex-col">
                {/* Back button toast message */}
                {toast.visible && (
                  <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] left-1/2 transform -translate-x-1/2 bg-white text-gray-800 px-4 py-2 rounded-lg shadow-xl z-[9999] text-sm border border-gray-200 whitespace-nowrap">
                    {toast.message}
                  </div>
                )}

                {/* -- Hero banner: greeting + Camera / Gallery CTAs (sticky while home scrolls) -- */}
                <div className="sticky top-0 z-20 -mx-2 xs:-mx-3 px-2 xs:px-3 pt-0.5 pb-1 bg-[var(--wv-page)]">
                  <div
                    className="mx-1 mt-0 rounded-2xl overflow-hidden shadow-lg"
                    style={{ background: "var(--wv-hero)" }}
                  >
                    <div className="px-2 pt-1 pb-2">
                      {/* Date pill */}
                      <div className="flex items-center justify-between">
                        {/* Date */}
                        <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">
                          {new Date().toLocaleDateString("en-US", {
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                          })}
                        </p>

                        {/* Greeting */}
                        <h2 className="text-xs font-bold text-white text-right inline-flex items-center justify-end gap-1 max-w-[65%] ml-auto">
                          {(() => {
                            const h = new Date().getHours();
                            const phoneNumber =
                              user?.phoneNumber ||
                              user?.PhoneNumber ||
                              user?.phone;
                            const email = user?.email || user?.Email;
                            const candidates = [
                              savedUserName,
                              user?.userName,
                              user?.username,
                              user?.displayName,
                            ];
                            const raw =
                              candidates.find((n) =>
                                hasValidProfileName(n, { email, phoneNumber }),
                              ) || "";
                            const firstName =
                              String(raw).trim().split(/\s+/)[0] || "";

                            const name = firstName
                              ? firstName.charAt(0).toUpperCase() +
                                firstName.slice(1).toLowerCase()
                              : "";

                            const greeting =
                              h < 12
                                ? "Good Morning"
                                : h < 17
                                  ? "Good Afternoon"
                                  : "Good Evening";

                            return (
                              <>
                                <span>
                                  {name
                                    ? `${greeting}, ${name}!`
                                    : `${greeting}!`}
                                </span>
                                <EmojiOrNative
                                  emoji="👋"
                                  className="w-3.5 h-3.5"
                                  nativeClassName="text-xs"
                                />
                              </>
                            );
                          })()}
                        </h2>
                      </div>

                      {/* Camera — primary CTA opens camera directly; gallery icon for choosing existing photo */}
                      <div className="mt-1.5 flex gap-3">
                        <button
                          onClick={() =>
                            fileInputRef.current?.openCamera?.({
                              userInitiated: true,
                            })
                          }
                          disabled={loading}
                          className="flex-1 flex items-center justify-center gap-2.5 bg-white rounded-xl py-3 shadow-sm active:scale-95 transition-transform disabled:opacity-50"
                          aria-label="Open camera"
                        >
                          <svg
                            className="w-5 h-5 text-emerald-700"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2}
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                            />
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                            />
                          </svg>
                          <span className="text-sm font-bold text-emerald-700">
                            Take Photo
                          </span>
                        </button>
                        <button
                          onClick={() => fileInputRef.current?.openGallery?.()}
                          disabled={loading}
                          className="flex-1 flex items-center justify-center gap-2.5 bg-white rounded-xl py-3 shadow-sm active:scale-95 transition-transform disabled:opacity-50"
                          aria-label="Choose from gallery"
                        >
                          <svg
                            className="w-5 h-5 text-emerald-700"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2}
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                            />
                          </svg>
                          <span className="text-sm font-bold text-emerald-700">
                            Gallery
                          </span>
                        </button>
                      </div>
                      <EventCancelledHomeNotice
                        user={user}
                        onOpenBookings={() => {
                          setEventsInitialTab("bookings");
                          navigateTo("events");
                        }}
                      />
                      <DetoxDayReminder user={user} />
                    </div>
                  </div>
                </div>

                {/* Today's Nutrition Carousel � Calories � Macros � Heart Healthy � Low Carb */}
                <HomeNutritionCarousel
                  user={user}
                  apiBaseUrl={apiBaseUrl}
                  bmrUpdateKey={bmrUpdateKey}
                  nutritionRefreshKey={nutritionRefreshKey}
                  watchBurnedCalories={watchBurnedCalories}
                  dateRange={homeCarouselDateRange.dateRange}
                  customStartDate={homeCarouselDateRange.customStartDate}
                  customEndDate={homeCarouselDateRange.customEndDate}
                  onDateRangeChange={(next) => {
                    setHomeCarouselDateRange({
                      dateRange: next.dateRange || "today",
                      customStartDate: next.customStartDate ?? null,
                      customEndDate: next.customEndDate ?? null,
                    });
                  }}
                  onOpenWellnessScore={(rangeOpts = {}) => {
                    const next = {
                      dateRange:
                        rangeOpts.dateRange ||
                        homeCarouselDateRange.dateRange ||
                        "today",
                      customStartDate:
                        rangeOpts.customStartDate ??
                        homeCarouselDateRange.customStartDate ??
                        null,
                      customEndDate:
                        rangeOpts.customEndDate ??
                        homeCarouselDateRange.customEndDate ??
                        null,
                    };
                    setWellnessScoreInitialRange(next);
                    setHomeCarouselDateRange(next);
                    const scoreDate = rangeOpts.scoreDate || null;
                    const scoreData = rangeOpts.scoreData || null;
                    const uid =
                      user?.id || user?.UserId || user?.userId || null;
                    if (scoreData && scoreDate && uid) {
                      seedDailyWellnessScoreCache(uid, scoreDate, scoreData);
                    }
                    navigateTo("wellness-score");
                  }}
                  onOpenWellnessScoreSetup={
                    ["admin", "developer"].includes(userRole)
                      ? () => navigateTo("wellness-score-setup")
                      : undefined
                  }
                />

                <ImageUpload
                  onImageSelect={handleImageSelect}
                  imagePreview={imagePreview}
                  loading={loading}
                  loadingState={loadingState}
                  imageType={imageType}
                  detectedFoodNames={detectedFoodNames}
                  ref={fileInputRef}
                  onHelpClick={() => setShowHowToUse(!showHowToUse)}
                  educationWindow={educationWindow}
                  onCameraStateChange={handleCameraStateChange}
                  onCameraPermissionNeeded={(kind = "camera") => {
                    if (kind === "photos") setMediaPermissionNeeded("photos");
                    else if (kind === "location")
                      setMediaPermissionNeeded("location");
                    else setMediaPermissionNeeded("camera");
                  }}
                />

                {/* Share Image + Link button removed: auto-share fires directly
              to WhatsApp as soon as food is identified (see auto-share
              useEffect above). The analysis stays visible after the user
              returns from WhatsApp so they can review their nutrition data. */}

                {/* Hidden off-screen template captured to image for the instant-share
              button. Matches the post-analysis NutritionCard share template
              (profile header + photo) minus the nutrition breakdown. */}
                {imageType === "food" &&
                  (imagePreview || processedImageRef.current) && (
                    <FoodImageShareCard
                      ref={foodShareCardRef}
                      user={user}
                      savedUserName={savedUserName}
                      savedProfileImage={savedProfileImage}
                      sharePhotoBase64={sharePhotoBase64}
                      imageSrc={imagePreview || processedImageRef.current}
                      foodNames={detectedFoodNames}
                    />
                  )}

                {imageType === "food" && nutritionData && (
                  <NutritionCard
                    data={nutritionData}
                    onDataUpdate={(updatedData) =>
                      setNutritionData((prev) => ({ ...prev, ...updatedData }))
                    }
                    user={user}
                    savedUserName={savedUserName}
                    savedProfileImage={savedProfileImage}
                    sharePhotoBase64={sharePhotoBase64}
                    imagePreview={imagePreview}
                    selectedImage={selectedImage}
                    savedMealId={savedNutritionMealId}
                    onClose={() => {
                      setNutritionData(null);
                      setImagePreview(null);
                      setSelectedImage(null);
                      setSavedNutritionMealId(null);
                      foodCaptureIdRef.current = null;
                      processedImageRef.current = null;
                      foodShareImageDataUrlRef.current = null;
                      setFoodShareUrl(null);
                    }}
                  />
                )}

                {/* Education Meeting Result */}
                {imageType === "education" && educationResult && (
                  <EducationLogCard
                    educationData={educationResult}
                    imagePreview={imagePreview}
                    user={user}
                    savedUserName={savedUserName}
                    savedProfileImage={savedProfileImage}
                    sharePhotoBase64={sharePhotoBase64}
                    onClose={() => {
                      setEducationResult(null);
                      setImagePreview(null);
                      setSelectedImage(null);
                    }}
                  />
                )}

                {/* Smartwatch / Fitness App Activity Result */}
                {imageType === "smartwatch" && watchResult && (
                  <WatchActivityCard
                    watchData={watchResult}
                    imagePreview={imagePreview}
                    user={user}
                    apiBaseUrl={apiBaseUrl}
                    onSaved={({ caloriesBurned }) => {
                      // Refresh Education tab
                      setEducationRefreshKey((k) => k + 1);
                      // Push burned calories to NutritionDashboard via Dashboard prop
                      if (caloriesBurned > 0)
                        setWatchBurnedCalories(caloriesBurned);
                    }}
                    onClose={() => {
                      setWatchResult(null);
                      setImagePreview(null);
                      setSelectedImage(null);
                      setImageType(null);
                    }}
                  />
                )}

                {/* Weight Loss Celebration - Shows confetti and joyful message on Home screen */}
                <CelebrationConfetti
                  show={showWeightCelebration}
                  message={weightCelebrationMessage}
                  onComplete={() => {
                    setShowWeightCelebration(false);
                  }}
                />

                {imageType === "weight" && weightResult && (
                  <>
                    {/* Off-screen weight share card \xe2\x80\x94 captured by precaptureShareImage for instant share */}
                    <WeightShareCard
                      ref={weightAnalysisShareRef}
                      user={user}
                      savedUserName={savedUserName}
                      savedProfileImage={savedProfileImage}
                      sharePhotoBase64={sharePhotoBase64}
                      imagePreview={imagePreview}
                      weightResult={weightResult}
                      weightDiff={weightDiff}
                      idealWeight={idealWeight}
                    />

                    {/* Visible weight result card */}
                    <WeightResultCard
                      weightResult={weightResult}
                      weightDiff={weightDiff}
                      idealWeight={idealWeight}
                      isEditingWeight={isEditingWeight}
                      editWeightValue={editWeightValue}
                      isSavingWeightEdit={isSavingWeightEdit}
                      weightEditError={weightEditError}
                      setEditWeightValue={setEditWeightValue}
                      setIsEditingWeight={setIsEditingWeight}
                      setWeightEditError={setWeightEditError}
                      handleWeightEditSave={handleWeightEditSave}
                    />
                  </>
                )}

                {/* Saving Toast � hidden during async capture (photo already saved) */}
                {saveLoading && loadingState !== "saved" && (
                  <div className="fixed bottom-0 left-0 right-0 flex justify-center z-50">
                    <div className="bg-green-600 text-white px-6 py-3 rounded-t-xl shadow-lg animate-pulse font-semibold">
                      {imageType === "weight"
                        ? "Saving your weight progress..."
                        : imageType === "education"
                          ? "Saving your study session..."
                          : "Saving your nutrition analysis..."}
                    </div>
                  </div>
                )}

                {/* Error Toast � hidden during async capture; analysis errors live in Diary only */}
                {saveError && loadingState !== "saved" && (
                  <div className="fixed bottom-0 left-0 right-0 flex justify-center z-50">
                    <div className="bg-red-600 text-white px-6 py-3 rounded-t-xl shadow-lg font-semibold">
                      {saveError}
                    </div>
                  </div>
                )}

                {showHowToUse && (
                  <div className="bg-white rounded-xl shadow-lg border border-green-200 p-4 relative">
                    {" "}
                    <button
                      onClick={() => setShowHowToUse(false)}
                      className="absolute top-4 right-4 text-gray-600 text-xl hover:text-gray-800 transition-colors focus:outline-none"
                      aria-label="Close"
                    >
                      {" "}
                      ?{" "}
                    </button>{" "}
                    <h3 className="font-semibold text-green-700 mb-2">
                      ?? How to use:
                    </h3>{" "}
                    <div className="space-y-3">
                      {" "}
                      <div>
                        {" "}
                        <h4 className="font-medium text-green-600 mb-1">
                          {" "}
                          ?? Image Analysis:{" "}
                        </h4>
                        <ol className="text-sm text-gray-600 space-y-1 ml-4">
                          <li>1. Take a clear photo of your food or weight</li>
                          <li>
                            2. Make sure the food or weight are well-lit and
                            visible
                          </li>
                          <li>
                            3. View detailed nutrition breakdown for detected
                            foods or weights
                          </li>
                        </ol>
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-200">
                      <h4 className="font-semibold text-green-700 mb-2">
                        ?? Tips for better results:
                      </h4>
                      <ul className="text-xs text-gray-600 space-y-1">
                        <li>? Take photos in good lighting conditions </li>
                        <li>
                          ? Ensure food items or weights are clearly visible
                        </li>
                        <li>? Avoid cluttered backgrounds </li>
                        <li>
                          ? For text queries, be specific about preparation
                          methods{" "}
                        </li>
                      </ul>
                    </div>
                  </div>
                )}

                {/* Bottom leaderboard tiles — static (no marquee scroll) */}
                <div className="space-y-2 xs:space-y-3 pt-1">
                  {isFlagEnabled("ff.wellness-score-sheet") && (
                    <WellnessScoreLeaderboard
                      ref={wellnessLeaderboardRef}
                      variant="tile"
                      apiBaseUrl={apiBaseUrl}
                      topN={10}
                      userId={readNumericDbUserId(user)}
                      email={
                        user?.email ||
                        user?.Email ||
                        Session.getUserEmail() ||
                        ""
                      }
                      viewerName={savedUserName}
                    />
                  )}
                  <WeightLossLeaderboard
                    ref={leaderboardRef}
                    variant="tile"
                    apiBaseUrl={apiBaseUrl}
                    topN={LEADERBOARD_CONFIG.TOP_N}
                    userId={readNumericDbUserId(user)}
                    email={
                      user?.email || user?.Email || Session.getUserEmail() || ""
                    }
                  />
                </div>

                {/* Safe-area bottom padding */}
                <div
                  style={{
                    minHeight: "env(safe-area-inset-bottom, 12px)",
                    height: "env(safe-area-inset-bottom, 12px)",
                  }}
                />
              </div>
              {/* end max-w-lg inner */}
            </div>
            {/* end flex-1 scroll area */}

            {/* Inactive User Modal */}
            {showInactiveModal && (
              <InactiveUserModal
                userEmail={user?.email || user?.Email || "your account"}
                coachName={inactiveCoachName}
                coachNameLoading={inactiveCoachNameLoading}
                onClose={handleInactiveModalClose}
                onContactCoach={handleContactCoach}
              />
            )}

            {/* Manual Mode Toast */}
            {manualModeToast && (
              <div
                key={manualModeToast}
                className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] pointer-events-none animate-manual-toast"
              >
                <span
                  className={`text-xs font-semibold tracking-wide ${
                    manualModeToast === "enabled"
                      ? "text-green-500"
                      : "text-gray-400"
                  }`}
                >
                  {manualModeToast === "enabled"
                    ? "? Manual mode enabled"
                    : "? Manual mode disabled"}
                </span>
              </div>
            )}

            {/* User Not Found Modal */}
            {showUserNotFoundModal && (
              <UserNotFoundModal
                userEmail={user?.email || user?.Email || "your account"}
                onClose={handleUserNotFoundModalClose}
              />
            )}

            {/* PR 3 � Unknown / low-confidence capture disambiguation modal */}
            <UnknownCaptureModal
              isOpen={unknownCaptureModal.open}
              onClose={() =>
                setUnknownCaptureModal({
                  open: false,
                  pendingSharePromise: null,
                })
              }
              onPick={(chosenType) => {
                // Re-tag the capture row to the user's choice so the share link
                // resolves correctly and listAnalyses includes it in the right tab.
                updatePendingCaptureType(
                  unknownCaptureModal.pendingSharePromise,
                  chosenType,
                );
                setUnknownCaptureModal({
                  open: false,
                  pendingSharePromise: null,
                });
                setImageType(chosenType);
                if (chosenType === "food") {
                  setManualMealType(
                    getMealTypeFromTime(
                      imageTimestamp ? new Date(imageTimestamp) : new Date(),
                    ),
                  );
                  setShowManualFoodModal(true);
                } else if (chosenType === "weight") {
                  fetchLastWeight();
                  setCurrentWeightImage(null);
                  setShowManualWeightModal(true);
                } else if (chosenType === "education") {
                  setShowManualEducationModal(true);
                }
              }}
            />

            {/* PR-E � Unknown capture share-link viewer (image + Retry / Edit / Delete) */}
            <UnknownShareViewer
              isOpen={unknownShareView.open}
              imageBase64={unknownShareView.imageBase64}
              imageUrl={unknownShareView.imageUrl}
              canMutate={unknownShareView.canMutate}
              retrying={unknownShareView.retrying}
              error={unknownShareView.error}
              onRetry={handleUnknownShareRetry}
              onEdit={handleUnknownShareEdit}
              onDelete={handleUnknownShareDelete}
              onClose={() =>
                setUnknownShareView({
                  open: false,
                  captureId: null,
                  imageBase64: null,
                  imageUrl: null,
                  createdAt: null,
                  canMutate: false,
                  retrying: false,
                  error: null,
                })
              }
            />

            {/* 2026-06-09 � undo banner for unknown capture deletion (share-link viewer) */}
            {unknownShareUndo && (
              <UnknownCaptureUndoBanner
                captureId={unknownShareUndo.captureId}
                userId={unknownShareUndo.userId}
                imageBase64={unknownShareUndo.imageBase64}
                expiresAt={unknownShareUndo.expiresAt}
                onUndo={async ({ captureId, userId }) => {
                  await undoDeleteCapture({ captureId, userId });
                  setUnknownShareUndo(null);
                  showToast("Restored");
                }}
                onExpire={() => {
                  setUnknownShareUndo(null);
                }}
              />
            )}

            {/* PR-E � dedicated food search modal whose save promotes unknown ? food */}
            <SmartFoodSearchModal
              isOpen={shareEditView.open}
              onClose={() => setShareEditView({ open: false, captureId: null })}
              onSave={handleShareEditSave}
              mealType={manualMealType}
              apiBaseUrl={apiBaseUrl}
              userId={user?.id}
              timeLabel="What was in this photo?"
            />

            {/* Smart Food Search Modal (replaces ManualFoodEntryModal � shows history + global search) */}
            <SmartFoodSearchModal
              isOpen={showManualFoodModal}
              onClose={() => {
                setShowManualFoodModal(false);
                setManualMealType("");
              }}
              onSave={handleManualFoodSave}
              mealType={manualMealType}
              apiBaseUrl={apiBaseUrl}
              userId={user?.id}
              timeLabel="It's food time! Do you want to add manually?"
              altSwitchButtons={getAltSwitchButtons("food")}
            />

            {/* Manual Weight Entry Modal */}
            <ManualWeightEntryModal
              isOpen={showManualWeightModal}
              onClose={() => {
                setShowManualWeightModal(false);
                setCurrentWeightImage(null);
              }}
              onSave={handleManualWeightSave}
              imagePreview={currentWeightImage || imagePreview}
              userId={user?.id}
              lastWeight={lastWeight}
              skipTypeSelect
            />

            {/* Manual Education Entry Modal */}
            <ManualEducationEntryModal
              isOpen={showManualEducationModal}
              onClose={() => setShowManualEducationModal(false)}
              onBack={() => {
                setShowManualEducationModal(false);
                if (manualModeActive) openBestManualModal();
              }}
              altSwitchButtons={getAltSwitchButtons("education")}
              onSave={async (data) => {
                setShowManualEducationModal(false);
                setError(null);
                // Clear uploaded image ? it's unrelated to this education log
                setImagePreview(null);
                setSelectedImage(null);
                setImageType("education");
                setLoadingState("saving");
                setSaveLoading(true);
                await saveEducationLog(
                  {
                    platform: data.platform,
                    topic: data.topic,
                    confidence: 0.9,
                    participantCount: null,
                  },
                  null,
                  null,
                  null,
                );
              }}
            />

            {/* Manual Watch Entry Modal */}
            <ManualWatchEntryModal
              isOpen={showManualWatchModal}
              onClose={() => setShowManualWatchModal(false)}
              onBack={() => setShowManualWatchModal(false)}
              onSave={async (data) => {
                setShowManualWatchModal(false);
                setError(null);
                // Clear any uploaded image so the watch card doesn't show the wrong photo
                setImagePreview(null);
                setSelectedImage(null);
                let resolvedUserId = user?.id;
                if (!resolvedUserId) {
                  try {
                    resolvedUserId = await getUserId(user);
                  } catch (err) {
                    debugLog(
                      "[getUserId] failed, continuing with null userId",
                      {
                        err: err?.message,
                      },
                    );
                  }
                }
                setImageType("smartwatch");
                setWatchResult({
                  caloriesBurned: data.caloriesBurned,
                  source: data.source,
                  loggedAt: new Date().toISOString(),
                  userId: resolvedUserId,
                  isManualEntry: true,
                });
              }}
            />

            {/* Duplicate Food Modal */}
            {showDuplicateModal && duplicateInfo && (
              <DuplicateFoodModal
                foodName={
                  duplicateInfo.duplicateFoodName ||
                  duplicateInfo.originalFoodName
                }
                mealType={duplicateInfo.mealType}
                duplicateCount={duplicateInfo.duplicateCount}
                onConfirm={handleDuplicateConfirm}
                onCancel={handleDuplicateCancel}
              />
            )}

            {/* Duplicate Weight Modal */}
            {showDuplicateWeightModal && duplicateWeightInfo && (
              <DuplicateFoodModal
                isWeight={true}
                weightValue={duplicateWeightInfo.existingWeight}
                unit={duplicateWeightInfo.unit}
                timeDifference={duplicateWeightInfo.timeDifference}
                existingTime={duplicateWeightInfo.existingTime}
                onConfirm={handleDuplicateWeightConfirm}
                onCancel={handleDuplicateWeightCancel}
              />
            )}

            {/* Club Selection Modal */}
            <ClubSelectionModal
              isOpen={showClubSelectionModal}
              onClose={() => {
                setShowClubSelectionModal(false);
                setPendingEducationData(null);
                setPendingWeightData(null);
                setPendingFoodData(null);
                setSaveLoading(false);
                setLoadingState("idle");
              }}
              nearbyCenters={nearbyCenters}
              onSelectClub={handleClubSelection}
            />

            {/* Custom Alert Modal (for image validation and other critical messages) */}
            <CustomAlertModal
              isOpen={alertModal.isOpen}
              onClose={() => {
                setAlertModal({ ...alertModal, isOpen: false });
                // Clear all weight images when closing validation error modal
                setImagePreview(null);
                setCurrentWeightImage(null);
                setPendingWeightImage(null);
                // Clear error state to prevent error box from showing
                setError(null);
              }}
              title={alertModal.title}
              message={alertModal.message}
              type={alertModal.type}
              confirmText={alertModal.confirmText}
              cancelText={alertModal.cancelText}
              onConfirm={alertModal.onConfirm}
            />

            {/* Email Gate removed — name on Welcome; email + Community ID on Profile KYC */}

            {showPhysicalActivitySetup &&
              user &&
              !showCompleteProfile &&
              !showOnboardingTransformationPhotos &&
              !transformationPhotosGateRef.current &&
              !showOnboardingIdentity &&
              !showSetupWizard &&
              !showValidateOTP && (
                <PhysicalActivitySetup
                  user={user}
                  onComplete={async () => {
                    const email =
                      user?.email ||
                      user?.Email ||
                      Session.getUserEmail() ||
                      "";
                    physicalActivityConfirmedRef.current = true;
                    setShowPhysicalActivitySetup(false);
                    setPhysicalActivityResolved(true);
                    setBmrUpdateKey((prev) => prev + 1);
                    void email;
                  }}
                />
              )}

            {/* Weight Progress Tips Modal (shows when weight moves opposite to goal) */}
            <WeightProgressTipsModal
              isOpen={showWeightProgressModal}
              onClose={() => {
                setShowWeightProgressModal(false);
                weightProgressCheck.reset();
              }}
              onOpenGallery={() => {
                fileInputRef.current?.openGallery?.();
              }}
              comparison={weightProgressCheck.comparison}
              goalMode={weightProgressCheck.goalMode}
              userName={savedUserName}
            />

            <UserProfileModal
              isOpen={showNewUserProfileModal}
              onClose={() => setShowNewUserProfileModal(false)}
              user={user}
              onProfileUpdate={() => {
                debugLog("? [NewUserProfile] Profile updated successfully");
                setBodyParamsRefreshKey((k) => k + 1);
                triggerNutritionRefresh({
                  immediate: true,
                  source: "new-user-profile",
                });
              }}
            />

            {/* -- Identity gate (name only) then sponsor → OTP → remaining profile ----- */}
            {showOnboardingIdentity && !profileChecking && user && (
              <OnboardingIdentityPage
                user={user}
                onComplete={async (savedData) => {
                  // Lock name gate before setUser / coach resolve — stale profile
                  // fetches must not reopen Welcome mid-handoff.
                  identityConfirmedRef.current = true;
                  identityFetchGenRef.current += 1;

                  const savedEmail =
                    savedData?.email ||
                    user?.email ||
                    user?.Email ||
                    Session.getUserEmail() ||
                    "";
                  const adoptedUserId =
                    savedData?.adopted && savedData?.userId
                      ? savedData.userId
                      : null;
                  const uid =
                    adoptedUserId ||
                    user?.id ||
                    user?.UserId ||
                    user?.userId ||
                    Session.getDbUserId();
                  if (adoptedUserId) {
                    Session.setDbUserId(adoptedUserId);
                  }
                  if (savedEmail) {
                    Session.setUserEmail(savedEmail);
                    const cachedRaw = Session.getOtpUserRaw();
                    if (cachedRaw) {
                      try {
                        const cached = JSON.parse(cachedRaw);
                        Session.setOtpUser({
                          ...cached,
                          email: savedEmail,
                          ...(adoptedUserId
                            ? { id: adoptedUserId, UserId: adoptedUserId }
                            : {}),
                          ...(savedData?.phone
                            ? {
                                phone: savedData.phone,
                                phoneNumber: savedData.phone,
                              }
                            : {}),
                          ...(savedData?.userName
                            ? {
                                username: savedData.userName,
                                userName: savedData.userName,
                              }
                            : {}),
                        });
                      } catch {
                        /* non-fatal */
                      }
                    }
                  } else if (savedData?.userName) {
                    const cachedRaw = Session.getOtpUserRaw();
                    if (cachedRaw) {
                      try {
                        const cached = JSON.parse(cachedRaw);
                        Session.setOtpUser({
                          ...cached,
                          username: savedData.userName,
                          userName: savedData.userName,
                        });
                      } catch {
                        /* non-fatal */
                      }
                    }
                  }
                  setUser((prevUser) => {
                    if (!prevUser) return prevUser;
                    return {
                      ...prevUser,
                      email: savedEmail || prevUser.email,
                      username: savedData?.userName || prevUser.username,
                      userName: savedData?.userName || prevUser.userName,
                      ...(adoptedUserId
                        ? {
                            id: adoptedUserId,
                            UserId: adoptedUserId,
                            userId: adoptedUserId,
                            phone: savedData.phone || prevUser.phone,
                            phoneNumber:
                              savedData.phone || prevUser.phoneNumber,
                          }
                        : {}),
                    };
                  });
                  if (savedData?.userName) {
                    setSavedUserName(savedData.userName);
                    if (savedEmail)
                      cacheProfileUserName(savedEmail, savedData.userName);
                  }

                  // Keep Name visible until sponsor/OTP/remaining gate is set — avoids Home flash.
                  setIdentityResolved(true);
                  setCoachSetupResolved(false);
                  await resolveCoachSetupStatus(savedEmail, {
                    openRemainingProfile: false,
                    userId: uid,
                  });
                  setShowOnboardingIdentity(false);
                  setCoachSetupResolved(true);
                }}
              />
            )}

            {isFlagEnabled("ff.field-collection") &&
              fieldCollectionLive &&
              sponsorReady &&
              user &&
              isOtpVerified &&
              !showOnboardingIdentity &&
              !showSetupWizard &&
              !showValidateOTP && (
                <FieldCollectionHost
                  user={user}
                  apiBaseUrl={apiBaseUrl}
                  nonce={fieldCollectionNonce}
                  onBlockingChange={setFieldCollectionBlocking}
                  onInactive={() => {
                    fieldCollectionLiveRef.current = false;
                    setFieldCollectionLive(false);
                  }}
                />
              )}

            {/* -- Remaining profile fields (after sponsor OTP) ---------------------
           Gender, height, diet, metrics — then mandatory transformation photos.
      ------------------------------------------------------------------- */}
            {showCompleteProfile &&
              !profileChecking &&
              !showOnboardingIdentity &&
              !showOnboardingTransformationPhotos &&
              user && (
                <CompleteProfilePage
                  user={user}
                  apiBaseUrl={apiBaseUrl}
                  showPictureSection={false}
                  identityLocked
                  snoozeData={profilePicSnoozeData}
                  userId={user.id || user.UserId || Session.getDbUserId()}
                  onComplete={async (savedData) => {
                    const savedEmail =
                      savedData?.email ||
                      user?.email ||
                      user?.Email ||
                      Session.getUserEmail() ||
                      "";
                    const reviewedUserId =
                      user?.id ||
                      user?.UserId ||
                      user?.userId ||
                      Session.getDbUserId() ||
                      null;
                    if (reviewedUserId) {
                      Session.markBcmProfileReviewed(reviewedUserId);
                    }
                    if (savedEmail) {
                      Session.setUserEmail(savedEmail);
                      Session.markProfileComplete(savedEmail);
                      const cachedRaw = Session.getOtpUserRaw();
                      if (cachedRaw) {
                        try {
                          const cached = JSON.parse(cachedRaw);
                          Session.setOtpUser({
                            ...cached,
                            email: savedEmail,
                            ...(savedData?.userName
                              ? {
                                  username: savedData.userName,
                                  userName: savedData.userName,
                                }
                              : {}),
                          });
                        } catch {
                          /* non-fatal */
                        }
                      }
                    }
                    profileCompletedRef.current = true;
                    // Set gate BEFORE setUser — email change re-runs checkProfileCompletion
                    // and must not clear the Transformation Photos step.
                    transformationPhotosGateRef.current = true;
                    setShowCompleteProfile(false);
                    setShowOnboardingTransformationPhotos(true);
                    setProfileChecking(false);

                    setUser((prevUser) => {
                      if (!prevUser) return prevUser;
                      return {
                        ...prevUser,
                        email: savedEmail || prevUser.email,
                        username: savedData?.userName || prevUser.username,
                        userName: savedData?.userName || prevUser.userName,
                        ...(savedData?.profileImage
                          ? {
                              profileImage: savedData.profileImage,
                              ProfileImage: savedData.profileImage,
                              photoURL: savedData.profileImage,
                            }
                          : {}),
                      };
                    });
                    if (savedData?.userName) {
                      setSavedUserName(savedData.userName);
                      if (savedEmail)
                        cacheProfileUserName(savedEmail, savedData.userName);
                    }
                  }}
                />
              )}

            {/* -- Transformation photos (mandatory Left/Centre/Right) after Complete Profile */}
            {showOnboardingTransformationPhotos &&
              !showOnboardingIdentity &&
              !showCompleteProfile &&
              user && (
                <OnboardingTransformationPhotosPage
                  user={user}
                  onComplete={async (savedData) => {
                    transformationPhotosGateRef.current = false;
                    transformationPhotosConfirmedRef.current = true;
                    setShowOnboardingTransformationPhotos(false);
                    if (savedData?.profileImage) {
                      setSavedProfileImage(savedData.profileImage);
                      setUser((prevUser) => {
                        if (!prevUser) return prevUser;
                        return {
                          ...prevUser,
                          profileImage: savedData.profileImage,
                          ProfileImage: savedData.profileImage,
                          photoURL: savedData.profileImage,
                        };
                      });
                    }
                    setHeaderProfileKey((k) => k + 1);
                    // Navigate immediately — resolve activity in background (avoid ~1s GET block).
                    setShowPhysicalActivitySetup(true);
                    setPhysicalActivityResolved(true);
                    const savedEmail =
                      user?.email ||
                      user?.Email ||
                      Session.getUserEmail() ||
                      "";
                    const uid =
                      user?.id ||
                      user?.UserId ||
                      user?.userId ||
                      Session.getDbUserId() ||
                      null;
                    if (!savedEmail && !uid) return;
                    fetchProfile(
                      savedEmail ? { email: savedEmail } : { userId: uid },
                    )
                      .then(({ data }) => {
                        if (data && data.physicalActivityLevel) {
                          physicalActivityConfirmedRef.current = true;
                          setShowPhysicalActivitySetup(false);
                        }
                      })
                      .catch(() => {});
                  }}
                />
              )}

            {/* -- Mandatory Profile Picture Upload Gate ? DISABLED -------------
      {showMandatoryProfilePictureModal && !showCompleteProfile && user && (
        <MandatoryProfilePictureModal
          user={user}
          apiBaseUrl={apiBaseUrl}
          snoozeData={profilePicSnoozeData}
          onRemindLater={async () => {
            const userId = user.id || user.UserId || Session.getDbUserId();
            if (userId) {
              try {
                const res = await fetch(`${apiBaseUrl}/api/user/snooze-pic`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ userId }),
                });
                const data = await res.json();
                if (data.success) {
                  setProfilePicSnoozeData(data.snooze);
                  debugLog("? [Profile Picture] Snooze saved to DB:", data.snooze);
                }
              } catch (err) {
                console.error("? [Profile Picture] Failed to save snooze to DB:", err);
              }
            }
            setShowMandatoryProfilePictureModal(false);
          }}
          onComplete={async (uploadedImage) => {
            debugLog("? [Profile Picture] Profile picture uploaded successfully");
            const userEmail = user.email || user.Email;
            if (userEmail) {
              Session.markProfilePictureUploaded(userEmail);
            }
            
            // Immediately update user state with the uploaded image for instant UI update
            if (uploadedImage) {
              setUser((prevUser) => ({
                ...prevUser,
                profileImage: uploadedImage,
                ProfileImage: uploadedImage, // Some components use ProfileImage
                photoURL: uploadedImage, // Some components use photoURL
              }));
              debugLog("? [Profile Picture] User state updated immediately with new profile picture");
            }
            
            // Also fetch updated user profile in background to ensure consistency
            try {
              debugLog("?? [Profile Picture] Refreshing user profile data in background...");
              const data = await getProfile(userEmail, { cacheBust: true });
              if (data.success && data.data && data.data.profileImage) {
                setUser((prevUser) => ({
                  ...prevUser,
                  profileImage: data.data.profileImage,
                  ProfileImage: data.data.profileImage,
                  photoURL: data.data.profileImage,
                }));
                debugLog("? [Profile Picture] User state synced with server data");
              }
            } catch (err) {
              console.error("? [Profile Picture] Failed to refresh user profile:", err);
              // Don't block user - they already have the image from immediate update
            }
            
            setShowMandatoryProfilePictureModal(false);
          }}
        />
      )}
      ------------------------------------------------------------------- */}

            {/* Register Nutrition Center (main app � when not on Physical Club full page) */}
            {showRegisterCenter && (
              <Suspense fallback={null}>
                <NutritionCenterRegistration
                  user={user}
                  initialCenter={editCenterData}
                  onSaved={returnToMyClubs}
                  onBack={() => {
                    setShowRegisterCenter(false);
                    setEditCenterData(null);
                    setShowNutritionCentersMap(true);
                    setActiveOverlayPage("physical-club");
                  }}
                />
              </Suspense>
            )}

            {/* Setup Wizard - Sponsor selection (after name+email, before remaining profile) */}
            {showSetupWizard &&
              !showCompleteProfile &&
              !showOnboardingTransformationPhotos &&
              !showOnboardingIdentity &&
              !showPhysicalActivitySetup && (
                <Suspense fallback={null}>
                  <SetupWizard
                    userEmail={
                      user?.email || user?.Email || Session.getUserEmail()
                    }
                    userId={
                      user?.id ||
                      user?.UserId ||
                      user?.userId ||
                      Session.getDbUserId()
                    }
                    onClose={() => setShowSetupWizard(false)}
                    onNavigateToOTP={() => {
                      setShowSetupWizard(false);
                      setShowValidateOTP(true);
                    }}
                    onLogout={handleSignOut}
                  />
                </Suspense>
              )}

            {/* OTP Validation Page */}
            {showValidateOTP && (
              <Suspense fallback={null}>
                <ValidateOTP
                  key={isInactiveReactivationFlow ? "reactivation" : "setup"}
                  isReactivationFlow={isInactiveReactivationFlow}
                  userEmail={
                    user?.email || user?.Email || Session.getUserEmail()
                  }
                  userId={
                    user?.id ||
                    user?.UserId ||
                    user?.userId ||
                    Session.getDbUserId()
                  }
                  coachName={
                    isInactiveReactivationFlow
                      ? inactiveCoachName || undefined
                      : undefined
                  }
                  onClose={() => {
                    console.log("?? [ValidateOTP onClose] User closed modal", {
                      isInactiveReactivationFlow,
                    });
                    setShowValidateOTP(false);
                    if (isInactiveReactivationFlow) {
                      isInactiveReactivationFlowRef.current = false;
                      setIsInactiveReactivationFlow(false);
                      handleSignOut();
                    } else {
                      // Regular login flow - go back to setup wizard only if not inactive
                      if (isUserActive) {
                        setShowSetupWizard(true);
                      } else {
                        console.log(
                          "?? [ValidateOTP onClose] User is inactive, not showing setup wizard",
                        );
                      }
                    }
                  }}
                  onSuccess={async () => {
                    if (isInactiveReactivationFlow) {
                      handleInactiveReactivationSuccess();
                      return;
                    }
                    setShowValidateOTP(false);
                    Session.markCoachOtpVerified();
                    markSponsorReady(true);
                    const email =
                      user?.email ||
                      user?.Email ||
                      Session.getUserEmail() ||
                      "";
                    // Bust profile cache after sponsor OTP so needsName cannot
                    // reopen Welcome when name was already saved this session.
                    await checkProfileCompletion(email || null, user, {
                      silent: true,
                      allowRemainingProfile: true,
                      afterSave: true,
                    });
                  }}
                  onLogout={handleSignOut}
                />
              </Suspense>
            )}

            {/* ?? Floating Bug Button - Show Correction Logs (Web & Android) */}
            {/* {user && (
        <button
          onClick={() => setShowCorrectionModal(true)}
          disabled={correctionLogs.length === 0}
          className={`fixed bottom-24 right-4 xs:right-6 md:bottom-8 md:right-8 z-50 text-white p-4 rounded-full shadow-lg transition-all duration-200 ${
            correctionLogs.length > 0 
              ? 'bg-orange-500 hover:bg-orange-600 hover:shadow-xl active:scale-95 hover:scale-110 cursor-pointer' 
              : 'bg-gray-400 cursor-not-allowed opacity-50'
          }`}
          title={correctionLogs.length > 0 ? "View food correction logs" : "No correction logs yet"}
          aria-label="View food correction logs"
        >
          <Bug className="w-6 h-6" />
          {correctionLogs.length > 0 && (
            <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs font-bold rounded-full w-6 h-6 flex items-center justify-center animate-pulse">
              {correctionLogs.length}
            </span>
          )}
        </button>
      )} */}

            {/* Fixed buttons removed - now using sticky footer layout inside scrollable content */}

            {/* ?? Correction Logs Modal (Web & Android Optimized) */}
            {showCorrectionModal && (
              <div
                className="fixed inset-0 bg-black bg-opacity-50 z-[9999] flex items-center justify-center p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget)
                    setShowCorrectionModal(false);
                }}
              >
                <div className="bg-white rounded-2xl shadow-2xl max-w-6xl w-full max-h-[90vh] overflow-hidden flex flex-col">
                  {/* Header */}

                  <div className="bg-gradient-to-r from-blue-700 to-sky-500 text-white p-4 md:p-6 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <Bug className="w-6 h-6 md:w-8 md:h-8" />
                      <div>
                        <h2 className="text-xl md:text-2xl font-bold">
                          Food Correction Logs
                        </h2>
                        <p className="text-orange-100 text-xs md:text-sm">
                          AI Detection vs User Corrections (
                          {correctionLogs.length} entries)
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setShowCorrectionModal(false)}
                      className="text-white hover:bg-white hover:bg-opacity-20 rounded-full p-2 transition-colors"
                      aria-label="Close modal"
                    >
                      <svg
                        className="w-5 h-5 md:w-6 md:h-6"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                    </button>
                  </div>

                  {/* Content */}
                  <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 bg-gray-900">
                    {correctionLogs.length === 0 ? (
                      <div className="text-center py-12 text-gray-400">
                        <Bug className="w-16 h-16 mx-auto mb-4 opacity-20" />
                        <p className="text-lg font-semibold">
                          No correction logs yet
                        </p>
                        <p className="text-sm">
                          Upload food images to see correction logs
                        </p>
                      </div>
                    ) : (
                      correctionLogs.map((log, index) => (
                        <div
                          key={index}
                          className="bg-gray-950 rounded-lg p-4 md:p-5 border border-gray-700 font-mono text-xs md:text-sm"
                        >
                          {/* Timestamp Header */}
                          <div className="text-gray-400 mb-3 pb-2 border-b border-gray-700">
                            <span className="text-blue-400">
                              ?? {new Date(log.timestamp).toLocaleString()}
                            </span>
                            {log.wasAutoCorrected && (
                              <span className="ml-3 bg-green-900 text-green-300 px-2 py-1 rounded text-xs">
                                ? AUTO-CORRECTED
                              </span>
                            )}
                          </div>

                          {/* Main Correction Flow Box */}
                          <div className="bg-gray-800 rounded p-4 mb-3 border border-gray-600">
                            <div className="text-blue-400 font-bold mb-2">
                              +----------------------------------------------------------------
                            </div>
                            <div className="text-blue-400 font-bold mb-1">
                              ? ?? FOOD CORRECTION FLOW
                            </div>
                            <div className="text-blue-400 font-bold mb-2">
                              �----------------------------------------------------------------
                            </div>

                            <div className="text-white mb-1">
                              <span className="text-gray-400">?</span> ??{" "}
                              <span className="text-cyan-400">
                                AI Detected Name:
                              </span>
                              <span className="ml-4 text-yellow-300">
                                "{log.aiDetected}"
                              </span>
                            </div>

                            {log.aiDetected.trim().toLowerCase() ===
                            log.userCorrected.trim().toLowerCase() ? (
                              <div className="text-white mb-2">
                                <span className="text-gray-400">?</span> ?{" "}
                                <span className="text-cyan-400">Status:</span>
                                <span className="ml-2 text-green-300">
                                  No Correction - User accepted AI suggestion
                                </span>
                              </div>
                            ) : (
                              <div className="text-white mb-2">
                                <span className="text-gray-400">?</span> ??{" "}
                                <span className="text-cyan-400">
                                  User Corrected To:
                                </span>
                                <span className="ml-2 text-green-300">
                                  "{log.userCorrected}"
                                </span>
                              </div>
                            )}

                            <div className="text-white mb-2">
                              <span className="text-gray-400">?</span> ??{" "}
                              <span className="text-cyan-400">
                                Final Display Name:
                              </span>
                              <span className="ml-2 text-green-300">
                                "{log.finalDisplay}"
                              </span>
                            </div>

                            <div className="text-blue-400 font-bold">
                              +----------------------------------------------------------------
                            </div>
                          </div>

                          {/* Individual Console Logs */}
                          <div className="space-y-1 text-gray-300">
                            <div>
                              <span className="text-blue-400">
                                ?? [AI-DETECTED]
                              </span>
                              <span className="ml-2">
                                Original:{" "}
                                <span className="text-yellow-300">
                                  {log.aiDetected}
                                </span>
                              </span>
                            </div>

                            {log.aiDetected.trim().toLowerCase() ===
                            log.userCorrected.trim().toLowerCase() ? (
                              <div>
                                <span className="text-green-400">
                                  ? [NO-CORRECTION]
                                </span>
                                <span className="ml-2">
                                  User accepted AI suggestion
                                </span>
                              </div>
                            ) : (
                              <div>
                                <span className="text-green-400">
                                  ?? [USER-CORRECTED]
                                </span>
                                <span className="ml-2">
                                  Mapped to:{" "}
                                  <span className="text-green-300">
                                    {log.userCorrected}
                                  </span>
                                </span>
                              </div>
                            )}

                            <div>
                              <span className="text-purple-400">
                                ?? [FINAL-DISPLAY]
                              </span>
                              <span className="ml-2">
                                Will show:{" "}
                                <span className="text-green-300">
                                  {log.finalDisplay}
                                </span>
                              </span>
                            </div>
                          </div>

                          {/* Structured Data Object */}
                          <div className="mt-3 pt-3 border-t border-gray-700">
                            <div className="text-gray-400">
                              [CORRECTION-DATA]
                            </div>
                            <pre className="text-xs text-gray-300 mt-1 overflow-x-auto">
                              {JSON.stringify(
                                {
                                  aiDetected: log.aiDetected,
                                  userCorrected: log.userCorrected,
                                  finalDisplay: log.finalDisplay,
                                  userCount: log.userCount,
                                  portion: log.portion,
                                  calories: log.calories,
                                  timestamp: log.timestamp,
                                },
                                null,
                                2,
                              )}
                            </pre>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Footer */}
                  <div className="bg-gray-50 p-4 flex flex-col sm:flex-row justify-between items-center gap-3 border-t">
                    <button
                      onClick={() => {
                        setCorrectionLogs([]);
                        setShowCorrectionModal(false);
                      }}
                      className="text-sm text-red-600 hover:text-red-700 font-semibold hover:underline transition-colors order-2 sm:order-1"
                    >
                      Clear All Logs
                    </button>
                    <div className="flex gap-2 order-1 sm:order-2">
                      <button
                        onClick={() => {
                          // Copy logs to clipboard for web users
                          const logText = correctionLogs
                            .map(
                              (log) =>
                                `${new Date(log.timestamp).toLocaleString()}\n` +
                                `AI: ${log.aiDetected} ? Corrected: ${log.userCorrected} ? Final: ${log.finalDisplay}\n` +
                                `Stats: Users ${log.userCount} | ${log.portion} | ${log.calories}cal\n`,
                            )
                            .join("\n");
                          navigator.clipboard
                            ?.writeText(logText)
                            .then(() => alert("Logs copied to clipboard!"))
                            .catch(() => debugLog("Copy not supported"));
                        }}
                        className="bg-gray-200 hover:bg-gray-300 text-gray-800 px-4 py-2 rounded-lg font-semibold transition-colors text-sm"
                      >
                        ?? Copy Logs
                      </button>
                      <button
                        onClick={() => setShowCorrectionModal(false)}
                        className="bg-orange-500 hover:bg-orange-600 text-white px-6 py-2 rounded-lg font-semibold transition-colors"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Waiting for coach OTP — portal so it renders above all other layers */}
            {isWaitingForCoachOTP &&
              ReactDOM.createPortal(<WaitingForCoachModal />, document.body)}
          </div>
        </LocationGuard>
      </div>
      {keepAlivePanels}
      {exclusiveOverlay}
    </>
  );
}

// Wrap app in NutritionRefreshProvider for global nutrition data refresh
const AppWithProviders = () => (
  <NutritionRefreshProvider>
    <WellnessValleyApp />
  </NutritionRefreshProvider>
);

export default AppWithProviders;
