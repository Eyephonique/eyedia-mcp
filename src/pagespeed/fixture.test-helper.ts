import { pageSpeedConfig } from "./config.js";
export const config = () => ({ ...pageSpeedConfig(), apiKey: "test-secret-never-return", storePath: ":memory:", retries: 0 });
export const fixture = () => ({
  lighthouseResult: { lighthouseVersion: "13.0.0", fetchTime: "2026-12-09T12:00:00.000Z", categories: { performance: { score: .85 }, accessibility: { score: .96 }, "best-practices": { score: 1 }, seo: { score: null } }, audits: {
    "largest-contentful-paint": { numericValue: 2400 }, "cumulative-layout-shift": { numericValue: 0 }, "first-contentful-paint": { numericValue: 1300 }, "total-blocking-time": { numericValue: 120 }, "speed-index": { numericValue: 2100 },
    "unused-javascript": { title: "Reduce unused JavaScript", score: .4, details: { type: "opportunity", overallSavingsMs: 350, overallSavingsBytes: 12000 } },
    "render-blocking-insight": { title: "Render blocking", score: 0, metricSavings: { LCP: 300 }, details: { type: "table" } },
  } },
});
