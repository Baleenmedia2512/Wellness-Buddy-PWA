-- Gauges: per-user daily Invites / Day 1–3 attendance / Registered counts.
-- EntryDate is the IST business date. One row per user per date.
-- The repository also ensures this table on first use.
CREATE TABLE IF NOT EXISTS gauges_daily_table (
  Id          BIGINT   NOT NULL AUTO_INCREMENT,
  UserId      BIGINT   NOT NULL,
  EntryDate   DATE     NOT NULL,
  Invites     INT      NULL,
  Day1        INT      NULL,
  Day2        INT      NULL,
  Day3        INT      NULL,
  Registered  INT      NULL,
  CreatedAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UpdatedAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  UNIQUE KEY uq_gauges_user_date (UserId, EntryDate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
