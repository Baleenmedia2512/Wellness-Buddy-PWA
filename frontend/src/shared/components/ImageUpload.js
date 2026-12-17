// src\components\ImageUpload.js
import React, {
  forwardRef,
  useRef,
  useState,
  useEffect,
  useImperativeHandle,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Filesystem } from "@capacitor/filesystem";
import TouchFeedbackButton from "./TouchFeedbackButton";
import CustomAlertModal from "./CustomAlertModal";
import { Camera as CameraIcon, Image as GalleryIcon } from "lucide-react";
import { debugLog } from '../utils/logger.js';
import * as PermissionManager from "../services/permissionManager.js";
import {
  validateImageFreshness,
  validateImageForEducation,
  resolveUploadCaptureTimestamp,
  parseExifDateStringToLocalIso,
} from "../utils/imageValidator";
import { isEducationCaptureTimeAllowed } from "../../features/education/domain/educationSessionWindow";

/**
 * Convert a local-time Date to an ISO-8601 string that PRESERVES the device's
 * local time by appending the actual UTC offset (e.g. "+05:30").
 * This prevents .toISOString() from silently shifting the time to UTC.
 *
 * Example on IST (UTC+5:30) device:
 *   new Date("2026-03-25 07:30").toISOString()    → "2026-03-25T02:00:00.000Z"  ❌ wrong
 *   toLocalISOString(new Date("2026-03-25 07:30")) → "2026-03-25T07:30:00+05:30" ✅ correct
 */
