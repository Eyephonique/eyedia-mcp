import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { z } from "zod";
import crypto from "node:crypto";
import { a2aHandler } from "./a2a.js";
import { createAgentCard } from "./agent-card.js";
import { tryFetch } from "./ssrf.js";

vi.mock("./ssrf.js", () => ({ tryFetch: vi.fn() }));
const http = vi.mocked(tryFetch);
beforeEach(() => {
  http.mockReset();
  http.mockResolvedValue({ ok: true, status: 200, text: "# Synthetic site summary" });
});

async function call(method: string, params: unknown, id: string | number = 1) {
  return envelope({ jsonrpc: "2.0", id, method, params });
}
async function envelope(body: unknown) {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  await a2aHandler({ body } as Request, res as unknown as Response);
  return { body: res.json.mock.calls[0][0], status: res.status.mock.calls[0]?.[0] ?? 200 };
}
const message = (text = "Run an AI readiness audit of https://example.com") => ({
  message: { kind: "message", role: "user", messageId: "synthetic-message", parts: [{ kind: "text", text }] },
});

// Independent contract for the supported JSON-RPC 0.3 subset (spec sections 6–7).
const partSchema = z.union([
  z.object({ kind: z.literal("text"), text: z.string() }).strict(),
  z.object({ kind: z.literal("data"), data: z.record(z.string(), z.unknown()) }).strict(),
]);
const messageSchema = z.object({
  kind: z.literal("message"), messageId: z.string().min(1), role: z.enum(["user", "agent"]),
  taskId: z.string().min(1), contextId: z.string().min(1), parts: z.array(partSchema).min(1),
}).strict();
const taskSchema = z.object({
  kind: z.literal("task"), id: z.string().uuid(), contextId: z.string().min(1),
  status: z.object({
    state: z.enum(["submitted", "working", "completed", "failed", "canceled"]),
    timestamp: z.string().datetime(), message: messageSchema.optional(),
  }).strict(),
  history: z.array(messageSchema),
  artifacts: z.array(z.object({
    artifactId: z.string().uuid(), name: z.string(), parts: z.array(partSchema).min(1),
  }).strict()),
}).strict();

