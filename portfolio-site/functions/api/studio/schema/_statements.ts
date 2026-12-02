// Generated from db/schema.sql by scripts/generate-schema.mjs. Do not edit by hand.
export const SCHEMA_STATEMENTS: string[] = [
  "CREATE TABLE IF NOT EXISTS studio_messages ( id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unread', created_at TEXT NOT NULL DEFAULT (datetime('now')) );",
  "CREATE INDEX IF NOT EXISTS idx_studio_messages_status_created ON studio_messages (status, created_at DESC);",
  "CREATE TABLE IF NOT EXISTS studio_audit_logs ( id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')) );",
  "CREATE INDEX IF NOT EXISTS idx_studio_audit_created ON studio_audit_logs (created_at DESC);",
  "CREATE TABLE IF NOT EXISTS visit_events ( id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), day TEXT NOT NULL, path TEXT NOT NULL, referrer_host TEXT, country TEXT, region TEXT, city TEXT, timezone TEXT, asn INTEGER, device TEXT, browser TEXT, visitor_hash TEXT );",
  "CREATE INDEX IF NOT EXISTS idx_visit_events_day ON visit_events (day);",
  "CREATE INDEX IF NOT EXISTS idx_visit_events_country ON visit_events (country, day);",
  "CREATE INDEX IF NOT EXISTS idx_visit_events_path ON visit_events (path, day);",
  "CREATE INDEX IF NOT EXISTS idx_visit_events_created ON visit_events (created_at DESC);",
];
