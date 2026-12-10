// Run via docker exec stdin. Local-only HTTP; provider access prevented by --network none.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const base = "http://127.0.0.1:3000";
const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
const gateway = "container-correlation-gateway";
const captures = [];
async function capturedFetch(url, init, key, trace) {
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${key}`);
  headers.set("traceparent", trace);
  headers.set("tracestate", "vendor=synthetic-secret-never-log");
  headers.set("baggage", "secret=synthetic-secret-never-log");
  const response = await fetch(url, { ...init, headers });
  const parent = response.headers.get("traceparent");
  captures.push({ method: init?.body ? JSON.parse(init.body).method : init?.method,
    request: { traceparent: trace, authorization: "[REDACTED]", tracestate: "[ignored]", baggage: "[ignored]",
      accept: headers.get("accept"), content_type: headers.get("content-type"), mcp_session_id: headers.get("mcp-session-id"), mcp_protocol_version: headers.get("mcp-protocol-version") },
    response: { status: response.status, traceparent: parent, content_type: response.headers.get("content-type"), mcp_session_id: response.headers.get("mcp-session-id") },
    principal: key === gateway ? "gateway" : "direct" });
  return response;
}
const incoming = () => `00-${traceId}-${randomBytes(8).toString("hex")}-01`;
const client = new Client({ name: "container-correlation", version: "1" });
const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
  fetch: (url, init) => capturedFetch(url, init, gateway, incoming()),
});
try {
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length, 4);
  await client.listResources();
  await client.listResourceTemplates();
  await client.listPrompts();
  await client.readResource({ uri: "pagespeed://metrics" });
  await client.getPrompt({ name: "website_performance_audit", arguments: { url: "https://example.com/public" } });
  const blocked = await client.callTool({ name: "check_llms_txt", arguments: { url: "http://127.0.0.1" } });
  assert.match(blocked.content[0].text, /unreachable/);
} finally { await client.close(); }
const direct = new Client({ name: "container-direct", version: "1" });
const directTransport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
  fetch: (url, init) => capturedFetch(url, init, "container-test-owner", incoming()),
});
try {
  await direct.connect(directTransport);
  const report = await direct.callTool({ name: "check_website_performance", arguments: { url: "https://example.com/public" } });
  assert.equal(report.structuredContent.cached, true);
  await direct.readResource({ uri: report.structuredContent.resource_uri });
} finally { await direct.close(); }
const parallelIds = ["1".repeat(32), "2".repeat(32)];
await Promise.all(parallelIds.map(id => capturedFetch(`${base}/mcp`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
}, gateway, `00-${id}-${randomBytes(8).toString("hex")}-00`).then(r => r.text())));
const a2a = await capturedFetch(`${base}/a2a`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "SendMessage", params: { message: { parts: [{ structuredData: { skill: "check_llms_txt", url: "http://127.0.0.1" } }] } } }),
}, gateway, incoming());
assert.equal((await a2a.json()).result.status.state, "TASK_STATE_COMPLETED");
for (const capture of captures) {
  assert.match(capture.response.traceparent, /^00-[a-f0-9]{32}-[a-f0-9]{16}-00$/);
  if (capture.principal === "gateway") assert.equal(capture.response.traceparent.slice(3, 35), capture.request.traceparent.slice(3, 35));
  else assert.notEqual(capture.response.traceparent.slice(3, 35), capture.request.traceparent.slice(3, 35));
  assert.notEqual(capture.response.traceparent.slice(36, 52), capture.request.traceparent.slice(36, 52));
}
assert.notEqual(process.getuid(), 0);
console.log(JSON.stringify({ status: "passed", trace_id: traceId, parallel_trace_ids: parallelIds, uid: process.getuid(), captures }));
