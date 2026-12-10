import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { Request } from "express";
import { setTimeout as delay } from "node:timers/promises";
import { createTrace, currentTrace, parseTraceparent, runBackground, runWithTrace, singleHeader, traceparent, withSpan } from "./trace.js";
import { gatewayVerifier } from "./trace-http.js";
import { emitConnectorEvent } from "./monitoring.js";
import { traceTransport } from "./trace-transport.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
const remote = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("v00 validation and trust", () => {
  it("generates nonzero lowercase crypto IDs and distinct requests by default", () => {
    const a = createTrace("test", "internal"), b = createTrace("test", "internal");
    expect(a.traceId).toMatch(/^[a-f0-9]{32}$/); expect(a.spanId).toMatch(/^[a-f0-9]{16}$/);
    expect(a.traceId).not.toBe(b.traceId); expect(a.requestId).not.toBe(b.requestId); expect(Object.isFrozen(a)).toBe(true);
    expect(traceparent(a)).toMatch(/^00-[a-f0-9]{32}-[a-f0-9]{16}-00$/);
  });
  it("continues a trusted parent and clears external sampling/reserved bits locally", () => {
    const a = createTrace("test", "internal", remote, true);
    expect(a.traceId).toBe(remote.slice(3, 35)); expect(a.parentSpanId).toBe(remote.slice(36, 52)); expect(a.spanId).not.toBe(a.parentSpanId);
    expect(parseTraceparent(remote.replace(/01$/, "ff"))?.sampled).toBe(true);
    expect(parseTraceparent(remote.replace(/01$/, "fe"))?.sampled).toBe(false); expect(a.traceFlags).toBe("00");
  });
  it("ignores a valid untrusted parent", () => { expect(createTrace("test", "internal", remote).traceId).not.toBe(remote.slice(3,35)); });
  it.each([undefined, null, [], [remote], "", remote.toUpperCase(), remote + "-more", remote + "," + remote,
    remote.replace(/4bf92f3577b34da6a3ce929d0e0e4736/, "0".repeat(32)), remote.replace("00f067aa0ba902b7", "0".repeat(16)),
    remote.replace(/^00/, "01"), remote.replace(/^00/, "ff"), "x".repeat(10000), remote.replace(/01$/, "gg"), remote + "\n", " " + remote,
  ])("rejects malformed, ambiguous or unsupported header %#", value => { expect(parseTraceparent(value)).toBeUndefined(); expect(createTrace("test", "internal", value, true).parentSpanId).toBeUndefined(); });
  it("rejects duplicate raw header names case-insensitively and coalesced values", () => {
    expect(singleHeader({ traceparent: remote }, "traceparent", ["TraceParent", remote])).toBe(remote);
    expect(singleHeader({ traceparent: remote }, "traceparent", ["TraceParent", remote, "traceparent", remote])).toBeUndefined();
    expect(singleHeader({ traceparent: [remote] }, "traceparent")).toBeUndefined();
    expect(parseTraceparent(singleHeader({ traceparent: remote + ", " + remote }, "traceparent"))).toBeUndefined();
  });
  it("requires a dedicated configured digest AND a valid Bearer credential", () => {
    const key = "synthetic-gateway-key", digest = createHash("sha256").update(key).digest("hex");
    const req = (auth: string, extra = {}) => ({ headers: { authorization: auth }, rawHeaders: ["authorization", auth], ...extra }) as Request;
    expect(gatewayVerifier(new Set([key]))(req(`Bearer ${key}`))).toBe(false);
    expect(gatewayVerifier(new Set(), digest)(req(`Bearer ${key}`))).toBe(false);
    expect(gatewayVerifier(new Set([key]), digest)(req(`Bearer ${key}`))).toBe(true);
    expect(gatewayVerifier(new Set([key]), digest)(req("Bearer other"))).toBe(false);
    expect(gatewayVerifier(new Set([key]), "invalid")(req(`Bearer ${key}`))).toBe(false);
    expect(gatewayVerifier(new Set([key]), digest)(req(`Bearer ${key}`, { rawHeaders: ["authorization", `Bearer ${key}`, "Authorization", `Bearer ${key}`] }))).toBe(false);
  });
});
describe("async isolation and lifecycle", () => {
  it("keeps concurrent promises isolated and restores parent after child completion", async () => {
    vi.spyOn(console,"log").mockImplementation(() => {});
    const roots = Array.from({length: 24}, () => createTrace("parallel", "internal"));
    await Promise.all(roots.map((root, n) => runWithTrace(root, async () => {
      await withSpan("child", async () => { const child = currentTrace()!; await delay(n % 3); expect(currentTrace()).toBe(child); expect(child.parentSpanId).toBe(root.spanId); expect(child.traceId).toBe(root.traceId); });
      expect(currentTrace()).toBe(root);
    })));
    expect(currentTrace()).toBeUndefined();
  });
  it("restores context after sync errors, rejection and timeout", async () => {
    const log=vi.spyOn(console,"log").mockImplementation(() => {});
    const root=createTrace("failure", "internal");
    await runWithTrace(root, async () => {
      expect(() => withSpan("sync", () => { throw new Error("secret"); })).toThrow();
      await expect(withSpan("timeout", async () => { await delay(1); throw new DOMException("secret", "TimeoutError"); })).rejects.toThrow();
      expect(currentTrace()).toBe(root);
    });
    expect(currentTrace()).toBeUndefined();
    expect(log.mock.calls.map(c=>JSON.parse(String(c[0])).status)).toEqual(["failure","timeout"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
  });
  it("explicit background operations receive a new trace", () => {
    const log = vi.spyOn(console,"log").mockImplementation(() => {});
    const root=createTrace("request", "internal");
    runWithTrace(root, () => runBackground("cleanup", () => { expect(currentTrace()?.traceId).not.toBe(root.traceId); expect(currentTrace()?.transport).toBe("internal"); }));
    const event = JSON.parse(String(log.mock.calls[0][0]));
    expect(event.parent_span_id).toBeNull(); expect(event.event_type).toBe("trace_request");
    expect(currentTrace()).toBeUndefined();
  });
  it("allowlists connector fields and prevents identity overrides and payload leaks", () => {
    const log=vi.spyOn(console,"log").mockImplementation(() => {}), root=createTrace("safe", "internal");
    runWithTrace(root, () => emitConnectorEvent("connector_called", {owner:"synthetic-owner"}, {trace_id:"spoof",url:"https://secret",authorization:"Bearer secret",arguments:{secret:true},result:"secret",strategy:"mobile",duration_ms:3}));
    const event=JSON.parse(String(log.mock.calls[0][0]));
    expect(event.trace_id).toBe(root.traceId); expect(event.request_id).toBe(root.requestId); expect(event.event_id).toBeDefined();
    expect(event.duration_ms).toBe(3); expect(JSON.stringify(event)).not.toMatch(/secret|synthetic-owner|spoof/);
  });
  it("bounds unresponded transport scopes and clears them on cancellation/close", async () => {
    vi.useFakeTimers(); const log=vi.spyOn(console,"error").mockImplementation(() => {});
    const inner:Transport={ start:async()=>{},send:async()=>{},close:async()=>{inner.onclose?.();} };
    const transport=traceTransport(inner,"stdio"); transport.onmessage=()=>{};await transport.start();
    inner.onmessage?.({jsonrpc:"2.0",id:1,method:"tools/list"});
    await vi.advanceTimersByTimeAsync(900000);
    inner.onmessage?.({jsonrpc:"2.0",id:2,method:"tools/list"});
    inner.onmessage?.({jsonrpc:"2.0",method:"notifications/cancelled",params:{requestId:2}});
    await transport.close(); expect(vi.getTimerCount()).toBe(0); expect(currentTrace()).toBeUndefined();
    expect(log.mock.calls.map(c=>JSON.parse(String(c[0])).status)).toContain("timeout");
    expect(log.mock.calls.map(c=>JSON.parse(String(c[0])).status)).toContain("cancelled");
  });
});