describe("A2A 0.3 JSON-RPC", () => {
  it("returns a completed task with usable artifacts and valid message/part discriminators", async () => {
    const result = await call("message/send", message(), "request-123");
    expect(result.body).toMatchObject({ jsonrpc: "2.0", id: "request-123" });
    expect(result.body.error).toBeUndefined();
    const task = taskSchema.parse(result.body.result);
    expect(task.status.state).toBe("completed");
    expect(task.artifacts[0].name).toBe("check_ai_readiness");
    expect(task.artifacts[0].parts[0]).toMatchObject({ kind: "text", text: expect.stringContaining("AI Readiness Audit") });
    expect(task.history).toHaveLength(2);
    expect(task.history[0].messageId).toBe("synthetic-message");
    expect(http).toHaveBeenCalledTimes(5);
  });

  it("tasks/get preserves the 0.3 contract and stable message IDs", async () => {
    const send = await call("message/send", message());
    const get = await call("tasks/get", { id: send.body.result.id });
    expect(taskSchema.parse(get.body.result)).toEqual(send.body.result);
    const short = await call("tasks/get", { id: send.body.result.id, historyLength: 1 });
    expect(short.body.result.history).toEqual(send.body.result.history.slice(-1));
    const none = await call("tasks/get", { id: send.body.result.id, historyLength: 0 });
    expect(none.body.result.history).toEqual([]);
    const again = await call("tasks/get", { id: send.body.result.id });
    expect(again.body.result.history).toHaveLength(2);
  });

  it("tasks/get also uses the 0.3 format while an audit is still working", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const uuid = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(id);
    let release!: (value: { ok: boolean; status: number; text: string }) => void;
    const fetch = new Promise<{ ok: boolean; status: number; text: string }>(resolve => { release = resolve; });
    http.mockReturnValue(fetch);
    const pending = call("message/send", message());
    try {
      const working = await call("tasks/get", { id });
      expect(taskSchema.parse(working.body.result).status.state).toBe("working");
    } finally {
      release({ ok: true, status: 200, text: "# Synthetic site" });
      uuid.mockRestore();
      await pending;
    }
    const done = await call("tasks/get", { id });
    expect(taskSchema.parse(done.body.result).status.state).toBe("completed");
  });

  it("keeps cancellation terminal when the in-flight fetches finish", async () => {
    const id = "00000000-0000-4000-8000-000000000002";
    const uuid = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(id);
    let release!: (value: { ok: boolean; status: number; text: string }) => void;
    http.mockReturnValue(new Promise(resolve => { release = resolve; }));
    const pending = call("message/send", message());
    try {
      const cancel = await call("tasks/cancel", { id });
      expect(taskSchema.parse(cancel.body.result).status.state).toBe("canceled");
    } finally {
      release({ ok: true, status: 200, text: "# Synthetic site" });
      uuid.mockRestore();
      await pending;
    }
    const get = await call("tasks/get", { id });
    const task = taskSchema.parse(get.body.result);
    expect(task.status.state).toBe("canceled");
    expect(task.artifacts).toEqual([]);
  });

  it("accepts structured DataPart input, contextId and response history configuration", async () => {
    const params = message();
    const send = await call("message/send", {
      message: { ...params.message, contextId: "synthetic-context", parts: [{ kind: "data", data: { skill: "check_llms_txt", url: "https://example.com/path" } }] },
      configuration: { historyLength: 0, blocking: true, acceptedOutputModes: ["text/plain"] },
    });
    const task = taskSchema.parse(send.body.result);
    expect(task.contextId).toBe("synthetic-context");
    expect(task.history).toEqual([]);
    expect(task.artifacts[0].name).toBe("check_llms_txt");
    const stored = await call("tasks/get", { id: task.id });
    taskSchema.parse(stored.body.result);
    expect(stored.body.result.history[0].parts[0]).toMatchObject({ kind: "data", data: { skill: "check_llms_txt" } });
  });

  it("rejects restarting a terminal task and canceling a completed task", async () => {
    const send = await call("message/send", message());
    http.mockClear();
    const resend = await call("message/send", { message: { ...message().message, taskId: send.body.result.id } });
    expect(resend.body.error.code).toBe(-32602);
    expect((await call("tasks/cancel", { id: send.body.result.id })).body.error.code).toBe(-32002);
    expect(http).not.toHaveBeenCalled();
  });

  it.each(["tasks/get", "tasks/cancel"])("%s reports unknown tasks", async method => {
    expect((await call(method, { id: "missing-task" })).body.error.code).toBe(-32001);
  });

  it("reports missing URLs as a failed task without network requests", async () => {
    const send = await call("message/send", message("What can you do?"));
    const task = taskSchema.parse(send.body.result);
    expect(task.status.state).toBe("failed");
    expect(task.status.message?.parts[0]).toMatchObject({ text: expect.stringContaining("URL") });
    expect(http).not.toHaveBeenCalled();
  });

  it("does not expose execution exception details", async () => {
    http.mockRejectedValue(new Error("synthetic-private-exception-marker"));
    const send = await call("message/send", message());
    expect(taskSchema.parse(send.body.result).status.state).toBe("failed");
    expect(JSON.stringify(send.body)).not.toContain("synthetic-private-exception-marker");
  });

  it.each(["not a URL", "file:///synthetic-test"])("rejects invalid URL %s before fetching", async url => {
    const result = await call("message/send", {
      message: { ...message().message, parts: [{ kind: "data", data: { skill: "check_llms_txt", url } }] },
    });
    // URL syntax is checked by the skill; non-HTTP schemes must not reach network I/O.
    expect(result.body.result.status.state).toBe("failed");
    expect(http).not.toHaveBeenCalled();
  });
});

