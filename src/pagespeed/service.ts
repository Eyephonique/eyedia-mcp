import { withSpan, runBackground, withoutTrace } from "../trace.js";
import { randomUUID } from "node:crypto";
import { PageSpeedConnector, ApiEvent } from "../connectors/pagespeed.js";
import { ConnectorError } from "../connectors/base.js";
import { PageSpeedConfig, pageSpeedConfig } from "./config.js";
import { ReportStore, ReportRepository } from "./store.js";
import { normalizeUrl, urlKey } from "./security.js";
import { Report, AnalysisResult } from "./model.js";
import { AccessContext, pageSpeedContext } from "./context.js";
import { emitConnectorEvent } from "../monitoring.js";
export class PageSpeedService {
  private inflight = new Map<string, Promise<AnalysisResult>>();
  private active = 0;
  constructor(public config: PageSpeedConfig, public store: ReportRepository = new ReportStore(config), private connector = new PageSpeedConnector(config)) {}
  async close(): Promise<void> {
    await Promise.allSettled([...this.inflight.values()]);
    this.connector.close();
    this.store.close();
  }
  analyze(context: AccessContext, input: string, strategy: "mobile" | "desktop", force = false): Promise<AnalysisResult> {
    return withSpan("pagespeed.analyze", () => this.analyzeRequest(context, input, strategy, force));
  }
  private async analyzeRequest(context: AccessContext, input: string, strategy: "mobile" | "desktop", force = false): Promise<AnalysisResult> {
    if (!context.owner) throw new ConnectorError("authentication_required");
    if (!this.config.enabled || !this.config.apiKey) throw new ConnectorError("connector_not_configured");
    const url = normalizeUrl(input), key = urlKey(url), owner = context.owner;
    const event: ApiEvent = (name, fields = {}) => emitConnectorEvent(name, context, { strategy, ...fields });
    event("connector_called");
    const cache = this.store.history(owner, key, strategy)[0];
    if (!force && cache && Date.now() - Date.parse(cache.analyzed_at) < this.config.ttl) {
      event("connector_cache_hit", { cached: true, report_id: cache.report_id }); return { ...cache, cached: true, delivery: { kind: "cache_hit", new_measurement: false } };
    }
    const dedupKey = `${owner}:${key}:${strategy}`;
    const existing = this.inflight.get(dedupKey);
    if (existing) {
      const report = await existing;
      event("connector_request_deduplicated", { report_id: report.report_id, new_measurement: false });
      return { ...report, delivery: { kind: "deduplicated", new_measurement: false } };
    }
    event("connector_cache_miss", { cached: false });
    try {
      if (this.active >= this.config.concurrency) throw new ConnectorError("connector_busy", 10);
      this.store.reserve(owner);
    } catch (e) { event("connector_rate_limited", { status: "failure" }); throw e; }
    this.active++;
    const work = (async (): Promise<AnalysisResult> => {
      try {
        const normalized = await this.connector.analyze(url, strategy, async () => this.store.reserveApiAttempt(), event);
        const report_id = randomUUID(), now = Date.now();
        const report: Report = { ...normalized, status: "success", report_id, url, url_key: key, strategy, source: "google_pagespeed_insights", analyzed_at: new Date(now).toISOString(), expires_at: new Date(now + this.config.retention).toISOString(), cached: false, resource_uri: `pagespeed://reports/${report_id}` };
        this.store.add(owner, report);
        event("pagespeed_report_created", { report_id, status: "success" });
        return { ...report, delivery: { kind: "new_measurement", new_measurement: true } };
      } finally { this.active--; this.inflight.delete(dedupKey); }
    })();
    this.inflight.set(dedupKey, work);
    return work;
  }
}
let singleton: PageSpeedService | undefined;
export function getPageSpeedService() {
  if (!singleton) {
    singleton = new PageSpeedService(pageSpeedConfig());
    const timer = pageSpeedContext.exit(() => withoutTrace(() => setInterval(() => { runBackground("report.cleanup", () => { try { singleton?.store.cleanup(); } catch { emitConnectorEvent("connector_storage_error", {}, { status: "failure" }); } }); }, 3600000)));
    timer.unref();
  }
  return singleton;
}

/** Close only an already-initialized service; shutdown never creates storage or API work. */
export async function closePageSpeedService(): Promise<void> {
  const service = singleton;
  singleton = undefined;
  if (service) await service.close();
}
