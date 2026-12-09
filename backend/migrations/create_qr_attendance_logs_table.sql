-- Public QR attendance check-in logs (existing app users + new walk-in visitors).
-- CreatedAt is stored in UTC (UTC_TIMESTAMP()).
-- The repository also ensures this table on first use.
CREATE TABLE IF NOT EXISTS qr_attendance_logs_table (
  Id                BIGINT       NOT NULL AUTO_INCREMENT,
  Name              VARCHAR(255) NOT NULL,
  Phone             VARCHAR(32)  NOT NULL,
  NormalizedPhone   VARCHAR(20)  NOT NULL,
  SponsorUserId     BIGINT       NOT NULL,
  MatchedUserId     BIGINT       NULL,
  ClubName          VARCHAR(255) NULL,
  City              VARCHAR(255) NULL,
  Village           VARCHAR(255) NULL,
  CreatedAt         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  KEY idx_qr_att_sponsor_created (SponsorUserId, CreatedAt),
  KEY idx_qr_att_matched_created (MatchedUserId, CreatedAt),
  KEY idx_qr_att_phone_created (NormalizedPhone, CreatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
