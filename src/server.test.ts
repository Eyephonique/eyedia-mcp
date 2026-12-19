import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, getToolDefinitions } from "./server.js";
import { tryFetch } from "./ssrf.js";

vi.mock("./ssrf.js", () => ({ tryFetch: vi.fn() }));
const fetchMock = vi.mocked(tryFetch);
const websiteTools = ["check_ard", "check_llms_txt", "check_ai_readiness"];
let client: Client;
let server: ReturnType<typeof createServer>;

beforeEach(async () => {
  fetchMock.mockReset();
  server = createServer();
  client = new Client({ name: "website-metadata-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
});
afterEach(async () => { await client.close(); await server.close(); });

it("exposes the same website metadata through both MCP discovery paths", async () => {
  const live = (await client.listTools()).tools;
  expect(live.map(t => t.name).sort()).toEqual(getToolDefinitions().map(t => t.name).sort());
  for (const name of websiteTools) {
    const registered = live.find(t => t.name === name)!;
    const stateless = getToolDefinitions().find(t => t.name === name)!;
    expect(registered.description).toBe(stateless.description);
    expect(registered.annotations).toEqual(stateless.annotations);
    expect(registered.inputSchema.properties).toEqual(stateless.inputSchema.properties);
    expect(registered.inputSchema.required).toEqual(["url"]);
    expect(registered.outputSchema).toBeUndefined();
  }
});

it("retrieves origin llms.txt, discards page details and credentials, and truncates text", async () => {
  const llmsBody = "# Example\n" + "x".repeat(3001);
  fetchMock.mockResolvedValue({ ok: true, status: 200, contentType: "text/plain; charset=utf-8", text: llmsBody });
  const result = await client.callTool({ name: "check_llms_txt", arguments: { url: "https://user:pass@example.com:8443/docs?q=ai#intro" } });
  expect(fetchMock.mock.calls).toEqual([["https://example.com:8443/llms.txt"]]);
  expect(result).toEqual({ content: [{ type: "text", text: `✅ llms.txt found: https://example.com:8443/llms.txt\n\n---\n${llmsBody.slice(0, 3000)}\n\n[truncated — full file at https://example.com:8443/llms.txt]` }] });
});

it("rejects HTML SPA fallbacks on /llms.txt in both check_llms_txt and check_ai_readiness", async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    contentType: "text/html; charset=utf-8",
    text: "<!doctype html><html><head><title>App</title></head><body># Not markdown</body></html>",
  });
  const llmsResult = await client.callTool({ name: "check_llms_txt", arguments: { url: "https://claude.ai" } });
  expect(JSON.stringify(llmsResult)).toContain("llms.txt not found (not valid llms.txt)");

  fetchMock.mockImplementation(async url => {
    if (url.endsWith("/robots.txt")) {
      return { ok: true, status: 200, contentType: "text/plain", text: "User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n" };
    }
    if (url.endsWith("/llms.txt") || url === "https://claude.ai") {
      return { ok: true, status: 200, contentType: "text/html; charset=utf-8", text: "<!doctype html><html><body>SPA</body></html>" };
    }
    return { ok: false, status: 404, text: "" };
  });
  const readiness = await client.callTool({ name: "check_ai_readiness", arguments: { url: "https://claude.ai" } });
  const text = JSON.stringify(readiness);
  expect(text).toContain("Score: 1/6");
  expect(text).toContain("❌ llms.txt: missing");
  expect(text).toContain("✅ robots.txt: present (allowed: OAI-SearchBot; blocked: GPTBot)");
});

it.each([404, 0])("reports fetch failure %s as text without changing the error contract", async status => {
  fetchMock.mockResolvedValue({ ok: false, status, text: "blocked or missing" });
  const result = await client.callTool({ name: "check_llms_txt", arguments: { url: "https://example.com" } });
  expect(result).toEqual({ content: [{ type: "text", text: `❌ llms.txt not found (${status || "unreachable"}): https://example.com/llms.txt` }] });
});

it("ARD prefers a fetched manifest even when malformed, and matches rel text outside head", async () => {
  fetchMock.mockImplementation(async url => ({ ok: true, status: 200, text: url.endsWith("ard.json") ? "invalid JSON" : url.endsWith("ai-catalog.json") ? '{"entries":[{"identifier":"urn:air:catalog"}]}' : '<body>rel="ard" rel=\'ai-catalog\'</body>' }));
  const result = await client.callTool({ name: "check_ard", arguments: { url: "https://example.com/page" } });
  expect(fetchMock.mock.calls).toEqual([["https://example.com/.well-known/ard.json"], ["https://example.com/.well-known/ai-catalog.json"], ["https://example.com"]]);
  expect(JSON.stringify(result)).toContain("Failed to parse JSON");
  expect(JSON.stringify(result)).toContain("✅ rel=");
  expect(JSON.stringify(result)).not.toContain("urn:air:catalog");
});

it("readiness score counts presence without parsing discovery JSON or JSON-LD", async () => {
  fetchMock.mockImplementation(async url => ({
    ok: true,
    status: 200,
    text: url === "https://example.com"
      ? '<body>application/ld+json rel="ard"</body>'
      : url.endsWith("/llms.txt")
        ? "# Example\n\nSummary"
        : "not valid discovery JSON",
  }));
  const result = await client.callTool({ name: "check_ai_readiness", arguments: { url: "https://example.com/page" } });
  expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual(["https://example.com/.well-known/ard.json", "https://example.com/.well-known/ai-catalog.json", "https://example.com/llms.txt", "https://example.com/robots.txt", "https://example.com"].sort());
  expect(JSON.stringify(result)).toContain("Score: 6/6");
  expect(result.structuredContent).toBeUndefined();
});

describe("existing URL schema compatibility", () => {
  it.each([undefined, "example.com"])("rejects missing or bare-domain URL %s before fetching", async url => {
    const result = await client.callTool({ name: "check_llms_txt", arguments: url ? { url } : {} });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("retains schema acceptance of other absolute schemes (fetch layer restricts protocols)", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 0, text: "Only http/https URLs are allowed" });
    const result = await client.callTool({ name: "check_llms_txt", arguments: { url: "ftp://example.com/page" } });
    expect(fetchMock).toHaveBeenCalledWith("ftp://example.com/llms.txt");
    expect(result.isError).not.toBe(true);
  });
});

it("bounds nested tool input collections before Zod validation, including ignored keys", async () => {
  const result = await client.callTool({ name: "check_llms_txt", arguments: { url: "https://example.com", ignored: Array(1000).fill(0) } });
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).toContain("maximum of 1000 elements");
  expect(fetchMock).not.toHaveBeenCalled();
});
