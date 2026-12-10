// Local operator test. Creates and removes only uniquely named test containers/volume.
// Usage: node docker/verify-container.mjs [image]
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const image = process.argv[2] || "eyedia-mcp:hardening-local";
const name = `eyedia-container-test-${process.pid}`;
const volume = `${name}-data`;
const env = ["-e", "API_KEYS=container-test-owner,container-test-other-owner", "-e", "PAGESPEED_API_KEY=container-test-provider"];
const security = ["--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--tmpfs", "/tmp:rw,noexec,nosuid,size=16777216"];
const mount = ["--mount", `type=volume,source=${volume},target=/app/data`];
const results = [];
function docker(args, input) {
  const p = spawnSync("docker", args, { input, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024 });
  if (p.status !== 0) throw new Error(`docker ${args[0]} failed: ${p.stderr || p.stdout}`);
  return p.stdout.trim();
}
function lastJson(output) { return JSON.parse(output.trim().split("\n").at(-1)); }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  docker(["volume", "create", "--label", "eyedia.test=container-hardening", volume]);
  const seed = lastJson(docker(["run", "--rm", "-i", "--name", `${name}-seed`, ...security, ...mount, ...env, "--entrypoint", "node", image, "--input-type=module"], readFileSync(new URL("./seed-pagespeed.mjs", import.meta.url), "utf8")));
  for (let cycle = 0; cycle < 2; cycle++) {
    docker(["run", "-d", "--name", name, ...security, ...mount, ...env, "--health-interval=1s", "--health-start-period=0s", image]);
    let healthy = false;
    for (let n = 0; n < 40; n++) {
      if (docker(["inspect", "--format", "{{.State.Health.Status}}", name]) === "healthy") { healthy = true; break; }
      await pause(500);
    }
    if (!healthy) throw new Error(JSON.stringify({ message: "container healthcheck did not become healthy", state: JSON.parse(docker(["inspect", "--format", "{{json .State}}", name])), logs: docker(["logs", name]) }));
    const probe = lastJson(docker(["exec", "-i", name, "node", "--input-type=module"], readFileSync(new URL("./probe-container.mjs", import.meta.url), "utf8")));
    assert.equal(probe.report_id, seed.report_id);
    const logs = docker(["logs", name]);
    assert.ok(!logs.includes('"event_type":"connector_api_success"'));
    assert.ok(!logs.includes('"event_type":"connector_api_error"'));
    docker(["stop", "--time", "25", name]);
    const state = JSON.parse(docker(["inspect", "--format", "{{json .State}}", name]));
    assert.equal(state.ExitCode, 0); assert.equal(state.OOMKilled, false);
    results.push({ cycle, ...probe, health: "healthy", shutdown_exit: state.ExitCode });
    docker(["rm", name]);
  }
  const transport = new StdioClientTransport({ command: "docker", args: ["run", "--rm", "-i", "--name", `${name}-stdio`, ...security, "--no-healthcheck", "-e", "MODE=stdio", image], stderr: "pipe" });
  const client = new Client({ name: "container-stdio-test", version: "1" });
  try {
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 4);
    assert.equal((await client.listResourceTemplates()).resourceTemplates.length, 3);
    assert.equal((await client.listPrompts()).prompts.length, 1);
    await client.readResource({ uri: "pagespeed://metrics" });
    const result = await client.callTool({ name: "check_llms_txt", arguments: { url: "http://127.0.0.1" } });
    assert.match(result.content[0].text, /unreachable/);
  } finally { await client.close(); await transport.close(); }
  results.push({ stdio: "passed" });
  writeFileSync(process.argv[3] || "docs/security/container-smoke-2026-12-09.json", JSON.stringify(results, null, 2) + "\n");
  console.log(JSON.stringify(results, null, 2));
} finally {
  // Only test resources created by this invocation; never touch application volumes.
  for (const resource of [name, `${name}-stdio`, `${name}-seed`]) spawnSync("docker", ["rm", "-f", resource], { stdio: "ignore" });
  spawnSync("docker", ["volume", "rm", volume], { stdio: "ignore" });
}
