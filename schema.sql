-- PostgreSQL reference schema for App_Hours.
-- SQLite uses two storage layers at runtime:
--   1. auth DB: users + sessions
--   2. one user DB per username: clients + work_entries + pay_period_salaries + settings
-- This file intentionally documents the centralized PostgreSQL model only.

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  role SMALLINT NOT NULL DEFAULT 1 CONSTRAINT users_role_check CHECK (role IN (1, 2, 3)),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_code_salt TEXT,
  recovery_code_hash TEXT,
  recovery_code_expires_at_ms BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_username
  ON users (username);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  expires_at_ms BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_username
  ON sessions (username);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at_ms
  ON sessions (expires_at_ms);

CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (
  key_hash TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
  reset_at_ms BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limit_buckets_reset_at_ms
  ON auth_rate_limit_buckets (reset_at_ms);

CREATE TABLE IF NOT EXISTS mobile_auth_tokens (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  expires_at_ms BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_tokens_username
  ON mobile_auth_tokens (username);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_tokens_expires_at_ms
  ON mobile_auth_tokens (expires_at_ms);

CREATE TABLE IF NOT EXISTS clients (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  company_logo TEXT NOT NULL DEFAULT '',
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT clients_username_id_unique UNIQUE (username, id)
);

CREATE INDEX IF NOT EXISTS idx_clients_username_company_name
  ON clients (username, company_name);

CREATE TABLE IF NOT EXISTS work_entries (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  client_id BIGINT NOT NULL,
  work_date DATE NOT NULL,
  day_type TEXT NOT NULL DEFAULT 'office',
  arrival_time TEXT NOT NULL,
  departure_time TEXT NOT NULL,
  lunch_break_minutes INTEGER NOT NULL CHECK (lunch_break_minutes >= 0),
  worked_minutes INTEGER NOT NULL CHECK (worked_minutes >= 0),
  comment_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (username, client_id, work_date),
  CONSTRAINT work_entries_owner_client_fk
    FOREIGN KEY (username, client_id)
    REFERENCES clients (username, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_work_entries_username_client_date
  ON work_entries (username, client_id, work_date);

CREATE TABLE IF NOT EXISTS pay_period_salaries (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  client_id BIGINT NOT NULL,
  pay_period_month TEXT NOT NULL,
  salary_amount_cents INTEGER NOT NULL CHECK (salary_amount_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (username, client_id, pay_period_month),
  CONSTRAINT pay_period_salaries_owner_client_fk
    FOREIGN KEY (username, client_id)
    REFERENCES clients (username, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pay_period_salaries_username_client_month
  ON pay_period_salaries (username, client_id, pay_period_month);

CREATE TABLE IF NOT EXISTS settings (
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (username, key)
);

CREATE INDEX IF NOT EXISTS idx_settings_username
  ON settings (username);

CREATE TABLE IF NOT EXISTS work_timers (
  username TEXT PRIMARY KEY REFERENCES users (username) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 0),
  state_json TEXT NOT NULL
);
