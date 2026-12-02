-- Migration: sync_team_userid_counter
-- Re-syncs team_userid_counter.next_val with MAX(team_table.UserId) + 1
-- so DB-assigned UserId values never collide with idx_team_table_userid_unique.

INSERT INTO team_userid_counter (id, next_val)
SELECT 1, COALESCE(MAX(UserId), 0) + 1
FROM team_table
ON DUPLICATE KEY UPDATE
  next_val = GREATEST(next_val, VALUES(next_val));
