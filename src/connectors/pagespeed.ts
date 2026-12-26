import { withSpan } from "../trace.js";
import fetch from "node-fetch";
import https from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { timestampSchema } from "../validation.js";
import { Connector, ConnectorError } from "./base.js";
import { publicUrl } from "../pagespeed/security.js";
import { Normalized, normalizedSchema } from "../pagespeed/model.js";
import { PageSpeedConfig } from "../pagespeed/config.js";

const number = z.number().finite().nonnegative();
const audit = z.object({ score: z.number().min(0).max(1).nullable().optional(), numericValue: number.optional(), numericUnit: z.string().optional(), metricSavings: z.record(z.string(), number).optional(), title: z.string().optional(), details: z.object({ type: z.string().optional(), overallSavingsMs: number.optional(), overallSavingsBytes: number.optional(), debugData: z.object({ wastedBytes: number.optional() }).passthrough().optional() }).passthrough().optional() });
const experience = z.object({ metrics: z.record(z.string(), z.object({ percentile: number.optional() })).optional() });
const responseSchema = z.object({ lighthouseResult: z.object({ lighthouseVersion: z.string().optional(), fetchTime: z.string().optional(), runtimeError: z.unknown().optional(), categories: z.record(z.string(), z.object({ score: z.number().min(0).max(1).nullable() })), audits: z.record(z.string(), audit) }), loadingExperience: experience.optional(), originLoadingExperience: experience.optional() });
export function normalizeResponse(raw: unknown): Normalized {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success || parsed.data.lighthouseResult.runtimeError) throw new ConnectorError("invalid_api_response");
  const { lighthouseResult: lh, loadingExperience, originLoadingExperience } = parsed.data;
  if (!Object.keys(lh.categories).length) throw new ConnectorError("invalid_api_response");
  const scores = Object.fromEntries(["performance", "accessibility", "best-practices", "seo"].map(k => [k.replace("-", "_"), lh.categories[k]?.score == null ? null : Math.round(lh.categories[k].score! * 100)])) as Normalized["scores"];
  const lab_data = Object.fromEntries(Object.entries({ lcp_ms: "largest-contentful-paint", cls: "cumulative-layout-shift", fcp_ms: "first-contentful-paint", tbt_ms: "total-blocking-time", speed_index_ms: "speed-index", ttfb_ms: "server-response-time" }).map(([key, id]) => [key, lh.audits[id]?.numericValue ?? null]));
  function field(data: z.infer<typeof experience> | undefined, scope: "url" | "origin") {
    const mapping = { lcp_ms: "LARGEST_CONTENTFUL_PAINT_MS", cls: "CUMULATIVE_LAYOUT_SHIFT_SCORE", inp_ms: "INTERACTION_TO_NEXT_PAINT", fcp_ms: "FIRST_CONTENTFUL_PAINT_MS", ttfb_ms: "EXPERIMENTAL_TIME_TO_FIRST_BYTE" };
    const metrics = Object.fromEntries(Object.entries(mapping).map(([key, id]) => { const v = data?.metrics?.[id]?.percentile; return [key, v == null ? null : key === "cls" ? v / 100 : v]; }));
    const complete = [metrics.lcp_ms, metrics.cls, metrics.inp_ms].every(v => v !== null);
    const core_web_vitals = complete ? (metrics.lcp_ms! <= 2500 && metrics.cls! <= .1 && metrics.inp_ms! <= 200 ? "passed" as const : "failed" as const) : null;
    return { available: Object.values(metrics).some(v => v !== null), scope, metrics, core_web_vitals };
  }
  const url = field(loadingExperience, "url"), origin = field(originLoadingExperience, "origin");
  // Discover actual IDs, including newer *-insight audits, instead of assuming a Lighthouse release.
  const opportunities = Object.entries(lh.audits).filter(([, a]) => a.score != null && a.score < 1 && (a.details?.type === "opportunity" || a.details?.type === "table" || a.metricSavings)).slice(0, 100).map(([id, a]) => ({ id: id.slice(0, 120), title: (a.title ?? id).replace(/[\x00-\x1f]/g, "").slice(0, 300), score: a.score ?? null, estimated_savings_ms: a.details?.overallSavingsMs ?? null, estimated_savings_bytes: a.details?.overallSavingsBytes ?? a.details?.debugData?.wastedBytes ?? null, metric_savings: a.metricSavings ?? null }));
  const diagnostics = Object.entries(lh.audits).filter(([, a]) => a.details && ["table", "list", "debugdata"].includes(a.details.type ?? "")).slice(0, 100).map(([id, a]) => ({ id: id.slice(0, 120), title: (a.title ?? id).replace(/[\x00-\x1f]/g, "").slice(0, 300), numeric_value: a.numericValue ?? null, numeric_unit: a.numericUnit?.slice(0, 40) ?? null }));
  const providerTime = timestampSchema(true).safeParse(lh.fetchTime);
  const measurement_at = providerTime.success ? new Date(providerTime.data).toISOString() : null;
  const normalized = normalizedSchema.safeParse({ measurement_at, scores, lab_data, field_data: { available: url.available || origin.available, url, origin }, opportunities, diagnostics, lighthouse_version: lh.lighthouseVersion ?? null });
  if (!normalized.success) throw new ConnectorError("invalid_api_response", undefined, { stage: "normalize", causeCode: "ZodError" });
  return normalized.data;
}
// Cancels the caller's wait even if DNS or an injected client cannot cancel its own work.
async function withinBudget<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort!: () => void;
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new ConnectorError("analysis_deadline_exceeded"));
      signal.addEventListener("abort", onAbort, { once: true });
    })]);
  } finally { signal.removeEventListener("abort", onAbort); }
}
export type ApiEvent = (event: string, fields?: Record<string, unknown>) => void;
export class PageSpeedConnector implements Connector<Normalized> {
  private agent = new https.Agent({ keepAlive: true, maxSockets: 10 });
  constructor(private config: PageSpeedConfig, private http = fetch, private sleep = (ms: number, signal?: AbortSignal) => delay(ms, undefined, { signal })) {}
  close() { this.agent.destroy(); }
  async analyze(input: string, strategy: "mobile" | "desktop" = "mobile", beforeAttempt: () => Promise<void> = async () => {}, event: ApiEvent = () => {}): Promise<Normalized> {
    if (!this.config.apiKey) throw new ConnectorError("connector_not_configured");
    if (!["mobile", "desktop"].includes(strategy)) throw new ConnectorError("invalid_strategy");
    const signal = AbortSignal.timeout(this.config.totalTimeout);
    try { return await this.run(input, strategy, beforeAttempt, event, signal); }
    catch (error) {
      if (signal.aborted) throw new ConnectorError("analysis_deadline_exceeded");
      throw error;
    }
  }
  private async run(input: string, strategy: "mobile" | "desktop", beforeAttempt: () => Promise<void>, event: ApiEvent, signal: AbortSignal): Promise<Normalized> {
    const url = await withSpan("pagespeed.dns", () => withinBudget(publicUrl(input), signal));
    const endpoint = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
    endpoint.searchParams.set("url", url); endpoint.searchParams.set("strategy", strategy);
    for (const category of ["performance", "accessibility", "best-practices", "seo"]) endpoint.searchParams.append("category", category);
    for (let attempt = 0; attempt <= this.config.retries; attempt++) {
      signal.throwIfAborted();
      await withinBudget(beforeAttempt(), signal);
      signal.throwIfAborted();
      let retryAfter: number | undefined;
      try {
        return await withSpan("pagespeed.api", async () => {
          const start = Date.now();
          try {
            const res = await withinBudget(this.http(endpoint, { headers: { "X-Goog-Api-Key": this.config.apiKey }, agent: this.agent, redirect: "error", size: 8 * 1024 * 1024, signal: AbortSignal.any([signal, AbortSignal.timeout(this.config.timeout)]) }), signal);
            if (!res.ok) {
              const header = res.headers.get("retry-after");
              retryAfter = header ? (/^\d+$/.test(header) ? Number(header) : Math.max(0, (Date.parse(header) - Date.now()) / 1000)) : undefined;
              if (!Number.isFinite(retryAfter)) retryAfter = undefined;
              (res.body as import("node:stream").Readable | null)?.destroy();
              throw new ConnectorError(res.status === 429 ? "api_quota_exceeded" : res.status === 403 ? "api_forbidden_or_quota" : res.status >= 500 ? "api_unavailable" : "api_rejected", retryAfter);
            }
            let raw: unknown;
            try { raw = await withinBudget(res.json(), signal); } catch (error) {
              if (error instanceof SyntaxError || (error as { type?: string }).type === "max-size") throw new ConnectorError("invalid_api_response");
              throw error;
            }
            const redacted = normalizedSchema.safeParse(JSON.parse(JSON.stringify(normalizeResponse(raw)).replaceAll(this.config.apiKey, "[REDACTED]")));
            if (!redacted.success) throw new ConnectorError("invalid_api_response", undefined, { stage: "redact", causeCode: "ZodError" });
            const normalized = redacted.data;
            signal.throwIfAborted();
            event("connector_api_success", { duration_ms: Date.now() - start, status: "success", quota_units: 1 });
            return normalized;
          } catch (error) {
            const safe = signal.aborted ? new ConnectorError("analysis_deadline_exceeded") : error instanceof ConnectorError ? error : new ConnectorError("api_transport_error");
            event("connector_api_error", { duration_ms: Date.now() - start, status: "failure", error_category: safe.code, quota_units: 1 });
            throw safe;
          }
        });
      } catch (error) {
        const safe = error as ConnectorError;
        if (attempt === this.config.retries || !["api_quota_exceeded", "api_unavailable", "api_transport_error"].includes(safe.code) || (retryAfter ?? 0) > 30) throw safe;
        await withSpan("pagespeed.backoff", () => withinBudget(this.sleep(Math.max(1000 * 2 ** attempt, (retryAfter ?? 0) * 1000), signal), signal));
      }
    }
    throw new ConnectorError("api_unavailable");
  }
}
