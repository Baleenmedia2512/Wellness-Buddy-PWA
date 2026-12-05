-- Optional 30-second "selfie with coach" clip on the profile.
-- Stores the storage path only. The file lives in the testimonials bucket
-- at {userId}/coach_selfie_{sessionId}.mp4 — same place result videos are saved.
-- Nullable so existing rows and older apps stay valid.
-- Run on MySQL before the profile selfie video is saved.

ALTER TABLE team_table
  ADD COLUMN IF NOT EXISTS CoachSelfieVideoPath LONGTEXT NULL;
