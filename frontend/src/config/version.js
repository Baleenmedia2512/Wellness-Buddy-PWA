/**
 * 🔢 APP VERSION CONFIGURATION
 * 
 * This is the SINGLE SOURCE OF TRUTH for app versioning.
 * Update these values when releasing a new version.
 * 
 * ⚠️ IMPORTANT: After changing version here, also update:
 * 1. frontend/android/app/build.gradle (versionCode & versionName)
 * 2. frontend/ios/App/App/Info.plist (CFBundleShortVersionString & CFBundleVersion)
 *    → Run: cd frontend/ios/App && agvtool new-marketing-version X.X && agvtool new-version -all XX
 * 3. frontend/package.json (version field)
 * 
 * 📋 VERSION NUMBERING GUIDE (Semantic Versioning):
 * 
 * Format: MAJOR.MINOR.PATCH
 * 
 * MAJOR (1.x.x):
 *   - Breaking changes
 *   - Complete redesign
 *   - Major feature overhaul
 *   Example: 1.0.0 → 2.0.0
 * 
 * MINOR (x.1.x):
 *   - New features (backwards compatible)
 *   - Significant improvements
 *   - New functionality
 *   Example: 1.0.0 → 1.1.0
 * 
 * PATCH (x.x.1):
 *   - Bug fixes
 *   - Minor improvements
 *   - Security patches
 *   Example: 1.1.0 → 1.1.1
 * 
 * 🔄 WHEN TO UPDATE WHICH NUMBER:
 * 
 * PATCH Version (x.x.X) - Increment for:
 *   ✓ Bug fixes only
 *   ✓ Security patches
 *   ✓ Performance improvements (no new features)
 *   ✓ Text/UI corrections
 *   Example: Google Sign-In bug fix
 * 
 * MINOR Version (x.X.x) - Increment for:
 *   ✓ New features added
 *   ✓ New screens/pages
 *   ✓ Enhanced functionality
 *   ✓ New integrations
 *   Example: Adding nutrition dashboard, new authentication method
 * 
 * MAJOR Version (X.x.x) - Increment for:
 *   ✓ Complete app redesign
 *   ✓ Breaking API changes
 *   ✓ Major architectural changes
 *   ✓ Removing old features
 *   Example: Complete UI overhaul, new backend system
 * 
 * 📱 VERSION CODE (Android):
 *   - Must ALWAYS INCREMENT (never decrease)
 *   - Should be sequential: 1, 2, 3, 4, 5...
 *   - Play Store uses this to identify newer versions
 *   - Rule: versionCode++ for every release
 * 
 * 📝 EXAMPLE VERSION HISTORY:
 *   v1.0.0 (code 1) - Initial Release
 *   v1.0.1 (code 2) - Bug fixes
 *   v1.1.0 (code 3) - Privacy improvements + new features
 *   v1.1.1 (code 4) - Authentication fix
 *   v1.2.0 (code 5) - New dashboard feature
 *   v2.0.0 (code 6) - Major redesign
 * 
 * 🎯 CURRENT RELEASE:
 */

export const APP_VERSION = {
  // Current version number (displayed to users)
  // App Store marketing for this iOS release is 3.6.2; X-App-Version matches.
  VERSION: '3.6.2',

  // Version code (for Android builds - must match build.gradle)
  // Also used as CFBundleVersion for iOS builds - must match Info.plist
  // NOTE: versionCode must never decrease for Play Store compatibility.
  VERSION_CODE: 94,

  // iOS build number (CFBundleVersion in Info.plist) - must match Info.plist / pbxproj
  // Must be > last App Store upload (3.6.1 build 98).
  IOS_BUILD_NUMBER: 99,

  // Release name (for Play Store / App Store)
  RELEASE_NAME: 'Version 3.6.2',

  // Build date
  BUILD_DATE: '2026-12-18',

  // Platform release notes..
  PLATFORMS: {
    ANDROID: { versionCode: 94, versionName: '3.6.1' },
    IOS: { buildNumber: 99, versionName: '3.6.2' },
  },
};

