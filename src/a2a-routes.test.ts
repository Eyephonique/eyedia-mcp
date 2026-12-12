import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Express, Request, Response, NextFunction } from "express";
import { tryFetch } from "./ssrf.js";

const captured = vi.hoisted(() => ({ app: undefined as Express | undefined, listenCalls: 0 }));
vi.mock("express", async importOriginal => {
  const original = await importOriginal<{ default: typeof import("express") }>();
  const factory = Object.assign(() => {
    const app = original.default();
    // Exercise real registered route chains without opening a listening socket.
    app.listen = vi.fn(() => { captured.listenCalls++; }) as unknown as Express["listen"];
    captured.app = app;
    return app;
  }, original.default);
  return { ...original, default: factory };
});
vi.mock("./ssrf.js", () => ({ tryFetch: vi.fn() }));
vi.mock("./server.js", () => ({ createServer: vi.fn(), getToolDefinitions: () => [] }));
vi.mock("./monitoring.js", () => ({
  mcpRequestLogger: vi.fn(), setSessionClientInfo: vi.fn(), deleteSession: vi.fn(), touchSession: vi.fn(),
}));

beforeAll(async () => {
  vi.useFakeTimers();
  vi.stubEnv("MODE", "http");
  // Synthetic test-only credentials, never used against a real endpoint.
  vi.stubEnv("API_KEYS", "synthetic-a2a-test-credential");
  vi.mocked(tryFetch).mockResolvedValue({ ok: true, status: 200, text: "# Synthetic site" });
  await import("./index.js");
});
afterAll(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); });

async function route(path: string, method: "get" | "post", body: unknown, authorization?: string) {
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: Function }[] } };
  const app = captured.app! as unknown as { router: { stack: Layer[] } };
  const layer = app.router.stack.find(l => l.route?.path === path && l.route.methods[method]);
  expect(layer, `${method} ${path} must be registered`).toBeDefined();
  const req = {
    body, headers: authorization ? { authorization } : {},
    ip: "synthetic-client", socket: {},
  } as unknown as Request;
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  for (const entry of layer!.route!.stack) {
    const next = vi.fn();
    await entry.handle(req, res as unknown as Response, next as NextFunction);
    if (!next.mock.calls.length) break;
  }
  return { body: res.json.mock.calls[0]?.[0], status: res.status.mock.calls[0]?.[0] ?? 200, req };
}
const request = (method: string) => ({
  jsonrpc: "2.0", id: 1, method,
  params: { message: {
    kind: "message", role: "user", messageId: "synthetic-route-message",
    parts: [{ kind: "text", text: "Run an AI readiness audit of https://example.com" }],
  } },
});

describe("registered A2A routes and authentication", () => {
  it("serves the 0.3 card publicly from the actual discovery route", async () => {
    const card = await route("/.well-known/agent-card.json", "get", undefined);
    expect(card.status).toBe(200);
    expect(card.body.protocolVersion).toBe("0.3.0");
    expect(card.body.skills.every((s: { examples: string[] }) => s.examples.length > 0)).toBe(true);
    expect(vi.isMockFunction(captured.app!.listen)).toBe(true);
    expect(captured.listenCalls).toBe(1);
  });

  it.each(["message/send", "tasks/send", "SendMessage", "tasks/get"])("rejects invalid credentials for %s before execution", async method => {
    vi.mocked(tryFetch).mockClear();
    const result = await route("/a2a", "post", request(method), "Bearer synthetic-invalid-credential");
    expect(result.status).toBe(401);
    expect(tryFetch).not.toHaveBeenCalled();
  });

  it("retains the shared public quota across canonical and legacy methods", async () => {
    for (const method of ["message/send", "tasks/send", "SendMessage"]) {
      expect((await route("/a2a", "post", request(method))).status).toBe(200);
    }
    vi.mocked(tryFetch).mockClear();
    expect((await route("/a2a", "post", request("message/send"))).status).toBe(429);
    expect(tryFetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_001);
    expect((await route("/a2a", "post", request("message/send"))).status).toBe(200);
  });

  it("keeps authenticated execution and the hourly quota", async () => {
    const first = await route("/a2a", "post", request("message/send"), "Bearer synthetic-a2a-test-credential");
    const get = await route("/a2a", "post", {
      jsonrpc: "2.0", id: 2, method: "tasks/get", params: { id: first.body.result.id },
    }, "Bearer synthetic-a2a-test-credential");
    expect(get.body.result).toEqual(first.body.result);
    for (let i = 0; i < 58; i++) {
      const result = await route("/a2a", "post", request("message/send"), "Bearer synthetic-a2a-test-credential");
      expect(result.status).toBe(200);
      expect(result.req.eyediaAuthVerified).toBe(true);
      expect(result.body.result.status.state).toBe("completed");
    }
    vi.mocked(tryFetch).mockClear();
    const denied = await route("/a2a", "post", request("message/send"), "Bearer synthetic-a2a-test-credential");
    expect(denied.status).toBe(429);
    expect(tryFetch).not.toHaveBeenCalled();
  });

  it("preserves public MCP tools/list discovery", async () => {
    const result = await route("/mcp", "post", { jsonrpc: "2.0", id: "mcp-discovery", method: "tools/list" });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ jsonrpc: "2.0", id: "mcp-discovery", result: { tools: [] } });
  });

  it("rejects oversized public initialize metadata before constructing an MCP server", async () => {
    const { createServer } = await import("./server.js");
    vi.mocked(createServer).mockClear();
    const result = await route("/mcp", "post", {
      jsonrpc: "2.0", id: "bounded-initialize", method: "initialize",
      params: { clientInfo: { name: "synthetic", version: "1", icons: Array(4096).fill(null) } },
    });
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ jsonrpc: "2.0", id: "bounded-initialize", error: { code: -32602 } });
    expect(createServer).not.toHaveBeenCalled();
    expect(tryFetch).not.toHaveBeenCalled();
  });
});
