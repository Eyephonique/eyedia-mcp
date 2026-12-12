import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { a2aHandler } from "./a2a.js";
import { tryFetch } from "./ssrf.js";
vi.mock("./ssrf.js", () => ({ tryFetch: vi.fn() }));
const http = vi.mocked(tryFetch);
beforeEach(() => { http.mockReset(); http.mockResolvedValue({ ok: true, status: 200, text: "# Site summary" }); });

async function call(body: unknown) {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  await a2aHandler({ body } as Request, res as unknown as Response);
  return { body: res.json.mock.calls[0][0], status: res.status.mock.calls[0]?.[0] ?? 200 };
}
const message = (skill: string, url = "https://example.com/docs?q=ai#intro") => ({ message: { role: "user", parts: [{ structuredData: { skill, url } }] } });

// ─── Standard A2A methods (tasks/send, tasks/get, tasks/cancel) ───────────

describe("A2A standard method names (tasks/*)", () => {
  it.each(["check_ard", "check_llms_txt", "check_ai_readiness"])("tasks/send executes skill %s", async skill => {
    const result = await call({ jsonrpc: "2.0", id: 1, method: "tasks/send", params: message(skill) });
    expect(result.body.result.status.state).toBe("TASK_STATE_COMPLETED");
    expect(result.body.result.artifacts[0].label).toBe(skill);
    expect(http.mock.calls.every(([url]) => url.startsWith("https://example.com") && !url.includes("docs"))).toBe(true);
  });

  it("tasks/get retrieves a task", async () => {
    const send = await call({ jsonrpc: "2.0", id: 1, method: "tasks/send", params: message("check_ard") });
    const taskId = send.body.result.id;
    const get = await call({ jsonrpc: "2.0", id: 2, method: "tasks/get", params: { id: taskId, historyLength: 1 } });
    expect(get.body.result.id).toBe(taskId);
    expect(get.body.result.history).toHaveLength(1);
  });

  it("tasks/cancel rejects terminal task", async () => {
    const send = await call({ jsonrpc: "2.0", id: 1, method: "tasks/send", params: message("check_llms_txt") });
    const taskId = send.body.result.id;
    const cancel = await call({ jsonrpc: "2.0", id: 2, method: "tasks/cancel", params: { id: taskId } });
    expect(cancel.body.error.code).toBe(-32600);
  });
});

// ─── Legacy method names (SendMessage, GetTask, CancelTask) ───────────────

describe("Legacy method names (backward compat)", () => {
  it.each(["check_ard", "check_llms_txt", "check_ai_readiness"])("SendMessage executes skill %s", async skill => {
    const result = await call({ jsonrpc: "2.0", id: 1, method: "SendMessage", params: message(skill) });
    expect(result.body.result.status.state).toBe("TASK_STATE_COMPLETED");
    expect(result.body.result.artifacts[0].label).toBe(skill);
  });

  it("GetTask retrieves a task", async () => {
    const send = await call({ jsonrpc: "2.0", id: 1, method: "SendMessage", params: message("check_ard") });
    const taskId = send.body.result.id;
    const get = await call({ jsonrpc: "2.0", id: 2, method: "GetTask", params: { id: taskId } });
    expect(get.body.result.id).toBe(taskId);
  });

  it("CancelTask rejects terminal task", async () => {
    const send = await call({ jsonrpc: "2.0", id: 1, method: "SendMessage", params: message("check_ard") });
    const cancel = await call({ jsonrpc: "2.0", id: 2, method: "CancelTask", params: { id: send.body.result.id } });
    expect(cancel.body.error.code).toBe(-32600);
  });
});

// ─── Error handling ───────────────────────────────────────────────────────

describe("Error handling", () => {
  it("preserves missing-URL and invalid-URL failure contracts", async () => {
    const noUrl = await call({ jsonrpc: "2.0", id: 1, method: "tasks/send", params: { message: { parts: [{ text: "hello" }] } } });
    expect(noUrl.body.result.status.error.code).toBe("INVALID_INPUT");
    const invalid = await call({ jsonrpc: "2.0", id: 2, method: "tasks/send", params: message("check_llms_txt", "not a URL") });
    expect(invalid.body.result.status.error.code).toBe("EXECUTION_ERROR");
    expect(http).not.toHaveBeenCalled();
  });

  it.each([null, {}, { jsonrpc: "2.0", method: 7 }])("rejects malformed JSON-RPC envelope %s", async body => {
    const result = await call(body);
    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe(-32600);
  });

  it.each([[], "not an array", [null], [{ text: 42 }], Array(1001).fill({ text: "x" })])("rejects malformed or oversized A2A parts", async parts => {
    const result = await call({ jsonrpc: "2.0", id: 1, method: "tasks/send", params: { message: { parts } } });
    expect(result.body.error.code).toBe(-32602);
    expect(http).not.toHaveBeenCalled();
  });

  it("rejects unknown method", async () => {
    expect((await call({ jsonrpc: "2.0", id: 1, method: "unknown" })).body.error.code).toBe(-32601);
  });
});
