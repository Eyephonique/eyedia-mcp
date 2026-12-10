import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PageSpeedService } from "./service.js";
import { PageSpeedConnector, normalizeResponse } from "../connectors/pagespeed.js";
import { ReportStore } from "./store.js";
import { config, fixture } from "./fixture.test-helper.js";
const stores: ReportStore[] = [];
afterEach(() => { stores.splice(0).forEach(s => s.close()); vi.restoreAllMocks(); vi.useRealTimers(); });
function service(overrides = {}) {
  const c = { ...config(), rate: 1, ...overrides }, store = new ReportStore(c); stores.push(store);
  const connector = { analyze: vi.fn().mockResolvedValue(normalizeResponse(fixture())) };
  return { service: new PageSpeedService(c, store, connector as unknown as PageSpeedConnector), connector };
}
describe("durable reports, cache and quotas", () => {
  it("deduplicates parallel identical requests, caches without new history", async () => {
    const { service: s, connector } = service();
    const [a, b] = await Promise.all([s.analyze({ owner: "a" }, "https://example.com/one", "mobile"), s.analyze({ owner: "a" }, "https://example.com/one", "mobile")]);
    expect(a.report_id).toBe(b.report_id); expect(connector.analyze).toHaveBeenCalledTimes(1);
    expect(a.delivery).toEqual({ kind: "new_measurement", new_measurement: true });
    expect(b.delivery).toEqual({ kind: "deduplicated", new_measurement: false });
    const cached = await s.analyze({ owner: "a" }, a.url, "mobile"); expect(cached.cached).toBe(true);
    expect(cached.delivery).toEqual({ kind: "cache_hit", new_measurement: false });
    expect(cached.measurement_at).toBe(a.measurement_at); expect(cached.analyzed_at).toBe(a.analyzed_at);
    expect(s.store.history("a", a.url_key, "mobile")).toHaveLength(1);
    await expect(s.analyze({ owner: "a" }, a.url, "mobile", true)).rejects.toThrow("connector_rate_limited");
  });
  it("separates owners, paths and strategies; cache miss cannot bypass account rate", async () => {
    const { service: s } = service();
    const a = await s.analyze({ owner: "a" }, "https://example.com/a", "mobile");
    expect(s.store.get("b", a.report_id)).toBeUndefined(); expect(s.store.history("b", a.url_key, "mobile")).toEqual([]);
    await expect(s.analyze({ owner: "a" }, "https://example.com/b", "desktop")).rejects.toThrow("connector_rate_limited");
    const b = await s.analyze({ owner: "b" }, a.url, "mobile"); expect(a.report_id).not.toBe(b.report_id);
    expect(s.store.history("a", a.url_key, "desktop")).toEqual([]);
  });
  it("allows a default mobile/desktop pair and rejects a third fresh analysis", async () => {
    const { service: s } = service({ rate: config().rate });
    expect(config().rate).toBe(2);
    const reports = await Promise.all([
      s.analyze({ owner: "pair" }, "https://example.com", "mobile"),
      s.analyze({ owner: "pair" }, "https://example.com", "desktop"),
    ]);
    expect(reports.map(r => r.strategy)).toEqual(["mobile", "desktop"]);
    await expect(s.analyze({ owner: "pair" }, "https://example.com/another", "mobile")).rejects.toThrow("connector_rate_limited");
  });
  it("three tool calls returning a cached report represent only one measurement", async () => {
    const { service: s, connector } = service();
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await s.analyze({ owner: "a" }, "https://example.com", "mobile"));
    expect(runs.map(r => r.delivery.kind)).toEqual(["new_measurement", "cache_hit", "cache_hit"]);
    expect(new Set(runs.map(r => r.report_id)).size).toBe(1);
    expect(new Set(runs.map(r => r.measurement_at)).size).toBe(1);
    expect(runs.filter(r => r.delivery.new_measurement)).toHaveLength(1);
    expect(connector.analyze).toHaveBeenCalledTimes(1);
  });
  it("three sequential authorized refreshes preserve distinct provider measurement timestamps", async () => {
    const { service: s, connector } = service({ rate: 3 });
    const times = ["2026-12-09T12:00:00.000Z", "2026-12-09T12:01:00.000Z", "2026-12-09T12:02:00.000Z"];
    const runs = [];
    for (const measurement_at of times) {
      connector.analyze.mockResolvedValueOnce({ ...normalizeResponse(fixture()), measurement_at });
      runs.push(await s.analyze({ owner: "a" }, "https://example.com", "mobile", true));
    }
    expect(new Set(runs.map(r => r.report_id)).size).toBe(3);
    expect(runs.map(r => r.measurement_at)).toEqual(times);
    expect(runs.every(r => !r.cached && r.delivery.new_measurement)).toBe(true);
    expect(s.store.history("a", runs[0].url_key, "mobile")).toHaveLength(3);
    expect(connector.analyze).toHaveBeenCalledTimes(3);
  });
  it("distinct stored UUIDs alone do not prove provider run independence", async () => {
    const { service: s } = service({ rate: 3 });
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await s.analyze({ owner: "a" }, "https://example.com", "mobile", true));
    expect(new Set(runs.map(r => r.report_id)).size).toBe(3);
    // Provider timestamps are deliberately the same fixture value: an audit must not treat this as n=3.
    expect(new Set(runs.map(r => r.measurement_at)).size).toBe(1);
  });
  it("rejects anonymous calls including force refresh", async () => {
    const { service: s, connector } = service();
    await expect(s.analyze({}, "https://example.com", "mobile", true)).rejects.toThrow("authentication_required"); expect(connector.analyze).not.toHaveBeenCalled();
  });
  it("bounds global concurrency across owners", async () => {
    const { service: s, connector } = service({ concurrency: 1 });
    let release!: (v: ReturnType<typeof normalizeResponse>) => void;
    connector.analyze.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const work = s.analyze({ owner: "a" }, "https://example.com", "mobile");
    await expect(s.analyze({ owner: "b" }, "https://example.org", "desktop")).rejects.toThrow("connector_busy");
    release(normalizeResponse(fixture())); await work;
  });
  it("expires cache and limits history to 20", async () => {
    vi.useFakeTimers();
    const { service: s } = service({ rate: 60, ttl: 1000 });
    const first = await s.analyze({ owner: "a" }, "https://example.com", "mobile");
    vi.advanceTimersByTime(1100);
    const second = await s.analyze({ owner: "a" }, first.url, "mobile"); expect(second.report_id).not.toBe(first.report_id);
    for (let n = 0; n < 21; n++) await s.analyze({ owner: "a" }, first.url, "mobile", true);
    expect(s.store.history("a", first.url_key, "mobile")).toHaveLength(20);
  });
  it("persists reports, rate limits and daily budget across reopen; expires reports", async () => {
    const dir = mkdtempSync(join(tmpdir(), "eyedia-psi-"));
    const c = { ...config(), storePath: join(dir, "reports.sqlite"), rate: 1, dailyQuota: 1, retention: 1000 };
    const db = new ReportStore(c);
    const s = new PageSpeedService(c, db, { analyze: vi.fn().mockResolvedValue(normalizeResponse(fixture())) } as unknown as PageSpeedConnector);
    const report = await s.analyze({ owner: "a" }, "https://example.com", "mobile"); db.reserveApiAttempt(); db.close();
    const reopened = new ReportStore(c);
    try {
      const { delivery: _delivery, ...persisted } = report;
      expect(reopened.get("a", report.report_id)).toEqual(persisted);
      expect(() => reopened.reserve("a")).toThrow("connector_rate_limited");
      expect(() => reopened.reserveApiAttempt()).toThrow("daily_api_budget_exhausted");
      vi.useFakeTimers(); vi.advanceTimersByTime(2000); reopened.cleanup(); expect(reopened.get("a", report.report_id)).toBeUndefined();
    } finally { reopened.close(); rmSync(dir, { recursive: true }); }
  });
});
