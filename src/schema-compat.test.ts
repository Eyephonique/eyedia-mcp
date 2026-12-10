import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { createServer, getToolDefinitions } from "./server.js";
import { normalizeResponse } from "./connectors/pagespeed.js";
import { analysisResultSchema } from "./pagespeed/model.js";
import { performanceInputSchema } from "./pagespeed/mcp.js";
import { fixture } from "./pagespeed/fixture.test-helper.js";

// Captured from the installed Zod 3.25.76 before updating dependencies.
const baseline = JSON.parse(readFileSync(new URL("./fixtures/mcp-zod3-contract.json", import.meta.url), "utf8"));
// Compare semantic schema structure, resolving local refs and trivial string-key constraints.
function canonical(node: any, root = node): any {
  if (Array.isArray(node)) return node.map(v => canonical(v, root));
  if (!node || typeof node !== "object") return node;
  if (node.$ref) {
    const target = node.$ref.slice(2).split("/").reduce((v: any, key: string) => v[key], root);
    return canonical(target, root);
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema" || value === undefined || (key === "propertyNames" && JSON.stringify(value) === '{"type":"string"}')) continue;
    // These delivery branches have disjoint kind constants/enums, so oneOf and anyOf agree.
    const normalizedKey = key === "oneOf" && (value as any[]).every(v => v.properties?.kind && v.required?.includes("kind")) ? "anyOf" : key;
    result[normalizedKey] = key === "required" ? [...value as string[]].sort() : canonical(value, root);
  }
  return result;
}
function schemas(tool: any) {
  return { name: tool.name, inputSchema: canonical(tool.inputSchema), ...(tool.outputSchema ? { outputSchema: canonical(tool.outputSchema) } : {}) };
}

it("preserves Zod 3 discovery contracts on both MCP paths, prompt arguments and templates", async () => {
  const server = createServer();
  const client = new Client({ name: "gateway-contract-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  try {
    expect(getToolDefinitions().map(schemas)).toEqual(baseline.stateless.map(schemas));
    expect((await client.listTools()).tools.map(schemas)).toEqual(baseline.session.map(schemas));
    expect((await client.listPrompts()).prompts).toEqual(baseline.prompts);
    expect((await client.listResourceTemplates()).resourceTemplates).toEqual(baseline.templates);
    const prompt = await client.getPrompt({ name: "website_performance_audit", arguments: { url: "https://example.com" } });
    expect(JSON.stringify(prompt.messages)).toContain('strategy');
    await expect(client.getPrompt({ name: "website_performance_audit", arguments: { url: "https://example.com", language: "x".repeat(41) } })).rejects.toThrow();
  } finally { await client.close(); await server.close(); }
});

it("retains defaults, optional fields, nullability and unknown-key stripping", () => {
  expect(performanceInputSchema.parse({ url: "https://example.com", extra: "ignored" })).toEqual({ url: "https://example.com", strategy: "mobile", force_refresh: false });
  for (const input of [{}, { url: "x", strategy: null }, { url: "x", strategy: "tablet" }, { url: "x", force_refresh: "true" }]) {
    expect(performanceInputSchema.safeParse(input).success).toBe(false);
  }
  const normalized = normalizeResponse(fixture());
  const report = { ...normalized, status: "success", report_id: "12345678-1234-1234-1234-123456789abc", url: "https://example.com", url_key: "key", strategy: "mobile", source: "google_pagespeed_insights", analyzed_at: "now", expires_at: "later", cached: false, resource_uri: "pagespeed://reports/id", delivery: { kind: "new_measurement", new_measurement: true } };
  const { measurement_at: _unused, ...oldReport } = report;
  expect(analysisResultSchema.parse(oldReport).measurement_at).toBeNull();
  expect(analysisResultSchema.safeParse({ ...report, delivery: { kind: "cache_hit", new_measurement: true } }).success).toBe(false);

  // Model a standards-based gateway's JSON Schema validation; no external Gateway called.
  const ajv = new Ajv({ strict: false }); addFormats(ajv);
  for (const tools of [baseline.stateless, getToolDefinitions()]) {
    const output = tools.find((t: any) => t.name === "check_website_performance")!.outputSchema;
    const validate = ajv.compile(output);
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(oldReport), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...report, scores: { ...report.scores, performance: -1 } })).toBe(false);
    expect(validate({ ...report, delivery: { kind: "cache_hit", new_measurement: true } })).toBe(false);
  }
});