/**
 * 📋 CHANGE LOG
 *
 * Version 3.6.2 (iOS build 99) - 2026-12-18 [iOS]
 *   🔢 iOS marketing version 3.6.2 build 99 (Android stays 3.6.1 / code 94)
 *
 * Version 3.6.1 (Code 94 / iOS build 98) - 2026-12-14 [iOS]
 *   🔢 iOS build bump 97 → 98 (marketing version stays 3.6.1)
 *
 * Version 3.6.1 (Code 94 / iOS build 97) - 2026-12-14 [ANDROID + iOS]
 *   🔢 Patch version bump — Android + iOS marketing version 3.6.1
 *
 * Version 3.6.0 (iOS build 96) - 2026-12-13 [iOS]
 *   🍎 App Store marketing version 3.6.0 build 96
 *
 * Version 3.5.9 (iOS build 95) - 2026-12-07 [iOS App Store Transporter]
 *   🍎 App Store release — version 3.5.9 build 95
 *   ⚠️ 3.5.9+: first-fill profile fields also need coach OTP (ADR-0018)
 *
 * Version 3.5.8 (iOS build 94) - 2026-12-06 [iOS App Store Transporter]
 *   🍎 App Store release — version 3.5.8 build 94
 *
 * Version 3.5.7 (iOS build 93) - 2026-12-05 [iOS App Store Transporter]
 *   🍎 App Store release — version 3.5.7 build 93
 *
 * Version 3.5.8 (Code 91) - 2026-12-01 [Play Console]
 *   🤖 Android 15: do not start GalleryMonitorService from BOOT_COMPLETED (restricted FGS)
 *
 * Version 3.5.8 (Code 90) - 2026-12-01
 *   🔐 Profile gated fields: later changes need coach OTP; first fill free (ADR-0018)
 *
 * Version 3.5.6 (iOS build 90) - 2026-12-01 [iOS App Store Transporter]
 *   🍎 App Store resubmit — version 3.5.6 build 90
 *
 * Version 3.5.6 (iOS build 91) - 2026-11-25 [iOS App Store 5.1.1(iv)]
 *   🔒 Location soft like Camera — no Allow Again / Exit / GPS app block after Deny
 *
 * Version 3.5.6 (iOS build 89) - 2026-11-25 [iOS App Store 5.1.1(iv)]
 *   🔒 Camera denial respected — Settings only at Take Photo; AppSettingsPlugin for Open Settings
 *   🐛 iOS: Lucide icons (emoji showed as "?"); Open Settings works again (App.openUrl removed in Cap 8)
 *
 * Version 3.5.6 (iOS build 88) - 2026-11-24 [iOS App Store 5.1.1(iv)]
 *   🔒 Camera denial respected — no Allow Again / Exit gate; Settings only at Take Photo
 *
 * Version 3.5.7 (Code 88 / iOS build 87) - 2026-11-23 [iOS App Store resubmit]
 *   🔒 App Store 5.1.2 — Contacts asked only at BCM save; usage string says not uploaded
 *
 * Version 3.5.7 (Code 88 / iOS build 86) - 2026-11-20 [ANDROID + iOS — not yet released]
 *   ✨ Digital Portfolio — ₹399/yr per website slot (Cashfree); hub open without Premium
 *   ✨ Public coach page live-syncs profile about/title/photo + club media/location
 *
 * Version 3.5.6 (Code 87 / iOS build 85) - 2026-11-18 [ANDROID + iOS — not yet released]
 *   ✨ Task by Coach — save + score now; coach email with Reject (no OTP)
 *   ✨ Home Top 10 date filter (Today / Yesterday / Last 10 / Custom up to 30 days)
 *   ✨ Profile role badge — Customer / Sponsor / Admin / Developer
 *
 * Version 3.5.6 (Code 85 / iOS build 80) - 2026-11-12 [ANDROID + iOS — not yet released]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.5.5 (Code 84 / iOS build 84) - 2026-10-31 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.5.4 (Code 83 / iOS build 78) - 2026-10-29 [ANDROID + iOS — not yet released]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.5.3 (Code 74 / iOS build 76) - 2026-10-21 [ANDROID + iOS — not yet released]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.5.2 (Code 73 / iOS build 75) - 2026-10-04 [ANDROID + iOS — not yet released]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.5.1 (Code 72 / iOS build 74) - 2026-09-26 [ANDROID + iOS — not yet released]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.5.0 (Code 71 / iOS build 73) - 2026-09-10 [ANDROID + iOS RELEASE]
 *   🚀 Minor version bump — version sync across all platforms
 *   ✨ Community ID create / co-sponsor via 24h sponsor OTP (ADR-0013)
 *
 * Version 3.4.9 (Code 69 / iOS build 70) - 2026-09-02 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * 
 * Version 3.4.8 (Code 68 / iOS build 69) - 2026-08-26 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.4.7 (Code 67 / iOS build 68) - 2026-08-24 [ANDROID + iOS RELEASE]
 *   🐛 Patch — profile open soft-gate fix, BCM share path, wellness score display, idle-return dedupe
 *
 * Version 3.4.6 (Code 66 / iOS build 67) - 2026-08-20 [ANDROID + iOS RELEASE]
 *   🐛 Patch — BCM health issues, transformation submit/contacts, venue short contact names
 *
 * Version 3.4.5 (Code 64 / iOS build 65) - 2026-08-14 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.4.4 (Code 63 / iOS build 64) - 2026-08-13 [ANDROID + iOS RELEASE]
 *   🐛 Patch — Gemini Flash→Pro retry ownership, timeout/telemetry, credit-after-save
 *
 * Version 3.4.3 (Code 62 / iOS build 63) - 2026-08-10 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.4.2 (Code 61 / iOS build 62) - 2026-08-07 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.4.1 (Code 60 / iOS build 61) - 2026-08-06 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.4.0 (Code 59 / iOS build 60) - 2026-08-04 [ANDROID + iOS RELEASE]
 *   🚀 Minor version bump — version sync across all platforms
 *
 * Version 3.3.9 (Code 58 / iOS build 59) - 2026-08-03 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.3.8 (Code 57 / iOS build 58) - 2026-07-31 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.3.7 (Code 56 / iOS build 57) - 2026-07-30 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.3.6 (Code 55 / iOS build 56) - 2026-07-29 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.3.5 (Code 55) - 2026-07-28 [ANDROID + iOS RELEASE]
 *   🔢 iOS build bumped to 55 for App Store Connect re-upload
 *
 * Version 3.3.5 (Code 54) - 2026-07-27 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements.
 *
 * Version 3.3.4 (Code 53) - 2026-07-22 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements..
 *
 * Version 3.3.3 (Code 51) - 2026-07-15 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *
 * Version 3.3.2 (Code 50) - 2026-07-14 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *   🍎 iOS App Store — build 50 prepared for Transporter upload
 *
 * Version 3.3.1 (Code 49 / iOS build 50) - 2026-07-13 [ANDROID + iOS RELEASE]
 *   🔢 Build bump for Play Store / App Store Connect re-upload
 *
 * Version 3.3.1 (Code 48 / iOS build 49) - 2026-07-13 [ANDROID + iOS RELEASE]
 *   🐛 Patch release — bug fixes and stability improvements
 *   🔢 iOS build bumped to 49 for App Store Connect re-upload
 *
 * Version 3.3.0 (Code 47) - 2026-07-06 [ANDROID + iOS RELEASE]
 *   🚀 Minor version bump — version sync across all platforms
 *
 * Version 3.2.5 (Code 46) - 2026-07-04 [ANDROID RELEASE]
 *   🐛 Production API URL fix — OTP/auth requests no longer hit double-slash redirect
 *
 * Version 3.2.4 (Code 44) - 2026-07-03 [ANDROID + iOS RELEASE]
 *   🚀 Major change for app
 *
 * Version 3.2.3 (Code 43) - 2026-06-16 [ANDROID + iOS RELEASE]
 *   🐛 Bug Fixes & Stability - Patch release with minor fixes and improvements
 * 
 * Version 3.2.2 (Code 41) - 2026-06-15 [ANDROID + iOS RELEASE]
 *   🧠 Counselling Assessment Card (NEW) - Full wellness counselling assessment feature introduced:
 *       • AssessmentTargetCard — "Assessment For" info card showing member name, email, counsellor & date
 *       • WellnessCounsellingForm — Complete initial assessment form with health problems, eating habits,
 *         sleep quality, diet type, meal timings, water intake, medication details sections
 *       • AssessmentViewModal — Detailed read-only view of a saved assessment with all recorded data
 *       • Start Assessment button — Allows counsellor to initiate a new assessment for any team member
 *       • View Assessment Details button — Opens full assessment view from the hierarchy member card
 *       • Assessment state reflected on member cards — Green highlight when assessment is on record
 *   🚫 Counselling UI Temporarily Hidden - All counselling entry points commented out pending review:
 *       • Wellness Counselling Form modal hidden
 *       • Assessment Details view modal hidden
 *       • Start Assessment button & info tip hidden from member expanded view
 *       • View Assessment Details button hidden from member expanded view
 *   🚫 Phone Login Disabled - Login input restricted to email only; phone number detection and country-code picker hidden
 *   🔧 UI Cleanup - Login label and placeholder updated to reflect email-only flow
 * 
 * Version 3.1 (Code 38) - 2026-05-12 [ANDROID + iOS RELEASE]
 *   🗑️ Account Deletion - Full OTP-verified account deletion flow
 *   🔐 OTP Keypad - Inline numeric keypad for OTP input on native platforms (iOS/Android)
 *   ⚖️ Ideal Weight Display - Ideal weight from height shown in profile, share card & team member profile
 *   📈 BMI-based Ideal Weight - Ideal weight calculation updated to reflect BMI healthy range
 *   🖼️ Weight Image Lazy Load - Weight history images fetched separately for improved performance
 *   📚 Education Logs Lazy Load - Pagination and lazy loading added for education logs
 *   👤 Team Member Profile Modal - TeamMemberProfileModal added across Dashboard and TeamMemberSearch
 *   📋 Attendance Fix - Corrected user ID variable in attendance tracking logic
 *   📖 Education Log Fix - Fixed query syntax and deferred fetch until user is fully loaded
 *   🏋️ Profile Completion - Enhanced profile completion checks with improved loading indicators
 *   🔧 Discipline Report - All dates included to evaluate days with no food logged
 *   🍎 iOS Emoji Fix - Replaced broken emoji icons with Lucide SVGs for iOS compatibility
 *   🔍 Food Correction - Enhanced liquid identification and improved fuzzy matching logic
 *   🏢 Club Attendance - Refactored hierarchical club attendance API to use shared team hierarchy builder
 * 
 * Version 3.0 (Code 37) - 2026-05-06 [ANDROID + iOS RELEASE]
 *   🚀 Major Release - Version 3.0 milestone release
 *   🏷️ WhatsApp Share Fix - Version number now dynamically read from version config (no more hardcoded v2.8)
 *   📲 Share Cards - Weight, Food, and Education share cards all show correct version (v3.0)
 *   🔧 Version Centralization - All version strings unified through version.js single source of truth
 * 
 * Version 2.9 (Code 35) - 2026-05-05 [ANDROID + iOS RELEASE]
 *   🎓 Wellness University - Per-program enrollment date/time stored and displayed in IST
 *   🗺️ Enrollment Map Format - EnrolledPrograms now stored as { programName: isoDate } map for individual timestamps
 *   🔒 Date Preservation - Re-saving enrollments preserves original enrollment dates per program
 *   🔧 JSONB Fix - Fixed MySQL JSONB auto-parse causing enrollment dates to reset on update
 *   🚫 AI Unavailable Modal - Removed "LOG SOMETHING ELSE" alt buttons (Food/Education) from all modals
 *   🚫 Manual Weight Modal - Disabled ManualWeightEntryModal to prevent unwanted popups
 *   🧹 Code Cleanup - Removed unused altButtons logic from AI Unavailable handler
 *   🐛 Bug Fixes - Fixed enrolledPrograms.map error when EnrolledPrograms returned as object
 * 
 * Version 2.8 (Code 34) - 2026-04-30 [ANDROID + iOS RELEASE]
 *   🔒 Play Store Policy Fix - Removed USE_EXACT_ALARM and SCHEDULE_EXACT_ALARM permissions
 *   ⏰ Alarm System - Replaced setExactAndAllowWhileIdle with setAndAllowWhileIdle (inexact alarms)
 *   🍎 iOS App Store - New IPA build (v2.8 build 32) submitted to App Store Connect
 *   📱 App Store Listing - Screenshots, description, privacy policy and metadata completed
 *   🔧 ReminderPlugin - openExactAlarmSettings() neutered for policy compliance
 *   🐛 Bug Fixes - General stability improvements
 * 
 * Version 2.6 (Code 30) - 2026-04-28 [iOS RELEASE]
 *   🍎 iOS App Store - First iOS build prepared and exported for App Store Connect
 *   📦 ExportOptions-AppStore.plist - Added App Store export configuration for iOS
 *   🔢 iOS Version Sync - iOS version aligned with Android (2.6 / build 30)
 *   🔐 iOS Signing - Automatic signing with Team ID VXAC9D3CKR
 *   🚫 Login UI - Removed "← Back to other options" button from OTP login screen
 *   🗂️ .gitignore - xcarchive and IPA build artifacts excluded from git
 * 
 * Version 2.6 (Code 30) - 2026-04-21
 *   🔥 Firebase Update - Updated Firebase configuration and client IDs for Wellness Valley project
 *   🔐 Auth Improvement - Refreshed Google Sign-In client IDs for improved authentication reliability
 *   📱 Capacitor Config - Updated capacitor configuration to align with new Firebase setup
 *   🔧 Code Quality - Minor code readability improvements across backend API utilities
 *   🐛 Bug Fixes - General stability improvements and minor fixes
 * 
 * Version 2.5 (Code 27) - 2026-04-15
 *   👣 Step Counter - Real-time step tracking with daily goals and progress display
 *   ⏱️ Screen Timer - Monitor and manage daily screen usage time
 *   🔔 Reminder System - Smart reminders for meals, workouts, hydration and wellness activities
 *   📊 Activity Report - Comprehensive activity analytics with trends and insights
 *   🎓 Wellness Valley University - In-app learning hub with wellness courses and educational content
 *   ⌚ Smart Watch Option - Smartwatch integration support for health data sync
 *   📈 Food Graph - Visual charts for food intake tracking over time
 *   ⚖️ Weight Graph - Weight progress graphs with trend analysis
 *   📚 Education Graph - Visual progress tracking for education and learning activities
 *   🔥 Calorie Reduction - Smart calorie reduction suggestions and tracking
 *   ✏️ Edit Option (All) - Full edit capability across all data entries and records
 *   🔍 Missing Item Food Detection - AI-powered detection of missing or incomplete food entries
 *   📋 Attendance Report - Detailed attendance tracking and reporting for teams
 *   🧠 Counselling - In-app wellness counselling and mental health support features
 *   🏥 Medical & Health - Enhanced medical and health tracking features
 *   ➕ Expand & Collapse Option - Collapsible sections across the app for better navigation
 *   🐛 Bug Fixes - Resolved multiple reported bugs across all modules for smoother experience
 *   📱 Responsive Design - Improved responsive layouts across all screens for mobile, tablet and web
 *   🖼️ Logo for All Profiles - Added logo/avatar display across all user, team and club profile sections
 *   🎨 UI Enhancements - Polished UI across all screens with improved visuals, spacing and consistency
 * 
 * Version 2.4 (Code 26) - 2026-03-10
 *   🐛 Fixed timezone issue causing incorrect date calculations
 *   📊 Enhanced Team Dashboard with improved member search functionality
 *   🔍 Added advanced team member filtering and search capabilities
 *   ✨ Improved overall team management experience
 *   🔧 General stability improvements and bug fixes
 * 
 * Version 2.3 (Code 25) - 2026-03-03
 *   🔧 Fixed coach heading - now hidden completely when no coach is assigned
 *   📤 Fixed WhatsApp share functionality in Android app
 *   📄 Enhanced share quality - images now shared as documents to prevent WhatsApp compression
 *   🏆 Fixed Weight Loss Leaderboard alignment issues
 *   ✨ Enhanced overall stability and user experience
 * 
 * Version 2.2 (Code 24) - 2026-02-27
 *   🏆 Weight loss leaderboard strip with real-time tracking
 *   📤 Enhanced WhatsApp share with clear screenshots (no quiz pop-ups)
 *   💾 Updated cache management for improved performance and data freshness
 *   ✨ Enhanced overall stability and user experience
 * 
 * Version 2.1 (Code 23) - 2026-02-26
 *   🍽️ Fixed food editor save functionality
 *   ✨ Users can now update food name without modifying gram values
 *   🔧 Previously, editing a food item required changing the gram value to save
 *   📝 Now any field can be edited independently and saved successfully
 *   ✅ Enhanced user experience for food item management
 * 
 * Version 2.0 (Code 22) - 2026-02-26
 *   🎉 Major version release
 *   📦 Version synchronization across all build files
 *   ✨ Enhanced stability and performance improvements
 * 
 * Version 1.9 (Code 21) - 2026-02-24
 *   📱 WhatsApp share feature implemented for easy content sharing
 *   💾 Enhanced cache management for better performance and data freshness
 *   🎨 UI enhancements across multiple screens for improved user experience
 *   ✏️ Fixed nutrition value editing - protein values now properly update in database
 *   🧹 Removed camera instruction text from main page for cleaner UI
 *   🔧 General stability improvements and bug fixes
 * 
 * Version 1.8 (Code 20) - 2026-02-18
 *   � Made team selection optional for better user flexibility
 *   📤 Added uploading page with help and guidance features
 *   �🔄 Version update and build improvements
 *   📦 Synchronized versions across all package files
 *   ✅ Updated build configurations for new release
 *   🎯 General maintenance and stability improvements
 * 
 * Version 1.7 (Code 19) - 2026-02-13
 *   🍽️ Enhanced food correction system with improved accuracy
 *   🔧 Improved error handling and user feedback mechanisms
 *   🎨 UI/UX refinements for better user experience
 *   ✨ General stability improvements and bug fixes
 * 
 * Version 1.6.5 (Code 18) - 2026-02-04
 *   ✨ Discipline Report UI/UX Improvements
 *   🎨 Redesigned both "All My Team" and "My Direct Team" tabs with flat list view
 *   📊 Fixed member counting to show actual team members (not entire organization)
 *   🔄 Implemented proper sorting by discipline score (highest first)
 *   🔍 Enhanced filtering system working correctly on both tabs
 *   📈 Updated summary statistics (AVG, TOP STAR, AT RISK) to calculate from current view
 *   ✅ Removed hierarchical tree structure for better user experience
 *   🎯 Both tabs now display consistent flat member lists with scores
 * 
 * Version 1.6.4 (Code 17) - 2026-02-04
 *   🔧 Maintenance release with stability improvements
 *   📦 Version synchronization across all build files
 *   ✅ Updated package.json, package-lock.json, and build.gradle
 * 
 * Version 1.6.3 (Code 16) - 2026-02-03
 *   ✨ Android In-App Updates feature
 *   🔄 Enhanced update mechanism for seamless app updates
 *   📱 Improved user experience with automatic update notifications
 * 
 * Version 1.6.2 (Code 15) - 2026-02-03
 *   ✨ New features and improvements
 *   🔧 Minor enhancements
 * 
 * Version 1.6.1 (Code 14) - 2026-02-02
 *   🔧 Minor bug fixes and improvements
 *   📱 Version bump for maintenance release
 * 
 * Version 1.6.0 (Code 13) - 2026-01-19
 *   💰 Enhanced Token Pricing Configuration with per-million token pricing model
 *   💱 Live USD to INR exchange rate integration with auto-refresh capability
 *   📊 Improved Admin Dashboard with detailed cost breakdown and usage analytics
 *   🔄 Real-time token usage summary with automatic cost calculations
 *   ✨ Better UI for pricing configuration with visual hierarchy
 *   🔧 Added reset to defaults functionality for pricing configuration
 *   📈 Enhanced exchange rate display with loading states and refresh button
 *   🎨 Implemented clear logo display and branding improvements
 * 
 * Version 1.5.0 (Code 12) - 2026-01-07
 *   🚀 Enhanced food search with smarter variation generation and faster results
 *   ⚡ Implemented connection pool across all APIs to eliminate timeout errors
 *   💾 Smart caching system for improved performance and fresh data
 *   📱 Added PWA features for offline support and faster loading
 *   🔧 Improved mobile Google sign-in experience
 *   ✅ Better food query accuracy with refined AI prompts
 *   🐛 Fixed stale data issues in user profiles
 *   🔐 Enhanced cache invalidation for dynamic data
 * 
 * Version 1.4.1 (Code 11) - 2026-01-06
 *   🐛 Fixed timezone bug causing incorrect date ranges in discipline reports
 *   🔧 Custom date ranges now query correct dates (e.g., Jan 4-5 instead of Jan 3-4)
 *   ✅ Discipline percentages calculate accurately across all date ranges
 * 
 * Version 1.4.0 (Code 10) - 2025-12-29
 *   ✨ Made Discipline Report accessible to all users (not just coaches)
 *   🗑️ Removed debug panel from production app
 *   🔧 Enhanced team hierarchy display with coach performance tracking
 *   🐛 Fixed null safety issues in activity data calculations
 *   📊 Improved discipline report with recursive team queries
 *   🎨 UI/UX improvements across dashboard components
 * 
 * Version 1.3.0 (Code 9) - 2025-11-24
 *   ✨ New features and improvements
 *   🔧 Minor enhancements
 * 
 * Version 1.2.5 (Code 8) - 2025-11-11
 *   🔒 Implemented build-time API key injection for enhanced security
 *   🛡️ Removed hardcoded Gemini API keys from source code
 *   🔧 Updated GalleryMonitorService to use BuildConfig.GEMINI_API_KEY
 *   📝 Added gradle.properties for local API key configuration
 *   🚫 Untracked sensitive files (.env.production, gradle.properties) from Git
 *   📚 Created GEMINI_API_KEY_SETUP.md security documentation
 *   ✅ Build-time injection prevents future key exposure in Git
 * 
 * Version 1.2.4 (Code 7) - 2025-11-03
 *   🔧 Fixed race condition causing "Account Not Found" modal for new Google users
 *   ✅ Set freshGoogleSignIn flag before popup opens (in Login component)
 *   🔐 Enhanced checkUserStatus to skip check during fresh sign-in
 *   🛡️ Handle duplicate username error with unique timestamp suffix
 *   📊 Added comprehensive logging for debugging sign-in flow
 *   ⚡ Graceful error handling with fail-open policy for backend issues
 *   🎯 Verified OTP login flow remains unaffected and safe
 * 
 * Version 1.2.3 (Code 6) - 2025-10-31
 *   🔐 Fixed Google Sign-In for Play Store releases (App Signing Key)
 *   ✅ Added Play Store App Signing SHA-1 to Firebase
 *   🔧 Updated google-services.json with new OAuth clients
 *   🎯 Resolved "User not authenticated" error in signed builds
 *   👤 Added user status check feature with inactive/non-existent user modals
 *   📧 Enhanced email support with pre-filled templates
 * 
 * Version 1.2.1 (Code 4) - 2025-10-29
 *   🔐 Fixed Google Sign-In for signed release builds
 *   🔧 Added SHA-256 certificate configuration
 *   ✨ Enhanced version display with clean UI
 *   🐛 Resolved OAuth authentication issues
 * 
 * Version 1.2.0 (Code 3) - 2025-10-29
 *   🔐 Fixed Google Sign-In for release builds
 *   ✨ Added version display in app menu
 *   🔧 Updated signing certificates
 *   🐛 Fixed authentication bugs
 * 
 * Version 1.1.0 (Code 2) - Previous
 *   🔒 Privacy improvements (gallery monitoring)
 *   ⚡ Performance enhancements (85% faster)
 *   ✨ UI improvements
 * 
 * Version 1.0.0 (Code 1) - Initial Release
 *   🎉 Initial app release
 *   📸 AI-powered food analysis
 *   🔐 Google Sign-In
 *   📊 Nutrition tracking
 */

