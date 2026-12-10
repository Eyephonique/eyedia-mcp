import { withSpan } from "../trace.js";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { reportSchema, Report } from "./model.js";
import { PageSpeedConfig } from "./config.js";
import { ConnectorError } from "../connectors/base.js";
import { migrationV1 } from "./migrations.js";
export interface ReportRepository {
  reserve(owner: string): void;
  reserveApiAttempt(): void;
  add(owner: string, report: Report): void;
  get(owner: string, id: string): Report | undefined;
  history(owner: string, key: string, strategy: string): Report[];
  cleanup(): void;
  close(): void;
}
/** Embedded database, no additional service. One application process/replica in v1. */
export class ReportStore implements ReportRepository {
  private db: DatabaseSync;
  constructor(private config: PageSpeedConfig) {
    mkdirSync(dirname(config.storePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(config.storePath);
    if (config.storePath !== ":memory:") chmodSync(config.storePath, 0o600);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000;");
    this.transaction(() => {
      const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
      if (version === 0) this.db.exec(migrationV1);
      else if (version !== 1) throw new Error("Unsupported PageSpeed database version");
    });
    this.cleanup();
  }
  close() { this.db.close(); }
  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = work(); this.db.exec("COMMIT"); return result; }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  reserve(owner: string) { return withSpan("report.reserve", () => this.reserveOwner(owner)); }
  private reserveOwner(owner: string) {
    this.transaction(() => {
      const now = Date.now();
      this.db.prepare("DELETE FROM pagespeed_rate_limits WHERE reset_at <= ?").run(now);
      const current = this.db.prepare("SELECT count, reset_at FROM pagespeed_rate_limits WHERE owner_id = ?").get(owner);
      if (current && Number(current.count) >= this.config.rate) throw new ConnectorError("connector_rate_limited", Math.ceil((Number(current.reset_at) - now) / 1000));
      if (Number(this.db.prepare("SELECT count(*) AS n FROM pagespeed_reports").get()?.n) >= this.config.maxReports) throw new ConnectorError("report_capacity_reached");
      this.db.prepare("INSERT INTO pagespeed_rate_limits VALUES (?, ?, 1) ON CONFLICT(owner_id) DO UPDATE SET count = count + 1").run(owner, now + 60000);
    });
  }
  reserveApiAttempt() { return withSpan("report.quota", () => this.reserveAttempt()); }
  private reserveAttempt() {
    this.transaction(() => {
      const day = new Date().toISOString().slice(0, 10);
      const count = Number(this.db.prepare("SELECT count FROM pagespeed_daily_quota WHERE day = ?").get(day)?.count ?? 0);
      if (count >= this.config.dailyQuota) throw new ConnectorError("daily_api_budget_exhausted");
      this.db.prepare("INSERT INTO pagespeed_daily_quota VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1").run(day);
    });
  }
  add(owner: string, r: Report) { return withSpan("report.write", () => this.addReport(owner, r)); }
  private addReport(owner: string, r: Report) {
    this.transaction(() => {
      if (Number(this.db.prepare("SELECT count(*) AS n FROM pagespeed_reports").get()?.n) >= this.config.maxReports) throw new ConnectorError("report_capacity_reached");
      this.db.prepare("INSERT INTO pagespeed_reports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(r.report_id, owner, r.url, new URL(r.url).hostname, r.url_key, r.strategy, r.scores.performance, r.scores.accessibility, r.scores.seo, r.scores.best_practices, r.source, r.lighthouse_version, r.analyzed_at, r.expires_at, JSON.stringify(r));
    });
  }
  get(owner: string, id: string): Report | undefined { return withSpan("report.read", () => this.getReport(owner, id)); }
  private getReport(owner: string, id: string): Report | undefined {
    const row = this.db.prepare("SELECT report_json FROM pagespeed_reports WHERE owner_id = ? AND id = ? AND expires_at > ?").get(owner, id, new Date().toISOString());
    return row ? reportSchema.parse(JSON.parse(String(row.report_json))) : undefined;
  }
  history(owner: string, key: string, strategy: string): Report[] { return withSpan("report.history", () => this.getHistory(owner, key, strategy)); }
  private getHistory(owner: string, key: string, strategy: string): Report[] {
    return this.db.prepare("SELECT report_json FROM pagespeed_reports WHERE owner_id = ? AND url_key = ? AND strategy = ? AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 20").all(owner, key, strategy, new Date().toISOString()).map(row => reportSchema.parse(JSON.parse(String(row.report_json))));
  }
  cleanup() {
    const now = new Date().toISOString();
    this.transaction(() => {
      this.db.prepare("DELETE FROM pagespeed_reports WHERE expires_at <= ?").run(now);
      this.db.prepare("DELETE FROM pagespeed_rate_limits WHERE reset_at <= ?").run(Date.now());
      this.db.prepare("DELETE FROM pagespeed_daily_quota WHERE day < ?").run(now.slice(0, 10));
    });
  }
}
