// Test fixture only. Run via stdin in an isolated container; never shipped in the image.
import { createHash } from "node:crypto";
import { pageSpeedConfig } from "./dist/pagespeed/config.js";
import { PageSpeedService } from "./dist/pagespeed/service.js";
import { normalizeResponse } from "./dist/connectors/pagespeed.js";
const config = pageSpeedConfig();
const owner = createHash("sha256").update("container-test-owner").digest("hex");
const fixture = { lighthouseResult: { fetchTime: new Date().toISOString(), lighthouseVersion: "container-test", categories: { performance: { score: 0.9 } }, audits: {} } };
const connector = {
  async analyze(_url, _strategy, reserve) { await reserve(); return normalizeResponse(fixture); },
  close() {},
};
const service = new PageSpeedService(config, undefined, connector);
const report = await service.analyze({ owner }, "https://example.com/public", "mobile");
await service.close();
console.log(JSON.stringify({ report_id: report.report_id }));
process.exit(0); // fixture process imports monitoring, whose maintenance interval stays referenced
