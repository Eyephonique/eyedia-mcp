import { it, expect, vi } from "vitest";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { PageSpeedService } from "./service.js";
import { PageSpeedConnector, normalizeResponse } from "../connectors/pagespeed.js";
import { config, fixture } from "./fixture.test-helper.js";

it("HTTP uses current verified Bearer owner even when reusing another owner's MCP session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "eyedia-http-")), path = join(dir, "reports.sqlite");
  const apiKeyA = "http-test-owner-a", apiKeyB = "http-test-owner-b";
  const owner = createHash("sha256").update(apiKeyA).digest("hex");
  const service = new PageSpeedService({ ...config(), storePath: path }, undefined, { analyze: vi.fn().mockResolvedValue(normalizeResponse(fixture())) } as unknown as PageSpeedConnector);
  const report = await service.analyze({ owner }, "https://example.com/public", "mobile"); service.store.close();
  // Child has no real Google key; every successful tool request must hit the pre-seeded cache.
  const port = 40000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["--import", "tsx/esm", "src/index.ts"], { env: { ...process.env, MODE: "http", PORT: String(port), API_KEYS: `${apiKeyA},${apiKeyB}`, PAGESPEED_ENABLED: "true", PAGESPEED_API_KEY: config().apiKey, PAGESPEED_STORE_PATH: path }, stdio: ["ignore", "pipe", "pipe"] });
  let logs = "", errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const client = new Client({ name: "claude-ai", version: "test" });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`HTTP startup timeout: ${errors}`)), 8000);
      child.once("exit", code => { clearTimeout(timer); reject(new Error(`HTTP server exited: ${code} ${errors}`)); });
      child.stdout.on("data", chunk => { logs += chunk; if (logs.includes("HTTP server running")) { clearTimeout(timer); resolve(); } });
    });
    // The existing 100 KiB Express limit is explicit for both public entry points.
    for (const endpoint of ["/mcp", "/a2a"]) {
      const oversized = await fetch(`http://localhost:${port}${endpoint}`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ padding: "x".repeat(100 * 1024) }),
      });
      expect(oversized.status).toBe(413);
    }
    let bearer = apiKeyA;
    const transport = new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`), { fetch: async (url, init) => {
      const headers = new Headers(init?.headers); if (bearer) headers.set("Authorization", `Bearer ${bearer}`); else headers.delete("Authorization");
      return fetch(url, { ...init, headers });
    } });
    await client.connect(transport);
    expect((await client.listTools()).tools.some(t => t.name === "check_website_performance")).toBe(true);
    const cached = await client.callTool({ name: "check_website_performance", arguments: { url: report.url } });
    expect(cached.isError).not.toBe(true); expect(cached.structuredContent).toMatchObject({ cached: true, report_id: report.report_id });
    expect((await client.readResource({ uri: report.resource_uri })).contents).toHaveLength(1);
    bearer = apiKeyB;
    await expect(client.readResource({ uri: report.resource_uri })).rejects.toThrow("Report unavailable");
    bearer = "";
    await expect(client.readResource({ uri: report.resource_uri })).rejects.toThrow("Report unavailable");
    const denied = await client.callTool({ name: "check_website_performance", arguments: { url: report.url, force_refresh: true } });
    expect(denied.isError).toBe(true); expect(JSON.stringify(denied)).toContain("authentication_required");
    bearer = apiKeyA;
    expect((await client.listResourceTemplates()).resourceTemplates).toHaveLength(3);
    await client.getPrompt({ name: "website_performance_audit", arguments: { url: report.url } });
    const card = await (await fetch(`http://localhost:${port}/.well-known/agent-card.json`)).json();
    expect(card.skills.map((s: { id: string }) => s.id)).toEqual(["check_ard", "check_llms_txt", "check_ai_readiness"]);
    expect(logs).not.toContain(config().apiKey); expect(logs).not.toContain("connector_api_success");
    expect(logs).toContain("connector_cache_hit");
  } finally {
    await client.close().catch(() => {});
    child.kill("SIGTERM"); await new Promise<void>(resolve => { if (child.exitCode != null || child.signalCode) resolve(); else child.once("exit", () => resolve()); });
    expect(child.exitCode).toBe(0);
    expect(child.signalCode).toBeNull();
    rmSync(dir, { recursive: true });
  }
}, 15000);
