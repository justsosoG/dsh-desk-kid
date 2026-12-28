CREATE TABLE IF NOT EXISTS accounts (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(32) NOT NULL,
  username_lc VARCHAR(32) NOT NULL,
  salt_auth VARBINARY(16) NOT NULL,
  salt_enc VARBINARY(16) NOT NULL,
  server_salt VARBINARY(16) NOT NULL,
  verifier CHAR(64) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY uq_username (username_lc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) PRIMARY KEY,
  account_id CHAR(36) NOT NULL,
  device_id VARCHAR(80) NOT NULL DEFAULT '',
  device_name VARCHAR(128) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  KEY idx_sessions_account (account_id),
  KEY idx_sessions_expiry (expires_at),
  CONSTRAINT fk_sessions_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS kids (
  kid_id CHAR(36) PRIMARY KEY,
  account_id CHAR(36) NOT NULL,
  home_device_id VARCHAR(80) NOT NULL DEFAULT '',
  home_device_name VARCHAR(128) NOT NULL DEFAULT '',
  home_since BIGINT NOT NULL DEFAULT 0,
  lease_epoch INT NOT NULL DEFAULT 0,
  revision INT NOT NULL,
  schema_version INT NOT NULL,
  meta_json JSON NOT NULL,
  blob_sha CHAR(64) NOT NULL,
  blob_bucket VARCHAR(128) NOT NULL DEFAULT '',
  blob_key VARCHAR(255) NOT NULL DEFAULT '',
  blob_enc_size INT NOT NULL,
  updated_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY uq_kids_account (account_id),
  KEY idx_kids_home (home_device_id),
  CONSTRAINT fk_kids_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS snapshots (
  id CHAR(36) PRIMARY KEY,
  kid_id CHAR(36) NOT NULL,
  revision INT NOT NULL,
  schema_version INT NOT NULL,
  meta_json JSON NOT NULL,
  blob_sha CHAR(64) NOT NULL,
  blob_bucket VARCHAR(128) NOT NULL DEFAULT '',
  blob_key VARCHAR(255) NOT NULL DEFAULT '',
  blob_enc_size INT NOT NULL,
  kind ENUM('periodic','manual','daily','pre-claim') NOT NULL DEFAULT 'periodic',
  created_at BIGINT NOT NULL,
  UNIQUE KEY uq_snap_kid_rev (kid_id, revision),
  KEY idx_snap_kid_time (kid_id, created_at),
  CONSTRAINT fk_snapshots_kid FOREIGN KEY (kid_id) REFERENCES kids(kid_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS settings (
  k VARCHAR(64) PRIMARY KEY,
  v TEXT NOT NULL,
  is_secret TINYINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  updated_by CHAR(36) NOT NULL DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admins (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(32) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY uq_admin_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  admin_id CHAR(36) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  KEY idx_admin_sessions_admin (admin_id),
  CONSTRAINT fk_admin_sessions_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_audit (
  id CHAR(36) PRIMARY KEY,
  admin_id CHAR(36) NOT NULL DEFAULT '',
  action VARCHAR(64) NOT NULL,
  detail VARCHAR(512) NOT NULL DEFAULT '',
  ip VARCHAR(64) NOT NULL DEFAULT '',
  at BIGINT NOT NULL,
  KEY idx_audit_at (at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
