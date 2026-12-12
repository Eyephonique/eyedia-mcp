/**
 * Tests for MCP Event Classification
 *
 * Verifies that JSON-RPC methods are mapped to the correct event_type.
 * Covers: MCP lifecycle, discovery, execution, A2A methods, unknown methods,
 * test event flagging, and the original bug (notifications/initialized → mcp_tool_call).
 *
 * Run: npx vitest run src/monitoring.test.ts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { deleteSession, mcpRequestLogger } from "./monitoring.js";
import type { Request, Response, NextFunction } from "express";

// ─── Helpers ──────────────────────────────────────────────────────────────

let capturedEvents: Array<Record<string, unknown>> = [];

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    method: "POST",
    path: "/mcp",
    body: {},
    headers: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response {
  // Express inherits these header APIs from ServerResponse. No socket is connected.
  const res = new ServerResponse(new IncomingMessage(new Socket()));
  // Keep native header/status behavior; replace only transport completion.
  res.end = vi.fn(function (this: ServerResponse) { return this; }) as typeof res.end;
  return res as unknown as Response;
}

function runMiddleware(req: Request, res: Response): Record<string, unknown> {
  const next: NextFunction = vi.fn();
  mcpRequestLogger(req, res, next);
  // Trigger the wrapped res.end()
  res.end();
  // Return the last captured event
  return capturedEvents[capturedEvents.length - 1];
}

beforeEach(() => {
  capturedEvents = [];
  vi.spyOn(console, "log").mockImplementation((json: string) => {
    try {
      capturedEvents.push(JSON.parse(json));
    } catch {}
  });
});

afterEach(() => { vi.restoreAllMocks(); });

// ─── MCP Method Classification ──────────────────────────────────────────

describe("MCP method → event_type classification", () => {
  const cases: Array<[string, string]> = [
    ["initialize", "mcp_initialize"],
    ["notifications/initialized", "mcp_notification"],
    ["ping", "mcp_ping"],
    ["tools/list", "mcp_tools_list"],
    ["tools/call", "mcp_tool_call"],
    ["resources/list", "mcp_resources_list"],
    ["resources/read", "mcp_resources_read"],
    ["prompts/list", "mcp_prompts_list"],
    ["prompts/get", "mcp_prompts_get"],
  ];

  it.each(cases)('method "%s" → event_type "%s"', (method, expectedType) => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method, id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe(expectedType);
    expect(event.mcp_method).toBe(method);
  });
});

// ─── Original Bug: notifications/initialized ─────────────────────────────

describe("Bug fix: notifications/initialized must NOT be mcp_tool_call", () => {
  it("classifies notifications/initialized as mcp_notification", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "notifications/initialized", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("mcp_notification");
    expect(event.event_type).not.toBe("mcp_tool_call");
  });
});

// ─── Unknown MCP Methods ────────────────────────────────────────────────

describe("Unknown MCP methods", () => {
  it('classifies unknown method as "mcp_unknown_method"', () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "some/future/method", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("mcp_unknown_method");
    expect(event.mcp_method).toBe("some/future/method");
  });

  it("does NOT fall back to mcp_tool_call for unknown methods", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "notifications/cancelled", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).not.toBe("mcp_tool_call");
  });
});

// ─── tools/call with tool_name extraction ──────────────────────────────

describe("tools/call extracts tool_name", () => {
  it("captures tool_name from params.name", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: {
        jsonrpc: "2.0",
        method: "tools/call",
        id: 1,
        params: { name: "check_ai_readiness", arguments: { url: "https://example.com" } },
      },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("mcp_tool_call");
    expect(event.tool_name).toBe("check_ai_readiness");
  });

  it("tool_name is undefined for non-tool methods", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "tools/list", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.tool_name).toBeUndefined();
  });
});

// ─── A2A Method Classification ──────────────────────────────────────────

describe("A2A method → event_type classification", () => {
  const cases: Array<[string, string]> = [
    ["SendMessage", "a2a_send_message"],
    ["GetTask", "a2a_get_task"],
    ["CancelTask", "a2a_cancel_task"],
  ];

  it.each(cases)('method "%s" → event_type "%s"', (method, expectedType) => {
    const req = makeReq({
      path: "/a2a",
      method: "POST",
      body: { jsonrpc: "2.0", method, id: 1, params: {} },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe(expectedType);
    expect(event.source).toBe("a2a");
    expect(event.a2a_method).toBe(method);
  });

  it("unknown A2A method → a2a_unknown_method", () => {
    const req = makeReq({
      path: "/a2a",
      method: "POST",
      body: { jsonrpc: "2.0", method: "StreamMessage", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("a2a_unknown_method");
    expect(event.source).toBe("a2a");
  });
});

// ─── A2A does NOT produce mcp_tool_call ─────────────────────────────────

describe("A2A methods must NOT be classified as MCP events", () => {
  it("SendMessage is not mcp_tool_call", () => {
    const req = makeReq({
      path: "/a2a",
      method: "POST",
      body: {
        jsonrpc: "2.0",
        method: "SendMessage",
        id: 1,
        params: {
          message: {
            role: "user",
            parts: [{ text: "Check https://example.com" }],
          },
        },
      },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).not.toMatch(/^mcp_/);
  });
});

// ─── Discovery Endpoints ──────────────────────────────────────────────

describe("Discovery endpoint classification", () => {
  it("MCP server card → mcp_discovery", () => {
    const req = makeReq({
      path: "/.well-known/mcp-server-card.json",
      method: "GET",
      body: undefined,
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("mcp_discovery");
    expect(event.source).toBe("mcp");
  });

  it("mcp.json → mcp_discovery", () => {
    const req = makeReq({
      path: "/.well-known/mcp.json",
      method: "GET",
      body: undefined,
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("mcp_discovery");
  });

  it("A2A agent card → a2a_discovery", () => {
    const req = makeReq({
      path: "/.well-known/agent-card.json",
      method: "GET",
      body: undefined,
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("a2a_discovery");
    expect(event.source).toBe("a2a");
  });
});

// ─── SSE Connect ───────────────────────────────────────────────────────

describe("SSE endpoint", () => {
  it("GET /mcp → mcp_sse_connect", () => {
    const req = makeReq({
      path: "/mcp",
      method: "GET",
      body: undefined,
    });
    const event = runMiddleware(req, makeRes());
    expect(event.event_type).toBe("mcp_sse_connect");
  });
});

// ─── Health endpoint (no event) ─────────────────────────────────────────

describe("Health endpoint", () => {
  it("/health does not emit an event", () => {
    const req = makeReq({
      path: "/health",
      method: "GET",
      body: undefined,
    });
    runMiddleware(req, makeRes());
    expect(capturedEvents.length).toBe(0);
  });
});

// ─── Test Event Flagging ────────────────────────────────────────────────

describe("Test event detection via X-Eyedia-Test header", () => {
  it("sets is_test=true when header present", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "tools/call", id: 1, params: { name: "check_ard" } },
      headers: { "x-eyedia-test": "true" },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.is_test).toBe(true);
  });

  it("is_test is undefined when header absent", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "tools/call", id: 1, params: { name: "check_ard" } },
      headers: {},
    });
    const event = runMiddleware(req, makeRes());
    expect(event.is_test).toBeUndefined();
  });
});

// ─── Schema Version ────────────────────────────────────────────────────

describe("Schema version", () => {
  it('emits schema_version "1.3" (introduced in 88fef3b)', () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "initialize", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.schema_version).toBe("1.3");
  });
});

// ─── Response headers and transport contract ───────────────────────────

describe("HTTP response header contract", () => {
  it("reads headers set after middleware installation and forwards end unchanged", () => {
    const req = makeReq({ body: { jsonrpc: "2.0", method: "tools/list", id: 1 } });
    const res = makeRes();
    const originalEnd = res.end;
    const next = vi.fn();
    expect(res.getHeader("mcp-session-id")).toBeUndefined();
    mcpRequestLogger(req, res, next);
    // Node header names are case-insensitive; preserve that behavior in the fixture.
    expect(res.setHeader("McP-SeSsIoN-Id", "synthetic-response-session")).toBe(res);
    const callback = vi.fn();
    expect(res.end("synthetic-response-body", "utf8", callback)).toBe(res);
    expect(next).toHaveBeenCalledOnce();
    expect(originalEnd).toHaveBeenCalledExactlyOnceWith("synthetic-response-body", "utf8", callback);
    expect((originalEnd as ReturnType<typeof vi.fn>).mock.contexts[0]).toBe(res);
    expect(capturedEvents).toHaveLength(1);
    expect(capturedEvents[0].mcp_session_id).toBe("synthetic-response-session");
  });

  it("prefers the incoming session header over an outgoing header", () => {
    const req = makeReq({
      body: { jsonrpc: "2.0", method: "tools/list", id: 1 },
      headers: { "mcp-session-id": "synthetic-request-session" },
    });
    const res = makeRes();
    res.setHeader("mcp-session-id", "synthetic-other-session");
    expect(runMiddleware(req, res).mcp_session_id).toBe("synthetic-request-session");
  });

  it("does not invent a session when neither side has a header", () => {
    const req = makeReq({ body: { jsonrpc: "2.0", method: "tools/list", id: 1 } });
    expect(runMiddleware(req, makeRes())).not.toHaveProperty("mcp_session_id");
  });

  it("retains initialize client information for a subsequent session request", () => {
    const sessionId = "synthetic-initialize-header-session";
    try {
      const req = makeReq({ body: {
        jsonrpc: "2.0", method: "initialize", id: 1,
        params: { clientInfo: { name: "synthetic-client", version: "1.0" }, protocolVersion: "2025-03-26" },
      } });
      const res = makeRes();
      res.setHeader("MCP-Session-ID", sessionId);
      expect(runMiddleware(req, res).mcp_client_name).toBe("synthetic-client");
      const followup = runMiddleware(makeReq({
        body: { jsonrpc: "2.0", method: "tools/list", id: 2 },
        headers: { "mcp-session-id": sessionId },
      }), makeRes());
      expect(followup.mcp_client_name).toBe("synthetic-client");
      expect(followup.attribution_source).toBe("session_lookup");
      expect(followup.mcp_protocol_version).toBe("2025-03-26");
    } finally {
      deleteSession(sessionId);
    }
  });
});

// ─── Error Classification ──────────────────────────────────────────────

describe("HTTP error classification", () => {
  it("401 → authentication error", () => {
    const res = makeRes();
    res.statusCode = 401;
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "tools/call", id: 1 },
    });
    const event = runMiddleware(req, res);
    expect(event.status).toBe("failure");
    expect(event.error_category).toBe("authentication");
  });

  it("429 → rate_limit error", () => {
    const res = makeRes();
    res.statusCode = 429;
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "tools/call", id: 1 },
    });
    const event = runMiddleware(req, res);
    expect(event.error_category).toBe("rate_limit");
  });

  it("200 → success, no error_category", () => {
    const req = makeReq({
      path: "/mcp",
      method: "POST",
      body: { jsonrpc: "2.0", method: "tools/list", id: 1 },
    });
    const event = runMiddleware(req, makeRes());
    expect(event.status).toBe("success");
    expect(event.error_category).toBeUndefined();
  });
});