function toLocalISOString(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const offsetMin = -date.getTimezoneOffset(); // IST → +330 min
  const sign = offsetMin >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMin);
  const tzStr = `${sign}${pad(Math.floor(absMin / 60))}:${pad(absMin % 60)}`;
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${tzStr}`
  );
}

const ImageUpload = forwardRef(
  (
    {
      onImageSelect,
      imagePreview,
      loading = false,
      loadingState = "analyzing",
      imageType = null,
      detectedFoodNames = [],
      onHelpClick,
      // Live education window from DB passed by App.js — null until fetched
      educationWindow = null,
      halaWindow = null,
      // Fired by ImageUpload to notify the parent about native camera/gallery
      // state transitions so the parent can drive launch-overlay dismissal
      // and resume-camera suppression deterministically (no timers).
      //   onCameraStateChange('opened', { source: 'camera' | 'gallery' })
      //   onCameraStateChange('closed', { source, hadResult: boolean })
      onCameraStateChange = null,
      // App Store 5.1.1(iv): when the user taps camera/gallery and access is
      // denied, parent shows a dismissible Settings notice (never re-prompt OS).
      // kind: 'camera' | 'photos'
      onCameraPermissionNeeded = null,
    },
    ref,
  ) => {
    const cameraInputRef = useRef(null);
    const galleryInputRef = useRef(null);
    const fallbackInputRef = useRef(null);

    // Use SVG icons only on iOS (emoji renders as ? in iOS WebView)
    const isIOS = Capacitor.getPlatform() === "ios";

    // Custom alert modal state
    const [alertModal, setAlertModal] = useState({
      isOpen: false,
      title: "",
      message: "",
      type: "info",
    });

    // Image preview modal state
    const [showImageModal, setShowImageModal] = useState(false);
    // True while the native camera / gallery picker dialog is open.
    // Disables both buttons to prevent a second dialog opening mid-session.
    const [cameraActive, setCameraActive] = useState(false);
    // Ref mirror of cameraActive so the imperative handle's isCameraActive()
    // always returns the latest value (state would be stale between renders).
    const cameraActiveRef = useRef(false);
    useEffect(() => { cameraActiveRef.current = cameraActive; }, [cameraActive]);
    // Tracks when the camera/gallery dialog last closed (any outcome).
    // Read by App.js to suppress the resume-triggered auto-open if it fires
    // immediately after the user dismissed the camera (cancel loop guard).
    const lastCameraCloseRef = useRef(0);

    // Helper: Capacitor Base64 → File (sync). Avoids fetch(dataUrl) which is
    // slow on Android WebView and delayed the classify preview.
    const base64ToFile = (base64String, filename = "image.jpg") => {
      try {
        const pure = base64String.includes(",")
          ? base64String.split(",")[1]
          : base64String;
        const binary = atob(pure);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        return new File([bytes], filename, { type: "image/jpeg" });
      } catch (error) {
        console.error("Error converting base64 to file:", error);
        throw new Error("Failed to process image data");
      }
    };

    const toJpegDataUrl = (base64String) =>
      base64String.startsWith("data:")
        ? base64String
        : `data:image/jpeg;base64,${base64String}`;

    const handleFileChange = async (event) => {
      const file = event.target.files[0];
      const source =
        event.target === galleryInputRef.current ? 'gallery' : 'camera';
      if (!file) {
        try { onCameraStateChange?.('closed', { source, hadResult: false }); } catch (_) {}
        return;
      }
      if (file) {
        if (!file.type.startsWith("image/")) {
          setAlertModal({
            isOpen: true,
            title: "Invalid File",
            message: "Please select an image file",
            type: "error",
          });
          try { onCameraStateChange?.('closed', { source, hadResult: false }); } catch (_) {}
          return;
        }
        // No pick-time size cap — App.js compresses before upload.

        // 🚨 VALIDATE IMAGE FRESHNESS (Prevent proxy/old images)
        if (imageType === "education") {
          // Block upload if window hasn't loaded from DB yet
          if (!educationWindow) {
            setAlertModal({
              isOpen: true,
              title: "⏳ Loading",
              message:
                "Education schedule is still loading. Please try again in a moment.",
              type: "info",
            });
            event.target.value = "";
            try { onCameraStateChange?.('closed', { source, hadResult: false }); } catch (_) {}
            return;
          }
          // Use education time window passed from App.js (fetched live from DB)
          const validation = await validateImageForEducation(
            file,
            educationWindow,
          );

          if (!validation.isValid) {
            setAlertModal({
              isOpen: true,
              title: validation.message || "Invalid Image",
              message: "Please use a photo taken today during education hours.",
              type: "error",
            });
            // Clear the input
            event.target.value = "";
            try { onCameraStateChange?.('closed', { source, hadResult: false }); } catch (_) {}
            return;
          }

          debugLog("✅ Image validated:", validation.message);
          debugLog("📸 Image timestamp:", validation.imageTimestamp);

          // Pass both file and timestamp to parent
          // Fall back to file.lastModified if EXIF timestamp unavailable
          try { onCameraStateChange?.('closed', { source, hadResult: true }); } catch (_) {}
          onImageSelect(
            file,
            validation.imageTimestamp ||
              toLocalISOString(new Date(file.lastModified)),
          );
          return;
        }

        // Non-education: EXIF shutter time when present; otherwise upload time.
        // Do NOT use file.lastModified — it is when the file was saved, not when eaten.
        const captureTimestamp = await resolveUploadCaptureTimestamp(file);
        try { onCameraStateChange?.('closed', { source, hadResult: true }); } catch (_) {}
        onImageSelect(file, captureTimestamp);
      }
    };

    /**
     * @param {{ userInitiated?: boolean }} [opts]
     * userInitiated=true  → user tapped Take Photo; if Camera denied, notify parent
     *                       (dismissible Settings notice — App Store 5.1.1(iv)).
     * userInitiated=false → auto-open / resume; if Camera denied, stay silent
     *                       (do not nag right after an OS denial).
     */
    const triggerCamera = async ({ userInitiated = true } = {}) => {
      // Use Capacitor Camera for native platforms
      if (Capacitor.isNativePlatform()) {
        // Camera permission rules (App Store 5.1.1(iv) + launch safety):
        // - Auto-open (userInitiated=false): only open if already granted.
        //   Never call getPhoto while still "prompt"/denied — that can leave a
        //   black native camera screen on iOS before/without a real preview.
        // - User tap: if permanently denied → Settings notice. Otherwise getPhoto
        //   may show the OS prompt once (no custom "Allow Again").
        try {
          const { granted, canRequest } = await PermissionManager.checkPermission('camera');
          if (!granted) {
            if (!userInitiated) {
              try { onCameraStateChange?.('closed', { source: 'camera', hadResult: false }); } catch (_) {}
              return;
            }
            if (!canRequest) {
              try { onCameraStateChange?.('closed', { source: 'camera', hadResult: false }); } catch (_) {}
              try { onCameraPermissionNeeded?.('camera'); } catch (_) { /* ignore */ }
              return;
            }
          }
        } catch (permErr) {
          debugLog('Camera permission check failed (continuing to getPhoto):', permErr?.message);
        }

        setCameraActive(true);
        let hadResult = false;
        // Notify parent BEFORE awaiting Camera.getPhoto so the launch overlay
        // can dismiss the instant the native camera UI takes over the screen.
        try { onCameraStateChange?.('opened', { source: 'camera' }); } catch (_) {}
        try {
          const photo = await Camera.getPhoto({
            quality: 85,
            resultType: CameraResultType.Base64,
            // Open the camera directly. Gallery is accessible via the separate gallery button.
            source: CameraSource.Camera,
            allowEditing: false,
            correctOrientation: true,
            width: 1280,
            height: 1280,
          });

          if (photo.base64String) {
            const previewDataUrl = toJpegDataUrl(photo.base64String);
            const file = base64ToFile(
              photo.base64String,
              `photo-${Date.now()}.jpg`,
            );

            // ── Extract EXIF capture time from Capacitor photo ──────────────
            // photo.exif.DateTimeOriginal = actual shutter time in LOCAL time
            // We must use this instead of new Date() (which is upload time, not capture time)
            let captureTimestamp = null;
            if (photo.exif) {
              const exifDateStr =
                photo.exif.DateTimeOriginal ||
                photo.exif.dateTimeOriginal ||
                photo.exif.DateTime ||
                photo.exif.dateTime;
              if (exifDateStr) {
                // EXIF format: "YYYY:MM:DD HH:MM:SS" → parse as local time
                const match = exifDateStr.match(
                  /^(\d{4}):(\d{2}):(\d{2})\s(\d{2}):(\d{2}):(\d{2})$/,
                );
                if (match) {
                  const [, yr, mo, dy, hr, mn, sc] = match.map(Number);
                  // Build as LOCAL time (month is 0-indexed)
                  const localDate = new Date(yr, mo - 1, dy, hr, mn, sc);
                  if (!isNaN(localDate.getTime())) {
                    captureTimestamp = toLocalISOString(localDate);
                    debugLog(
                      "📸 Camera EXIF capture time:",
                      captureTimestamp,
                    );
                  }
                }
              }
            }

            // Fall back to current time ONLY if EXIF is genuinely missing
            // (on native camera the photo is just taken, so now ≈ capture time)
            if (!captureTimestamp) {
              captureTimestamp = toLocalISOString(new Date());
              debugLog(
                "📸 No EXIF from camera, using current time:",
                captureTimestamp,
              );
            }

            onImageSelect(file, captureTimestamp, { previewDataUrl });
            hadResult = true;
          }
        } catch (err) {
          // On native, any error or user cancel from Camera.getPhoto must NOT
          // fall back to the HTML file input — clicking it re-opens the system
          // camera and produces the double-open loop (Android cancel message is
          // NOT "User cancelled photos app", so the old !== check always fired).
          const msg = err?.message ?? '';
          const isCancel = /cancel|cancelled|no image|dismissed/i.test(msg);
          if (!isCancel) {
            debugLog('Camera capture error (native):', msg);
          }
          // After an OS denial on a user tap: Settings notice only (no Allow Again).
          if (userInitiated && !isCancel) {
            try {
              const { granted } = await PermissionManager.checkPermission('camera');
              if (!granted) {
                try { onCameraPermissionNeeded?.('camera'); } catch (_) { /* ignore */ }
              }
            } catch (_) { /* ignore */ }
          }
        } finally {
          lastCameraCloseRef.current = Date.now();
          setCameraActive(false);
          try { onCameraStateChange?.('closed', { source: 'camera', hadResult }); } catch (_) {}
        }
      } else {
        try { onCameraStateChange?.('opened', { source: 'camera' }); } catch (_) {}
        cameraInputRef.current?.click();
      }
    };

    const triggerGallery = async () => {
      // Use Capacitor Camera for native platforms (more reliable for gallery)
      if (Capacitor.isNativePlatform()) {
        // After Don’t Allow, iOS will NOT show the Photos prompt again.
        // Offer Settings instead of a silent failure (App Store 5.1.1(iv)).
        try {
          const { granted, canRequest } = await PermissionManager.checkPermission('photos');
          if (!granted && !canRequest) {
            try { onCameraStateChange?.('closed', { source: 'gallery', hadResult: false }); } catch (_) {}
            try { onCameraPermissionNeeded?.('photos'); } catch (_) { /* ignore */ }
            return;
          }
        } catch (permErr) {
          debugLog('Photos permission check failed (continuing to gallery):', permErr?.message);
        }

        setCameraActive(true);
        let hadResult = false;
        try { onCameraStateChange?.('opened', { source: 'gallery' }); } catch (_) {}
        try {
          const photo = await Camera.getPhoto({
            quality: 90,
            resultType: CameraResultType.Base64,
            source: CameraSource.Photos,
            allowEditing: false,
            correctOrientation: true,
            width: 1920,
            height: 1920,
          });

          if (photo.base64String) {
            const previewDataUrl = toJpegDataUrl(photo.base64String);
            const file = base64ToFile(
              photo.base64String,
              `gallery-${Date.now()}.jpg`,
            );
            const selectOpts = { previewDataUrl };

            // 🚨 Native gallery: use Capacitor's photo.exif for reliable date check
            // (base64ToFile always gives lastModified=now, so file date is useless here)
            if (imageType === "education") {
              // Block upload if window hasn't loaded from DB yet
              if (!educationWindow) {
                setAlertModal({
                  isOpen: true,
                  title: "⏳ Loading",
                  message:
                    "Education schedule is still loading. Please try again in a moment.",
                  type: "info",
                });
                return;
              }
              // Use education time window passed from App.js (fetched live from DB)

              // Capacitor exposes EXIF via photo.exif — use it if available
              let photoDate = null;
              if (photo.exif) {
                const exifDateStr =
                  photo.exif.DateTimeOriginal ||
                  photo.exif.dateTimeOriginal ||
                  photo.exif.DateTime ||
                  photo.exif.dateTime;
                if (exifDateStr) {
                  // EXIF format: "YYYY:MM:DD HH:MM:SS" → convert to ISO
                  const iso = exifDateStr.replace(
                    /^(\d{4}):(\d{2}):(\d{2})/,
                    "$1-$2-$3",
                  );
                  const parsed = new Date(iso);
                  if (!isNaN(parsed.getTime())) photoDate = parsed;
                }
              }

              if (photoDate) {
                const now = new Date();
                const isSameDay =
                  photoDate.getFullYear() === now.getFullYear() &&
                  photoDate.getMonth() === now.getMonth() &&
                  photoDate.getDate() === now.getDate();

                if (!isSameDay) {
                  setAlertModal({
                    isOpen: true,
                    title: "Photo Not From Today",
                    message: `This photo was taken on ${photoDate.toLocaleDateString()}. Please take a FRESH photo today.`,
                    type: "error",
                  });
                  return;
                }

                const imageTimeStr = photoDate.toTimeString().substring(0, 8);
                if (
                  !isEducationCaptureTimeAllowed(
                    imageTimeStr,
                    educationWindow,
                    halaWindow,
                  )
                ) {
                  setAlertModal({
                    isOpen: true,
                    title: "Outside Education Hours",
                    message: `Photo was taken outside education hours. Please take a photo during your education session.`,
                    type: "error",
                  });
                  return;
                }

                debugLog(
                  "Gallery image validated via EXIF:",
                  toLocalISOString(photoDate),
                );
                onImageSelect(file, toLocalISOString(photoDate), selectOpts);
                return;
              }

              // No EXIF from Capacitor — fall back to Filesystem.stat() for modification time
              debugLog(
                " No EXIF metadata, checking Filesystem.stat() for education image",
              );

              // Check if photo.path is available (might be missing for WhatsApp/screenshot images)
              if (!photo.path) {
                console.warn(
                  "⚠️ photo.path not available - likely WhatsApp/screenshot image",
                );
                setAlertModal({
                  isOpen: true,
                  title: "WhatsApp/Screenshot Not Allowed",
                  message: "Please use Camera to take a fresh photo.",
                  type: "error",
                });
                return;
              }

              try {
                const stat = await Filesystem.stat({ path: photo.path });
                const fileDate = new Date(stat.mtime);

                const now = new Date();
                const isSameDay =
                  fileDate.getFullYear() === now.getFullYear() &&
                  fileDate.getMonth() === now.getMonth() &&
                  fileDate.getDate() === now.getDate();

                if (!isSameDay) {
                  setAlertModal({
                    isOpen: true,
                    title: "Photo Not From Today",
                    message: `This photo was modified on ${fileDate.toLocaleDateString()}. Please take a FRESH photo today.`,
                    type: "error",
                  });
                  return;
                }

                const imageTimeStr = fileDate.toTimeString().substring(0, 8);
                if (
                  !isEducationCaptureTimeAllowed(
                    imageTimeStr,
                    educationWindow,
                    halaWindow,
                  )
                ) {
                  setAlertModal({
                    isOpen: true,
                    title: "Outside Education Hours",
                    message: `Photo was modified outside education hours. Please take a photo during your education session.`,
                    type: "error",
                  });
                  return;
                }

                debugLog(
                  "✅ Education gallery image validated via Filesystem.stat:",
                  toLocalISOString(fileDate),
                );
                onImageSelect(file, toLocalISOString(fileDate), selectOpts);
                return;
              } catch (fsError) {
                console.error("❌ Filesystem.stat failed:", fsError);
                setAlertModal({
                  isOpen: true,
                  title: "Cannot Verify Image Date",
                  message: "Please use Camera to take a fresh photo.",
                  type: "error",
                });
                return;
              }
            }

            // Non-education native gallery: extract EXIF for accurate timestamp + validate same-day
            let galleryTimestamp = null;

            // TODO: Re-enable gallery date restrictions before production release.
            // TEMPORARILY DISABLED: same-day validation is commented out to allow users
            // to select images from WhatsApp, older gallery photos, and any available folder.
            // The original restriction logic is preserved below inside the disabled block.
            const GALLERY_DATE_RESTRICTION_ENABLED = false; // eslint-disable-line no-unused-vars -- temporary flag

            // Try EXIF first
            if (photo.exif) {
              const exifDateStr =
                photo.exif.DateTimeOriginal ||
                photo.exif.dateTimeOriginal ||
                photo.exif.DateTime ||
                photo.exif.dateTime;
              if (exifDateStr) {
                galleryTimestamp = parseExifDateStringToLocalIso(exifDateStr);
                if (galleryTimestamp) {
                  /* GALLERY_DATE_RESTRICTION_ENABLED — begin disabled block
                  // Validate photo is from today
                  const now = new Date();
                  const isSameDay =
                    parsed.getFullYear() === now.getFullYear() &&
                    parsed.getMonth() === now.getMonth() &&
                    parsed.getDate() === now.getDate();

                  if (!isSameDay) {
                    setAlertModal({
                      isOpen: true,
                      title: "Photo Not From Today",
                      message: `This photo was taken on ${parsed.toLocaleDateString()}. Please use a FRESH photo taken today.`,
                      type: "error",
                    });
                    return;
                  }
                  GALLERY_DATE_RESTRICTION_ENABLED — end disabled block */

                  debugLog(
                    "✅ Non-education gallery image validated via EXIF:",
                    galleryTimestamp,
                  );
                }
              }
            }

            // Fallback to Filesystem.stat() if EXIF is missing
            if (!galleryTimestamp) {
              debugLog(
                "⚠️ No EXIF metadata, checking Filesystem.stat() for non-education image",
              );

              /* GALLERY_DATE_RESTRICTION_ENABLED — begin disabled block
              // Check if photo.path is available (might be missing for WhatsApp/screenshot images)
              if (!photo.path) {
                console.warn(
                  "⚠️ photo.path not available - likely WhatsApp/screenshot image",
                );
                setAlertModal({
                  isOpen: true,
                  title: "WhatsApp/Screenshot Not Allowed",
                  message: "Please use Camera to take a fresh photo.",
                  type: "error",
                });
                return;
              }

              try {
                const stat = await Filesystem.stat({ path: photo.path });
                const fileDate = new Date(stat.mtime);

                const now = new Date();
                const isSameDay =
                  fileDate.getFullYear() === now.getFullYear() &&
                  fileDate.getMonth() === now.getMonth() &&
                  fileDate.getDate() === now.getDate();

                if (!isSameDay) {
                  setAlertModal({
                    isOpen: true,
                    title: "Photo Not From Today",
                    message: `This photo was modified on ${fileDate.toLocaleDateString()}. Please use a FRESH photo taken today.`,
                    type: "error",
                  });
                  return;
                }

                galleryTimestamp = toLocalISOString(fileDate);
                debugLog(
                  "✅ Non-education gallery image validated via Filesystem.stat:",
                  galleryTimestamp,
                );
              } catch (fsError) {
                console.error("❌ Filesystem.stat failed:", fsError);
                setAlertModal({
                  isOpen: true,
                  title: "Cannot Verify Image Date",
                  message: "Please use Camera to take a fresh photo.",
                  type: "error",
                });
                return;
              }
              GALLERY_DATE_RESTRICTION_ENABLED — end disabled block */

              // When restrictions are disabled: fall back to current time as timestamp
              // (base64ToFile always gives lastModified=now, so file date is unreliable here)
              galleryTimestamp = toLocalISOString(new Date());
              debugLog(
                "⚠️ Gallery date restriction disabled — using current time as fallback timestamp",
              );
            }

            onImageSelect(file, galleryTimestamp, selectOpts);
            hadResult = true;
          }
        } catch (err) {
          // On native, any error or user cancel from Camera.getPhoto must NOT
          // fall back to the HTML file input — same reason as triggerCamera above.
          const msg = err?.message ?? '';
          const isCancel = /cancel|cancelled|no image|dismissed/i.test(msg);
          if (!isCancel) {
            debugLog('Gallery selection error (native):', msg);
          }
          if (!isCancel) {
            try {
              const { granted } = await PermissionManager.checkPermission('photos');
              if (!granted) {
                try { onCameraPermissionNeeded?.('photos'); } catch (_) { /* ignore */ }
              }
            } catch (_) { /* ignore */ }
          }
        } finally {
          lastCameraCloseRef.current = Date.now();
          setCameraActive(false);
          try { onCameraStateChange?.('closed', { source: 'gallery', hadResult }); } catch (_) {}
        }
      } else {
        try { onCameraStateChange?.('opened', { source: 'gallery' }); } catch (_) {}
        // Web file picker: closed fires from handleFileChange (or cancel leaves busy
        // until App clears it — cancel often has no change event).
        galleryInputRef.current?.click();
      }
    };

    // Expose reset method and openCamera to parent component
    useImperativeHandle(ref, () => ({
      resetInputs: () => {
        if (cameraInputRef.current) cameraInputRef.current.value = "";
        if (galleryInputRef.current) galleryInputRef.current.value = "";
        if (fallbackInputRef.current) fallbackInputRef.current.value = "";
      },
      // Called by App.js / Take Photo. Pass { userInitiated: false } for auto-open
      // so a prior Camera denial stays silent (App Store 5.1.1(iv)).
      openCamera: (opts) => triggerCamera(opts),
      // Called by App.js to open the gallery picker
      openGallery: () => triggerGallery(),
      // Returns the timestamp (ms) when the camera/gallery dialog last closed.
      // App.js uses this to suppress resume-triggered camera open immediately
      // after a user-cancel (prevents the camera re-open loop on Android/iOS).
      lastCameraCloseAt: () => lastCameraCloseRef.current,
      // True while the native Camera.getPhoto dialog is on screen. App.js
      // reads this from its appStateChange listener to distinguish "user
      // returning from our own camera" from "user returning from a real OS
      // background event", and skip the resume auto-open in the former case.
      isCameraActive: () => cameraActiveRef.current,
    }));

    // Taglines removed — Home only shows upload/saved states; AI runs in Diary.

    return (
      <>
        {/* Hidden file inputs - always present for programmatic access */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={fallbackInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Only show the card when there's an image to display or analyze */}
        {imagePreview && (
          <div className="bg-white rounded-xl shadow-lg border-2 border-green-200 p-4 sm:p-6 lg:p-8">
            <div className="space-y-3 sm:space-y-4">
              <div className="relative">
                {/* Image - Always Visible */}
                <img
                  src={imagePreview}
                  alt="Selected food"
                  onClick={() => setShowImageModal(true)}
                  className="w-full h-48 sm:h-56 md:h-64 lg:h-72 object-cover rounded-lg border-2 border-green-300 cursor-pointer hover:border-green-400 transition-all duration-200"
                  title="Click to view full size"
                />

                {/* Saved badge — image persisted; analysis runs in Diary only */}
                {!loading && loadingState === "saved" && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="absolute top-2 right-2 sm:top-3 sm:right-3 bg-emerald-600 text-white px-2 py-1.5 sm:px-3 sm:py-2 rounded-full text-[10px] sm:text-xs font-semibold shadow-lg flex items-center gap-1"
                  >
                    <span>✓</span>
                    <span>Photo Saved</span>
                  </motion.div>
                )}
              </div>

              {!loading && loadingState === "saved" && (
                <p className="text-center text-sm text-emerald-700 font-medium">
                  Image saved — your diary will update shortly.
                </p>
              )}

              {/* Camera access moved to floating button - no UI shown here */}
            </div>
          </div>
        )}

        {/* Custom Alert Modal */}
        <CustomAlertModal
          isOpen={alertModal.isOpen}
          onClose={() => setAlertModal({ ...alertModal, isOpen: false })}
          title={alertModal.title}
          message={alertModal.message}
          type={alertModal.type}
        />

        {/* Full Screen Image Preview Modal */}
        <AnimatePresence>
          {showImageModal && imagePreview && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowImageModal(false)}
              className="fixed inset-0 bg-black bg-opacity-90 z-[10000] flex items-center justify-center p-4"
            >
              {/* Close Button */}
              <button
                onClick={() => setShowImageModal(false)}
                className="absolute top-4 right-4 bg-red-400 hover:bg-red-500 active:bg-red-800 text-white rounded-full p-3 transition-all duration-200 z-[10001] shadow-lg"
                aria-label="Close"
              >
                <svg
                  className="w-7 h-7"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>

              {/* Full Size Image */}
              <motion.img
                initial={{ scale: 0.9 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.9 }}
                onClick={(e) => e.stopPropagation()}
                src={imagePreview}
                alt="Full size preview"
                className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
              />
            </motion.div>
          )}
        </AnimatePresence>
      </>
    );
  },
);

ImageUpload.displayName = "ImageUpload";

export default ImageUpload;
