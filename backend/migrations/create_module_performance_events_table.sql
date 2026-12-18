-- Module Performance Monitor — client action latency events.
-- CreatedAt stored as UTC (UTC_TIMESTAMP()).
-- The repository also ensures this table on first use.
CREATE TABLE IF NOT EXISTS module_performance_events_table (
  Id              BIGINT        NOT NULL AUTO_INCREMENT,
  UserId          BIGINT        NOT NULL,
  ModuleKey       VARCHAR(64)   NOT NULL,
  ActionKey       VARCHAR(96)   NOT NULL,
  DurationMs      INT           NOT NULL,
  Status          VARCHAR(32)   NOT NULL DEFAULT 'ok',
  TriggerSource   VARCHAR(32)   NOT NULL DEFAULT 'user_tap',
  Platform        VARCHAR(16)   NULL,
  AppVersion      VARCHAR(32)   NULL,
  MetaJson        JSON          NULL,
  CreatedAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  KEY idx_mpe_user_created (UserId, CreatedAt),
  KEY idx_mpe_module_action_created (ModuleKey, ActionKey, CreatedAt),
  KEY idx_mpe_created (CreatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