describe("Agent Card and executable examples", () => {
  it("declares the supported transport, version and existing security identifier", () => {
    const card = createAgentCard("1.2.1");
    expect(card).toMatchObject({
      protocolVersion: "0.3.0", version: "1.2.1", preferredTransport: "JSONRPC",
      url: "https://mcp.eyedia.de/a2a", defaultOutputModes: ["text/plain"],
      capabilities: { streaming: false, pushNotifications: false },
      securitySchemes: { apiKey: { type: "http", scheme: "bearer" } },
      security: [{ apiKey: [] }],
    });
    expect(card.additionalInterfaces).toContainEqual({ url: card.url, transport: card.preferredTransport });
    expect(card.skills.map(s => s.id)).toEqual(["check_ard", "check_llms_txt", "check_ai_readiness"]);
    expect(card).not.toHaveProperty("authentication");
  });

  it.each(createAgentCard("1.2.1").skills)("executes every example for $id through message/send", async skill => {
    expect(skill.tags.length).toBeGreaterThan(0);
    expect(skill.examples.length).toBeGreaterThan(0);
    for (const example of skill.examples) {
      expect(example.trim()).not.toBe("");
      const result = await call("message/send", message(example));
      const task = taskSchema.parse(result.body.result);
      expect(task.status.state).toBe("completed");
      expect(task.artifacts[0].name).toBe(skill.id);
      expect(task.artifacts[0].parts[0]).toMatchObject({ text: expect.any(String) });
    }
    expect(http.mock.calls.every(([url]) => new URL(url).origin === "https://example.com")).toBe(true);
  });
});

describe("Legacy compatibility", () => {
  it.each(["tasks/send", "SendMessage"])("%s retains legacy status and artifacts", async method => {
    for (const skill of ["check_ard", "check_llms_txt", "check_ai_readiness"]) {
      const send = await call(method, { message: { role: "user", parts: [{ structuredData: { skill, url: "https://example.com/docs" } }] } });
      expect(send.body.result.status.state).toBe("TASK_STATE_COMPLETED");
      expect(send.body.result.artifacts[0]).toMatchObject({ id: expect.any(String), label: skill, mimeType: "text/plain" });
      for (const getMethod of ["tasks/get", "GetTask"]) {
        const get = await call(getMethod, { id: send.body.result.id });
        expect(get.body.result).toEqual(send.body.result);
      }
      for (const cancelMethod of ["tasks/cancel", "CancelTask"]) {
        expect((await call(cancelMethod, { id: send.body.result.id })).body.error.code).toBe(-32600);
      }
    }
  });
});

describe("Invalid inputs", () => {
  it.each([null, [], {}, { jsonrpc: "2.0", method: 7 }, { jsonrpc: "2.0", method: "message/send", id: {} }])("rejects invalid envelopes %#", async body => {
    const result = await envelope(body);
    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe(-32600);
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    null, [], "invalid", {}, { message: null },
    { message: { ...message().message, role: "agent" } },
    { message: { ...message().message, messageId: "" } },
    { message: { ...message().message, parts: [] } },
    { message: { ...message().message, parts: [null] } },
    { message: { ...message().message, parts: [{ text: "https://example.com" }] } },
    { message: { ...message().message, parts: [{ kind: "text", text: 42 }] } },
    { message: { ...message().message, parts: [{ kind: "data", data: [] }] } },
    { message: { ...message().message, parts: Array(1001).fill({ kind: "text", text: "x" }) } },
    { ...message(), configuration: { historyLength: -1 } },
    { ...message(), configuration: { acceptedOutputModes: "text/plain" } },
  ])("rejects malformed message/send params %#", async params => {
    const result = await call("message/send", params);
    expect(result.body.error.code).toBe(-32602);
    expect(result.body.result).toBeUndefined();
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...message(), configuration: { pushNotificationConfig: { url: "https://example.com/callback" } } }, -32003],
    [{ ...message(), configuration: { acceptedOutputModes: ["image/png"] } }, -32005],
    [{ message: { ...message().message, parts: [{ kind: "file", file: { uri: "https://example.com/file" } }] } }, -32005],
    [{ message: { ...message().message, taskId: "missing-task" } }, -32001],
  ])("rejects unsupported features without outbound requests %#", async (params, code) => {
    expect((await call("message/send", params)).body.error.code).toBe(code);
    expect(http).not.toHaveBeenCalled();
  });

  it.each([-1, 0.5, "1", null])("rejects invalid historyLength %s", async historyLength => {
    expect((await call("tasks/get", { id: "test", historyLength })).body.error.code).toBe(-32602);
  });

  it.each(["tasks/send", "SendMessage"])("validates legacy parts for %s", async method => {
    for (const parts of [[], "invalid", [null], [{ text: 42 }], Array(1001).fill({ text: "x" })]) {
      expect((await call(method, { message: { parts } })).body.error.code).toBe(-32602);
    }
    expect(http).not.toHaveBeenCalled();
  });

  it("rejects unknown methods", async () => {
    expect((await call("unknown", {})).body.error.code).toBe(-32601);
  });
});
