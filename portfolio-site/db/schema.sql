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
