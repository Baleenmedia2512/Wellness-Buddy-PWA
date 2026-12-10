-- Coach-approved Initial Weight override (Profile Save OTP).
-- Nullable so existing rows keep computed join/oldest weight until a coach
-- approves an edit. Older apps that omit initialWeight are unaffected.

ALTER TABLE team_table
  ADD COLUMN InitialWeightKg DECIMAL(10, 2) NULL;
