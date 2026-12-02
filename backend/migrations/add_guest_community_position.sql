-- Add the default GUEST position for new users before Community ID verification.
-- Safe to run repeatedly.
INSERT IGNORE INTO community_positions_table
  (Code, Label, FeatureKey, UsageNote, SortOrder, IsActive)
VALUES
  ('GUEST', 'Guest', 'guest', 'Default role for new users before Community ID verification.', 5, 1);
