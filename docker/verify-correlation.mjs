// Operator test: creates/removes only uniquely named test containers and a test volume.
// Usage: node docker/verify-correlation.mjs [image] [output-directory]
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const image = process.argv[2] || "eyedia-mcp:correlation-20261210";
const output = process.argv[3] || "docs/correlation/2026-12-10";
mkdirSync(output, { recursive: true });
const name = `eyedia-correlation-test-${process.pid}`, volume = `${name}-data`;
function docker(args, input) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`docker ${args[0]}: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
const gateway = "container-correlation-gateway";
const security = ["--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--tmpfs", "/tmp:rw,noexec,nosuid,size=16777216"];
const mount = ["--mount", `type=volume,source=${volume},target=/app/data`];
const env = ["-e", `API_KEYS=container-test-owner,container-test-other-owner,${gateway}`, "-e", "PAGESPEED_API_KEY=container-test-provider", "-e", `TRACE_GATEWAY_KEY_SHA256=${createHash("sha256").update(gateway).digest("hex")}`];
try {
  docker(["volume", "create", "--label", "eyedia.test=correlation", volume]);
  docker(["run", "--rm", "-i", "--name", `${name}-seed`, ...security, ...mount, ...env, "--entrypoint", "node", image, "--input-type=module"], readFileSync(new URL("./seed-pagespeed.mjs", import.meta.url), "utf8"));
  docker(["run", "-d", "--name", name, ...security, ...mount, ...env, "--health-interval=1s", "--health-start-period=0s", image]);
  let healthy = false;
  for (let n = 0; n < 60; n++) {
    if (docker(["inspect", "--format", "{{.State.Health.Status}}", name]) === "healthy") { healthy = true; break; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(healthy, "healthcheck");
  const probe = JSON.parse(docker(["exec", "-i", name, "node", "--input-type=module"], readFileSync(new URL("./probe-correlation.mjs", import.meta.url), "utf8")).split("\n").at(-1));
  await new Promise(resolve => setTimeout(resolve, 100));
  docker(["stop", "--time", "25", name]);
  const state = JSON.parse(docker(["inspect", "--format", "{{json .State}}", name]));
  assert.equal(state.ExitCode, 0); assert.equal(state.OOMKilled, false);
  const logs = docker(["logs", name]);
  for (const secret of [gateway, "container-test-provider", "synthetic-secret-never-log"]) assert.ok(!logs.includes(secret));
  const events = logs.split("\n").flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const roots = events.filter(e => e.event_type === "trace_request");
  for (const capture of probe.captures) {
    const root = roots.find(e => e.span_id === capture.response.traceparent.slice(36, 52));
    assert.ok(root, `missing HTTP completion for ${capture.method}`);
    assert.equal(root.trace_id, capture.response.traceparent.slice(3, 35));
    assert.equal(root.parent_span_id, capture.principal === "gateway" ? capture.request.traceparent.slice(36, 52) : null);
  }
  for (const span of events.filter(e => e.event_type === "trace_span" && e.operation.startsWith("mcp."))) {
    const parent = roots.find(e => e.span_id === span.parent_span_id);
    assert.ok(parent, `missing MCP parent ${span.operation}`); assert.equal(span.trace_id, parent.trace_id); assert.equal(span.request_id, parent.request_id);
  }
  for (const id of probe.parallel_trace_ids) assert.ok(roots.some(e => e.trace_id === id));
  const exampleCapture = probe.captures.find(c => c.method === "tools/call" && c.principal === "gateway");
  const exampleRoot = roots.find(e => e.span_id === exampleCapture.response.traceparent.slice(36, 52));
  const example = events.filter(e => e.request_id === exampleRoot.request_id);
  assert.ok(example.some(e => e.operation === "website.fetch"));
  assert.ok(example.some(e => e.operation === "website.dns"));
  assert.ok(events.some(e => e.event_type === "connector_cache_hit"));
  assert.ok(!events.some(e => e.event_type === "connector_api_success" || e.event_type === "connector_api_error"));
  writeFileSync(`${output}/container-correlation.json`, JSON.stringify({ ...probe, health: "healthy", shutdown_exit: state.ExitCode, checks: ["trusted-gateway-parent", "direct-client-trace-restart", "parallel-traces", "mcp-method-spans", "a2a", "cached-pagespeed", "non-root", "read-only", "graceful-shutdown"] }, null, 2) + "\n");
  writeFileSync(`${output}/container-events.json`, JSON.stringify(events, null, 2) + "\n");
  writeFileSync(`${output}/example-trace.json`, JSON.stringify({ incoming_traceparent: exampleCapture.request.traceparent, response_traceparent: exampleCapture.response.traceparent, events: example }, null, 2) + "\n");
  console.log(JSON.stringify({ status: "passed", health: "healthy", shutdown_exit: 0, events: events.length, trace_example: exampleRoot.trace_id }));
} finally {
  for (const resource of [name, `${name}-seed`]) spawnSync("docker", ["rm", "-f", resource], { stdio: "ignore" });
  spawnSync("docker", ["volume", "rm", volume], { stdio: "ignore" });
}
