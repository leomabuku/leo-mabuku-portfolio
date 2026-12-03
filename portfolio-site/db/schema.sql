-- Leo Studio D1 Schema
CREATE TABLE IF NOT EXISTS studio_messages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_studio_messages_status_created
  ON studio_messages (status, created_at DESC);

CREATE TABLE IF NOT EXISTS studio_audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_studio_audit_created
  ON studio_audit_logs (created_at DESC);

-- ---------------------------------------------------------------------------
-- Privacy-first visit analytics.
--
-- Deliberately stores no IP address, no cookie, no user agent string and no
-- exact position. Cloudflare gives the country, region and city of the request;
-- that coarse geography plus the page path is all a report needs. The visitor
-- id is a salted hash that rotates daily, so it can count unique visits for one
-- day without ever identifying a person across days.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visit_events (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  referrer_host TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  timezone TEXT,
  asn INTEGER,
  device TEXT,
  browser TEXT,
  visitor_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_visit_events_day ON visit_events (day);
CREATE INDEX IF NOT EXISTS idx_visit_events_country ON visit_events (country, day);
CREATE INDEX IF NOT EXISTS idx_visit_events_path ON visit_events (path, day);
CREATE INDEX IF NOT EXISTS idx_visit_events_created ON visit_events (created_at DESC);

-- ---------------------------------------------------------------------------
-- Content revisions: the previous state of every published file.
--
-- Rollback needs the OLD content, not a description of the change. The audit
-- log records what happened; this table records what was there before, so any
-- publish can be reversed exactly.
--
-- `content` is the full file text as published. Kept as text rather than a
-- delta because these files are small (the largest is about 46 KB) and a whole
-- copy cannot fail to apply the way a patch can.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_revisions (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  -- Previous content, before this publish. NULL for the first publish of a file.
  content TEXT,
  -- Content that replaced it.
  new_content TEXT,
  -- Newline-delimited summary: fields that changed, for the list view.
  summary TEXT,
  -- github commit sha of the publish this revision was captured for
  commit_sha TEXT,
  -- where the change came from: editor | assistant | restore
  source TEXT NOT NULL DEFAULT 'editor',
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_content_revisions_path
  ON content_revisions (path, created_at DESC);

-- ---------------------------------------------------------------------------
-- Releases: one row per publish operation, so the Studio can show a history
-- with deployment status rather than a list of unattributed commits.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_releases (
  id TEXT PRIMARY KEY,
  -- files changed, as a JSON array of paths
  paths TEXT NOT NULL,
  -- number of files
  file_count INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  commit_sha TEXT,
  branch TEXT,
  pr_url TEXT,
  pr_number INTEGER,
  source TEXT NOT NULL DEFAULT 'editor',
  actor TEXT NOT NULL,
  -- pending | committed | pr_open | build_running | live | failed
  status TEXT NOT NULL DEFAULT 'pending',
  -- a short human note about the last status change
  status_detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_content_releases_created
  ON content_releases (created_at DESC);

-- Small key/value store for Studio-wide state that is not tied to one record.
-- Currently holds `revoked_before`, the moment before which every session is
-- invalid, which is what makes "sign out everywhere" possible.
CREATE TABLE IF NOT EXISTS studio_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Bearer tokens for the Android app.
--
-- The web Studio uses a signed cookie. A native app cannot use a cookie well:
-- it has no browser origin for the CSRF check, and it must hold the credential
-- in the Android Keystore rather than a cookie jar. So the app receives an
-- opaque token instead.
--
-- Only a SHA-256 hash of the token is stored. If the database were ever exposed,
-- no working token could be recovered from it — the same reason passwords are
-- hashed. `iat` is kept so "sign out everywhere" can revoke app tokens too.
CREATE TABLE IF NOT EXISTS studio_mobile_tokens (
  token_hash TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  actor TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_mobile_tokens_actor
  ON studio_mobile_tokens (actor);

CREATE INDEX IF NOT EXISTS idx_mobile_tokens_expires
  ON studio_mobile_tokens (expires_at);
