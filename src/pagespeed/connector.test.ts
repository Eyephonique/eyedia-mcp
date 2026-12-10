import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import dns from "node:dns";
import fetch, { Response } from "node-fetch";
import { PageSpeedConnector, normalizeResponse } from "../connectors/pagespeed.js";
import { fixture, config } from "./fixture.test-helper.js";
import { publicUrl } from "./security.js";
beforeEach(() => { vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never); });
afterEach(() => vi.restoreAllMocks());
describe("PageSpeed connector", () => {
  it.each(["mobile", "desktop"] as const)("requests %s and all categories without a key in URL", async strategy => {
    const http = vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture())));
    const connector = new PageSpeedConnector(config(), http as typeof fetch);
    const report = await connector.analyze("https://example.com", strategy);
    const [url, options] = http.mock.calls[0];
    expect(url.searchParams.get("strategy")).toBe(strategy);
    expect(url.searchParams.getAll("category")).toHaveLength(4);
    expect(url.href).not.toContain(config().apiKey);
    expect(options.headers["X-Goog-Api-Key"]).toBe(config().apiKey);
    expect(report.scores).toEqual({ performance: 85, accessibility: 96, best_practices: 100, seo: null });
    expect(report.lab_data.cls).toBe(0);
    expect(report.measurement_at).toBe(fixture().lighthouseResult.fetchTime);
    expect(report.field_data.available).toBe(false);
    expect(report.opportunities[0].estimated_savings_ms).toBe(350);
    expect(report.opportunities[1].metric_savings).toEqual({ LCP: 300 });
    expect(report.diagnostics.map(d => d.id)).toContain("render-blocking-insight");
    connector.close();
  });
  it("does not invent a provider measurement time when missing or invalid", () => {
    for (const fetchTime of [undefined, "not-a-date"]) {
      const raw = { ...fixture(), lighthouseResult: { ...fixture().lighthouseResult, fetchTime } };
      expect(normalizeResponse(raw).measurement_at).toBeNull();
    }
  });
  it("keeps URL and origin field data separate, normalizes CLS, requires three CWV", () => {
    const data = { ...fixture(), loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2000 }, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 4 }, INTERACTION_TO_NEXT_PAINT: { percentile: 150 } } }, originLoadingExperience: { metrics: { FIRST_CONTENTFUL_PAINT_MS: { percentile: 1200 } } } };
    const r = normalizeResponse(data);
    expect(r.field_data.url.metrics.cls).toBe(.04);
    expect(r.field_data.url.core_web_vitals).toBe("passed");
    expect(r.field_data.origin.core_web_vitals).toBeNull();
    expect(r.field_data.origin.metrics.lcp_ms).toBeNull();
  });
  it.each([{}, { lighthouseResult: { categories: {}, audits: {} } }, { lighthouseResult: { ...fixture().lighthouseResult, runtimeError: { code: "FAILED" } } }, { lighthouseResult: { ...fixture().lighthouseResult, categories: { performance: { score: 9 } } } }])("rejects malformed or failed response", raw => expect(() => normalizeResponse(raw)).toThrow("invalid_api_response"));
  it.each([[403, "api_forbidden_or_quota"], [429, "api_quota_exceeded"], [500, "api_unavailable"]])("maps HTTP %s without provider error text", async (status, code) => {
    const http = vi.fn().mockResolvedValue(new Response(config().apiKey, { status: Number(status) }));
    const connector = new PageSpeedConnector(config(), http as typeof fetch);
    await expect(connector.analyze("https://example.com")).rejects.toThrow(String(code));
    expect(http).toHaveBeenCalledTimes(1); connector.close();
  });
  it("honors Retry-After and counts each retry", async () => {
    const http = vi.fn().mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "3" } })).mockResolvedValue(new Response(JSON.stringify(fixture())));
    const sleep = vi.fn().mockResolvedValue(undefined), reserve = vi.fn().mockResolvedValue(undefined);
    const c = new PageSpeedConnector({ ...config(), retries: 2 }, http as typeof fetch, sleep);
    await c.analyze("https://example.com", "mobile", reserve);
    expect(sleep.mock.calls[0][0]).toBe(3000); expect(reserve).toHaveBeenCalledTimes(2); c.close();
  });
  it("does not retry before a long provider cooldown", async () => {
    const http = vi.fn().mockResolvedValue(new Response("", { status: 429, headers: { "Retry-After": "120" } }));
    const c = new PageSpeedConnector({ ...config(), retries: 2 }, http as typeof fetch, vi.fn());
    await expect(c.analyze("https://example.com")).rejects.toMatchObject({ retryAfter: 120 });
    expect(http).toHaveBeenCalledTimes(1); c.close();
  });
  it("bounds exponential retries on timeouts and transport errors", async () => {
    const http = vi.fn().mockRejectedValue(new Error(`timeout ${config().apiKey}`)), sleep = vi.fn().mockResolvedValue(undefined);
    const c = new PageSpeedConnector({ ...config(), retries: 2 }, http as typeof fetch, sleep);
    await expect(c.analyze("https://example.com")).rejects.toThrow("api_transport_error");
    expect(http).toHaveBeenCalledTimes(3); expect(sleep.mock.calls.map(call => call[0])).toEqual([1000, 2000]); c.close();
  });
  it("classifies invalid JSON and oversized responses without retries", async () => {
    for (const response of [new Response("not json"), new Response("x".repeat(100), { size: 20 } as import("node-fetch").ResponseInit & { size: number })]) {
      const http = vi.fn().mockResolvedValue(response);
      const c = new PageSpeedConnector({ ...config(), retries: 2 }, http as typeof fetch);
      await expect(c.analyze("https://example.com")).rejects.toThrow("invalid_api_response");
      expect(http).toHaveBeenCalledTimes(1); c.close();
    }
  });
  it("passes a timeout signal that aborts a pending request", async () => {
    const http = vi.fn().mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const c = new PageSpeedConnector({ ...config(), timeout: 20 }, http as typeof fetch);
    await expect(c.analyze("https://example.com")).rejects.toThrow("api_transport_error"); c.close();
  });
  it("retries a server error then succeeds with separate attempt events", async () => {
    const http = vi.fn().mockResolvedValueOnce(new Response("", { status: 500 })).mockResolvedValue(new Response(JSON.stringify(fixture())));
    const event = vi.fn(), reserve = vi.fn().mockResolvedValue(undefined);
    const c = new PageSpeedConnector({ ...config(), retries: 1 }, http as typeof fetch, vi.fn().mockResolvedValue(undefined));
    await c.analyze("https://example.com", "desktop", reserve, event);
    expect(reserve).toHaveBeenCalledTimes(2);
    expect(event.mock.calls.map(call => call[0])).toEqual(["connector_api_error", "connector_api_success"]); c.close();
  });
  it("does not contact Google if the durable daily budget is exhausted", async () => {
    const http = vi.fn(), c = new PageSpeedConnector(config(), http as typeof fetch);
    await expect(c.analyze("https://example.com", "mobile", async () => { throw new Error("daily_api_budget_exhausted"); })).rejects.toThrow("daily_api_budget_exhausted");
    expect(http).not.toHaveBeenCalled(); c.close();
  });
  it("aborts an in-flight API request at the total deadline without retrying", async () => {
    const http = vi.fn().mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const reserve = vi.fn().mockResolvedValue(undefined);
    const c = new PageSpeedConnector({ ...config(), totalTimeout: 25, timeout: 1000, retries: 2 }, http as typeof fetch);
    await expect(c.analyze("https://example.com", "mobile", reserve)).rejects.toThrow("analysis_deadline_exceeded");
    expect(http).toHaveBeenCalledTimes(1); expect(reserve).toHaveBeenCalledTimes(1); c.close();
  });
  it("includes DNS validation in the total deadline and spends no API quota", async () => {
    vi.mocked(dns.promises.lookup).mockImplementation(() => new Promise(() => {}));
    const http = vi.fn(), reserve = vi.fn().mockResolvedValue(undefined);
    const c = new PageSpeedConnector({ ...config(), totalTimeout: 25 }, http as typeof fetch);
    await expect(c.analyze("https://example.com", "mobile", reserve)).rejects.toThrow("analysis_deadline_exceeded");
    expect(http).not.toHaveBeenCalled(); expect(reserve).not.toHaveBeenCalled(); c.close();
  });
  it("interrupts Retry-After backoff at the total deadline, without reserving another attempt", async () => {
    const http = vi.fn().mockResolvedValue(new Response("", { status: 429, headers: { "Retry-After": "3" } }));
    const reserve = vi.fn().mockResolvedValue(undefined);
    const c = new PageSpeedConnector({ ...config(), totalTimeout: 25, retries: 2 }, http as typeof fetch);
    await expect(c.analyze("https://example.com", "mobile", reserve)).rejects.toThrow("analysis_deadline_exceeded");
    expect(http).toHaveBeenCalledTimes(1); expect(reserve).toHaveBeenCalledTimes(1); c.close();
  });
  it("rejects missing key before network access", async () => {
    const http = vi.fn(); const c = new PageSpeedConnector({ ...config(), apiKey: "" }, http as typeof fetch);
    await expect(c.analyze("https://example.com")).rejects.toThrow("connector_not_configured"); expect(http).not.toHaveBeenCalled(); c.close();
  });
  it("redacts the key even in hostile provider text", async () => {
    const raw = fixture(); raw.lighthouseResult.audits["unused-javascript"].title = config().apiKey;
    const http = vi.fn().mockResolvedValue(new Response(JSON.stringify(raw)));
    const c = new PageSpeedConnector(config(), http as typeof fetch);
    expect(JSON.stringify(await c.analyze("https://example.com"))).not.toContain(config().apiKey); c.close();
  });
});
describe("URL security", () => {
  it.each(["http://localhost", "http://a.localhost", "http://10.0.0.1", "http://127.1", "http://2130706433", "http://169.254.169.254", "http://168.63.129.16", "http://[::1]", "http://[::]", "http://[fe80::1]", "http://[fd00::1]", "http://[::ffff:7f00:1]", "http://user:pass@example.com", "file:///etc/passwd", "ftp://example.com", "https://example.com?token=secret", "https://example.com#secret", "https://example.com:8080", "invalid"])("rejects %s", async url => { await expect(publicUrl(url)).rejects.toThrow("invalid_public_url"); });
  it("rejects a hostname with mixed public and private answers", async () => {
    vi.mocked(dns.promises.lookup).mockResolvedValue([{ address: "93.184.215.14", family: 4 }, { address: "10.0.0.1", family: 4 }] as never);
    await expect(publicUrl("https://example.com")).rejects.toThrow("invalid_public_url");
  });
});