/**
 * 🔄 HOW TO UPDATE VERSION FOR NEW RELEASE:
 * 
 * Step 1: Update THIS file (version.js)
 *   - Change VERSION to new version number
 *   - Increment VERSION_CODE by 1
 *   - Update RELEASE_NAME
 *   - Update BUILD_DATE
 *   - Add entry to CHANGE LOG
 * 
 * Step 2: Update build.gradle (Android)
 *   File: frontend/android/app/build.gradle
 *   Change:
 *     versionCode 3        → versionCode 4 (or next number)
 *     versionName "1.2.0"  → versionName "1.3.0" (or next version)
 * 
 * Step 3: Update iOS Info.plist
 *   Run these commands:
 *     cd frontend/ios/App
 *     agvtool new-marketing-version 1.3.0   (version name)
 *     agvtool new-version -all 4            (build number / version code)
 *   OR manually edit: frontend/ios/App/App/Info.plist
 *     CFBundleShortVersionString → new version name (e.g. 1.3.0)
 *     CFBundleVersion            → new build number (e.g. 4)
 * 
 * Step 4: Update package.json
 *   File: frontend/package.json
 *   Change:
 *     "version": "1.2.0"   → "version": "1.3.0" (or next version)
 * 
 * Step 5: Rebuild
 *   Android: ./gradlew clean bundleRelease
 *   iOS:     npm run build && npx cap copy ios
 *            then archive in Xcode or via xcodebuild
 * 
 * ✅ That's it! The version will automatically appear in the app.
 */

