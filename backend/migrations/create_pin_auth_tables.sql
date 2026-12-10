-- 4-digit PIN authentication credentials & email-verified PIN reset tokens.
-- PINs are stored exclusively as bcrypt hashes (never plain text).
-- Reset tokens are stored exclusively as SHA-256 hashes (single-use, expiring).

CREATE TABLE IF NOT EXISTS user_pin_credentials_table (
  user_id         INT          NOT NULL,
  pin_hash        VARCHAR(255) NOT NULL,
  failed_attempts INT          NOT NULL DEFAULT 0,
  locked_until    DATETIME(3)  NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS pin_reset_tokens_table (
  id                VARCHAR(64)  NOT NULL,
  user_id           INT          NOT NULL,
  email             VARCHAR(255) NOT NULL,
  token_hash        CHAR(64)     NOT NULL,
  platform          VARCHAR(16)  NOT NULL DEFAULT 'web',
  return_url        VARCHAR(512) NULL,
  expires_at        DATETIME(3)  NOT NULL,
  email_verified_at DATETIME(3)  NULL,
  used_at           DATETIME(3)  NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pin_reset_token_hash (token_hash),
  KEY idx_pin_reset_user_used (user_id, used_at),
  KEY idx_pin_reset_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
