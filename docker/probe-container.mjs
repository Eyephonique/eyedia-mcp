// Run via docker exec stdin from /app; all provider requests are prevented by --network none.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const base = "http://127.0.0.1:3000";
let bearer = "container-test-owner";
const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { fetch: (url, init) => {
  const headers = new Headers(init?.headers); headers.set("authorization", `Bearer ${bearer}`);
  return fetch(url, { ...init, headers });
} });
const client = new Client({ name: "container-test", version: "1" });
const health = await (await fetch(`${base}/health`)).json();
assert.equal(health.status, "ok");
await client.connect(transport);
try {
  assert.equal((await client.listTools()).tools.length, 4);
  const shortcut = await (await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json();
  assert.equal(shortcut.result.tools.length, 4);
  assert.equal((await client.listResources()).resources.length, 1);
  assert.equal((await client.listResourceTemplates()).resourceTemplates.length, 3);
  assert.equal((await client.listPrompts()).prompts.length, 1);
  await client.readResource({ uri: "pagespeed://metrics" });
  await client.getPrompt({ name: "website_performance_audit", arguments: { url: "https://example.com/public" } });
  const result = await client.callTool({ name: "check_website_performance", arguments: { url: "https://example.com/public" } });
  assert.ok(!result.isError); assert.equal(result.structuredContent.cached, true);
  assert.equal(result.structuredContent.delivery.new_measurement, false);
  const report = result.structuredContent;
  await client.readResource({ uri: report.resource_uri });
  await client.readResource({ uri: `pagespeed://latest/${report.url_key}/mobile` });
  await client.readResource({ uri: `pagespeed://history/${report.url_key}/mobile` });
  bearer = "container-test-other-owner";
  await assert.rejects(client.readResource({ uri: report.resource_uri }), /Report unavailable/);
  bearer = "container-test-owner";
  const blocked = await client.callTool({ name: "check_llms_txt", arguments: { url: "http://127.0.0.1" } });
  assert.match(blocked.content[0].text, /unreachable/);
  const card = await (await fetch(`${base}/.well-known/agent-card.json`)).json();
  assert.equal(card.skills.length, 3);
  const a2a = await (await fetch(`${base}/a2a`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "SendMessage", params: { message: { parts: [{ structuredData: { skill: "check_llms_txt", url: "http://127.0.0.1" } }] } } }) })).json();
  assert.equal(a2a.result.status.state, "TASK_STATE_COMPLETED");
  assert.match(a2a.result.artifacts[0].parts[0].text, /unreachable/);
  for (const endpoint of ["/mcp", "/a2a"]) {
    const oversized = await fetch(`${base}${endpoint}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ padding: "x".repeat(102400) }) });
    assert.equal(oversized.status, 413);
  }
  const db = new DatabaseSync(process.env.PAGESPEED_STORE_PATH, { readOnly: true });
  const owner = createHash("sha256").update("container-test-owner").digest("hex");
  assert.equal(db.prepare("SELECT count(*) AS n FROM pagespeed_reports").get().n, 1);
  assert.equal(db.prepare("SELECT count FROM pagespeed_rate_limits WHERE owner_id = ?").get(owner).count, 1);
  assert.equal(db.prepare("SELECT count FROM pagespeed_daily_quota").get().count, 1);
  db.close();
  assert.notEqual(process.getuid(), 0);
  console.log(JSON.stringify({ status: "passed", report_id: report.report_id, uid: process.getuid(), checks: ["health", "initialize", "tools", "resources", "templates", "prompt", "cached-report", "owner-isolation", "ssrf", "a2a", "request-limits", "persisted-report-and-quotas"] }));
} finally { await client.close(); }
