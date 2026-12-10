// Additive SQLite migration 1. No pre-existing project database or migration runner exists.
export const migrationV1 = `
CREATE TABLE pagespeed_reports (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, normalized_url TEXT NOT NULL,
 domain TEXT NOT NULL, url_key TEXT NOT NULL, strategy TEXT NOT NULL CHECK(strategy IN ('mobile','desktop')),
 performance_score REAL, accessibility_score REAL, seo_score REAL, best_practices_score REAL,
 provider TEXT NOT NULL, lighthouse_version TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 report_json TEXT NOT NULL CHECK(json_valid(report_json))
);
CREATE INDEX pagespeed_owner_url_strategy_time ON pagespeed_reports(owner_id, url_key, strategy, created_at DESC);
CREATE INDEX pagespeed_owner_normalized_url ON pagespeed_reports(owner_id, normalized_url, strategy, created_at DESC);
CREATE INDEX pagespeed_expiry ON pagespeed_reports(expires_at);
CREATE TABLE pagespeed_daily_quota (day TEXT PRIMARY KEY, count INTEGER NOT NULL);
CREATE TABLE pagespeed_rate_limits (owner_id TEXT PRIMARY KEY, reset_at INTEGER NOT NULL, count INTEGER NOT NULL);
PRAGMA user_version = 1;
`;