// Helper function to get formatted version string
export const getVersionString = () => {
  return `v ${APP_VERSION.VERSION}`;
};

/**
 * Resolve version & build number for `'android' | 'ios' | 'web'`.
 * Falls back to `APP_VERSION.VERSION` / `VERSION_CODE` when a platform entry is unset.
 *
 * @param {string|null|undefined} platform
 * @returns {{ version: string, versionCode: number }}
 */
export function getAppVersionForPlatform(platform) {
  const p = String(platform || '').trim().toLowerCase();
  if (p === 'android') {
    return {
      version: APP_VERSION.PLATFORMS?.ANDROID?.versionName || APP_VERSION.VERSION,
      versionCode: APP_VERSION.PLATFORMS?.ANDROID?.versionCode ?? APP_VERSION.VERSION_CODE,
    };
  }
  if (p === 'ios') {
    return {
      version: APP_VERSION.PLATFORMS?.IOS?.versionName || APP_VERSION.VERSION,
      versionCode:
        APP_VERSION.IOS_BUILD_NUMBER
        ?? APP_VERSION.PLATFORMS?.IOS?.buildNumber
        ?? APP_VERSION.VERSION_CODE,
    };
  }
  return {
    version: APP_VERSION.VERSION,
    versionCode: APP_VERSION.VERSION_CODE,
  };
}

// Helper function to get full version info
export const getFullVersionInfo = () => {
  return {
    version: APP_VERSION.VERSION,
    versionCode: APP_VERSION.VERSION_CODE,
    iosBuildNumber: APP_VERSION.IOS_BUILD_NUMBER,
    releaseName: APP_VERSION.RELEASE_NAME,
    buildDate: APP_VERSION.BUILD_DATE,
    displayText: getVersionString(),
    platforms: APP_VERSION.PLATFORMS,
  };
};

export default APP_VERSION;
