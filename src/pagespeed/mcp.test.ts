import dns from "node:dns";
import fetch, { Response } from "node-fetch";
import { it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, getToolDefinitions } from "../server.js";
import { PageSpeedService } from "./service.js";
import { PageSpeedConnector } from "../connectors/pagespeed.js";
import { config, fixture } from "./fixture.test-helper.js";
import { analysisResultSchema } from "./model.js";
import { pageSpeedContext } from "./context.js";

it("MCP handshake, discovery, tool, resource templates/read, prompt and owner isolation", async () => {
  const lookup = vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  const http = vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture())));
  const connector = new PageSpeedConnector(config(), http as typeof fetch);
  const analyze = vi.spyOn(connector, "analyze");
  const service = new PageSpeedService(config(), undefined, connector);
  const server = createServer({ owner: "tenant-a" }, () => service);
  const client = new Client({ name: "integration-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b); // initialize and notifications/initialized via SDK
  try {
    expect(client.getServerCapabilities()).toMatchObject({ tools: {}, resources: {}, prompts: {} });
    const tools = await client.listTools();
    expect(tools.tools.map(t => t.name)).toEqual(expect.arrayContaining(["check_ard", "check_llms_txt", "check_ai_readiness", "check_website_performance"]));
    const performance = tools.tools.find(t => t.name === "check_website_performance")!;
    expect(performance.outputSchema).toBeDefined();
    expect(performance.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: false });
    expect(getToolDefinitions().find(t => t.name === performance.name)?.inputSchema).toMatchObject({ required: ["url"] });
    const result = await client.callTool({ name: "check_website_performance", arguments: { url: "https://example.com/path" } });
    expect(result.isError).not.toBe(true);
    const report = analysisResultSchema.parse(result.structuredContent);
    expect(report.delivery.kind).toBe("new_measurement");
    expect(report.measurement_at).toBe(fixture().lighthouseResult.fetchTime);
    expect(report.strategy).toBe("mobile"); expect(report.report_id).toBeTruthy();
    expect(result.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: "resource_link", uri: report.resource_uri })]));
    const resources = await client.listResources(); expect(resources.resources.map(r => r.uri)).toEqual(["pagespeed://metrics"]);
    const templates = await client.listResourceTemplates(); expect(templates.resourceTemplates).toHaveLength(3);
    const read = await client.readResource({ uri: String(report.resource_uri) });
    expect(JSON.parse(String("text" in read.contents[0] ? read.contents[0].text : "")).report_id).toBe(report.report_id);
    expect(JSON.parse(String("text" in read.contents[0] ? read.contents[0].text : "")).delivery).toEqual({ kind: "stored_report", new_measurement: false });
    const cachedCall = await client.callTool({ name: "check_website_performance", arguments: { url: report.url } });
    expect(analysisResultSchema.parse(cachedCall.structuredContent).delivery).toEqual({ kind: "cache_hit", new_measurement: false });
    const latest = await client.readResource({ uri: `pagespeed://latest/${report.url_key}/mobile` });
    expect(JSON.parse(String("text" in latest.contents[0] ? latest.contents[0].text : "")).report_id).toBe(report.report_id);
    const history = await client.readResource({ uri: `pagespeed://history/${report.url_key}/mobile` });
    expect(JSON.parse(String("text" in history.contents[0] ? history.contents[0].text : "")).reports).toHaveLength(1);
    await client.readResource({ uri: "pagespeed://metrics" });
    await expect(client.readResource({ uri: "pagespeed://reports/00000000-0000-4000-8000-000000000000" })).rejects.toThrow("Report unavailable");
    await pageSpeedContext.run({ owner: "tenant-b" }, async () => {
      await expect(client.readResource({ uri: String(report.resource_uri) })).rejects.toThrow("Report unavailable");
      await expect(client.readResource({ uri: `pagespeed://history/${report.url_key}/mobile` })).rejects.toThrow("Report unavailable");
    });
    await pageSpeedContext.run({}, async () => {
      await expect(client.readResource({ uri: String(report.resource_uri) })).rejects.toThrow("Report unavailable");
      const denied = await client.callTool({ name: "check_website_performance", arguments: { url: "https://example.com", force_refresh: true } });
      expect(denied.isError).toBe(true); expect(JSON.stringify(denied)).toContain("authentication_required");
    });
    const prompts = await client.listPrompts(); expect(prompts.prompts[0].name).toBe("website_performance_audit");
    const prompt = await client.getPrompt({ name: "website_performance_audit", arguments: { url: "https://example.com/path", strategy: "both", include_history: "true", language: "de" } });
    expect(JSON.stringify(prompt.messages)).toContain("check_website_performance");
    expect(JSON.stringify(prompt.messages)).toContain("Prioritized Action Plan");
    const instructions = JSON.stringify(prompt.messages);
    expect(instructions).toContain("Count independent measurement runs, not tool invocations");
    expect(instructions).toContain("at least three comparable independent Lighthouse lab measurement runs");
    expect(instructions).toContain("measurement_at");
    expect(instructions).toContain("same provider measurement_at");
    expect(instructions).toContain("force_refresh=true only when authorized and budget permits");
    expect(instructions).toContain("actual unique verified n per strategy");
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledTimes(1); // reads and prompts never invoke Google
    expect(JSON.stringify(result)).not.toContain(config().apiKey);
  } finally { await client.close(); await server.close(); service.store.close(); connector.close(); lookup.mockRestore(); }
});
