/**
 * EYEDIA A2A — JSON-RPC 0.3 with legacy method compatibility
 *
 * Exposes the same website-checker tools as the MCP server,
 * with the same SSRF-protected skill handlers.
 *
 * Methods: message/send, tasks/get, tasks/cancel; legacy aliases retained.
 * Discovery: /.well-known/agent-card.json
 */

import { Request, Response } from "express";
import crypto from "node:crypto";

// ─── Types ──────────────────────────────────────────────────────────────────

type TaskState =
  | "TASK_STATE_QUEUED"
  | "TASK_STATE_WORKING"
  | "TASK_STATE_COMPLETED"
  | "TASK_STATE_FAILED"
  | "TASK_STATE_CANCELED";

interface Part {
  text?: string;
  structuredData?: Record<string, unknown>;
}

interface Message {
  role: "user" | "agent";
  parts: Part[];
  messageId?: string;
  contextId?: string;
  taskId?: string;
}

interface Artifact {
  id: string;
  label?: string;
  mimeType: string;
  parts: Part[];
}

interface TaskStatus {
  state: TaskState;
  timestamp: string;
  error?: { code: string; message: string };
}

interface Task {
  id: string;
  contextId: string;
  status: TaskStatus;
  history: Message[];
  artifacts: Artifact[];
  metadata?: Record<string, unknown>;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

// ─── Skill Handlers ─────────────────────────────────────────────────────────

import { tryFetch } from "./ssrf.js";

// ─── Skill Implementations ─────────────────────────────────────────────────

type SkillHandler = (args: Record<string, unknown>) => Promise<string>;

const SKILLS: Record<string, SkillHandler> = {
  check_ard: async (args) => {
    const url = String(args.url || "");
    const base = new URL(url).origin;
    const lines: string[] = [`ARD Check for ${base}\n`];
    const ard = await tryFetch(`${base}/.well-known/ard.json`);
    lines.push(ard.ok ? "ard.json: found" : `ard.json: not found (${ard.status || "unreachable"})`);
    const catalog = await tryFetch(`${base}/.well-known/ai-catalog.json`);
    lines.push(catalog.ok ? "ai-catalog.json: found" : `ai-catalog.json: not found`);
    const html = await tryFetch(base);
    lines.push(html.text.includes('rel="ard"') ? 'rel="ard": found' : 'rel="ard": missing');
    const rawData = ard.ok ? ard.text : catalog.ok ? catalog.text : null;
    if (rawData) {
      try {
        const data = JSON.parse(rawData);
        const entries = Array.isArray(data.entries) ? data.entries : [];
        lines.push(`\n${entries.length} entries found`);
        for (const e of entries) {
          const id = String(e.identifier || "MISSING");
          const name = String(e.displayName || e.name || "MISSING");
          lines.push(`  - ${name} (${id})`);
        }
      } catch { lines.push("Failed to parse JSON"); }
    }
    return lines.join("\n");
  },

  check_llms_txt: async (args) => {
    const url = String(args.url || "");
    const base = new URL(url).origin;
    const result = await tryFetch(`${base}/llms.txt`);
    if (!result.ok) return `llms.txt not found (${result.status || "unreachable"})`;
    const content = result.text.length > 3000
      ? result.text.slice(0, 3000) + "\n\n[truncated]"
      : result.text;
    return `llms.txt found:\n\n${content}`;
  },

  check_ai_readiness: async (args) => {
    const url = String(args.url || "");
    const base = new URL(url).origin;
    const [ard, catalog, llms, robots, html] = await Promise.all([
      tryFetch(`${base}/.well-known/ard.json`),
      tryFetch(`${base}/.well-known/ai-catalog.json`),
      tryFetch(`${base}/llms.txt`),
      tryFetch(`${base}/robots.txt`),
      tryFetch(base),
    ]);
    const checks = [
      { label: "ard.json", ok: ard.ok },
      { label: "ai-catalog.json", ok: catalog.ok },
      { label: "llms.txt", ok: llms.ok },
      { label: "robots.txt", ok: robots.ok },
      { label: "Schema.org JSON-LD", ok: html.text.includes("application/ld+json") },
      { label: 'rel="ard"', ok: html.text.includes('rel="ard"') },
    ];
    const passed = checks.filter(c => c.ok).length;
    const lines = [
      `AI Readiness Audit: ${base}`,
      `Score: ${passed}/${checks.length}\n`,
      ...checks.map(c => `${c.ok ? "PASS" : "FAIL"} ${c.label}`),
    ];
    const failed = checks.filter(c => !c.ok);
    if (failed.length > 0) {
      lines.push("\nSuggestions:");
      for (const f of failed) {
        if (f.label === "ard.json") lines.push("  - Add /.well-known/ard.json");
        if (f.label === "llms.txt") lines.push("  - Add /llms.txt");
        if (f.label === "Schema.org JSON-LD") lines.push("  - Add JSON-LD structured data");
        if (f.label === 'rel="ard"') lines.push('  - Add <link rel="ard" href="/.well-known/ard.json">');
      }
    }
    return lines.join("\n");
  },
};

// ─── Task Store (in-memory) ─────────────────────────────────────────────────

const tasks = new Map<string, Task>();
// Select the response dialect by task origin for the shared tasks/* aliases.
const modernTasks = new WeakSet<Task>();

// Cleanup tasks older than 1 hour
setInterval(() => {
  const cutoff = Date.now() - 3600_000;
  for (const [id, task] of tasks) {
    const ts = new Date(task.status.timestamp).getTime();
    if (ts < cutoff) tasks.delete(id);
  }
}, 600_000);

function now(): string {
  return new Date().toISOString();
}

// ─── Skill Router ───────────────────────────────────────────────────────────

function routeMessageToSkill(message: Message): { skillId: string; args: Record<string, unknown> } | null {
  const text = message.parts.map(p => p.text || "").join(" ").trim().toLowerCase();
  const structured = message.parts.find(p => p.structuredData)?.structuredData;

  // If structured data with skill + url, use directly
  if (structured?.skill && structured?.url) {
    return { skillId: String(structured.skill), args: { url: String(structured.url) } };
  }

  // Extract URL from text
  const urlMatch = text.match(/https?:\/\/[^\s]+/);
  const url = urlMatch ? urlMatch[0] : structured?.url ? String(structured.url) : null;

  if (!url) return null;

  // Route by keywords
  if (text.includes("readiness") || text.includes("audit") || text.includes("check_ai_readiness")) {
    return { skillId: "check_ai_readiness", args: { url } };
  }
  if (text.includes("ard") || text.includes("catalog") || text.includes("check_ard")) {
    return { skillId: "check_ard", args: { url } };
  }
  if (text.includes("llms") || text.includes("check_llms_txt")) {
    return { skillId: "check_llms_txt", args: { url } };
  }

  // Default: full readiness audit
  return { skillId: "check_ai_readiness", args: { url } };
}

// ─── A2A Method Handlers ────────────────────────────────────────────────────

async function handleSendMessage(params: Record<string, unknown>, modern = false): Promise<Task> {
  const message = params.message as Message;
  if (!Array.isArray(message?.parts) || !message.parts.length || message.parts.length > 1000 ||
      message.parts.some(p => !p || typeof p !== "object" || Array.isArray(p) ||
        (p.text !== undefined && typeof p.text !== "string") ||
        (p.structuredData !== undefined && !isRecord(p.structuredData)))) {
    throw { code: -32602, message: "Invalid params: message with parts required" };
  }

  const taskId = params.taskId as string || crypto.randomUUID();
  const contextId = message.contextId || params.contextId as string || crypto.randomUUID();

  // Check if continuing existing task
  let task = tasks.get(taskId);
  if (!task) {
    task = {
      id: taskId,
      contextId,
      status: { state: "TASK_STATE_QUEUED", timestamp: now() },
      history: [],
      artifacts: [],
    };
    tasks.set(taskId, task);
  }
  if (modern) modernTasks.add(task);

  // Add user message to history
  task.history.push({ ...message, role: "user", taskId: task.id, contextId: task.contextId });
  task.status = { state: "TASK_STATE_WORKING", timestamp: now() };

  // Route to skill
  const route = routeMessageToSkill(message);
  if (!route) {
    task.status = {
      state: "TASK_STATE_FAILED",
      timestamp: now(),
      error: { code: "INVALID_INPUT", message: "Could not determine skill or URL from message. Send a URL to audit." },
    };
    task.history.push({
      role: "agent",
      taskId: task.id,
      contextId: task.contextId,
      parts: [{ text: "I couldn't determine what to check. Please include a URL (e.g. https://example.com) and optionally specify: ard, llms, or readiness audit." }],
    });
    return task;
  }

  const handler = Object.hasOwn(SKILLS, route.skillId) ? SKILLS[route.skillId] : undefined;
  if (!handler) {
    task.status = {
      state: "TASK_STATE_FAILED",
      timestamp: now(),
      error: { code: "SKILL_NOT_FOUND", message: `Unknown skill: ${route.skillId}` },
    };
    return task;
  }

  try {
    const target = new URL(String(route.args.url || ""));
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) {
      throw new Error("Invalid website URL");
    }
    const result = await handler(route.args);
    if (modern && tasks.get(taskId)?.status.state === "TASK_STATE_CANCELED") return task;

    task.artifacts.push({
      id: crypto.randomUUID(),
      label: route.skillId,
      mimeType: "text/plain",
      parts: [{ text: result }],
    });

    task.history.push({
      role: "agent",
      taskId: task.id,
      contextId: task.contextId,
      parts: [{ text: result }],
    });

    task.status = { state: "TASK_STATE_COMPLETED", timestamp: now() };
  } catch {
    if (modern && tasks.get(taskId)?.status.state === "TASK_STATE_CANCELED") return task;
    task.status = {
      state: "TASK_STATE_FAILED",
      timestamp: now(),
      error: { code: "EXECUTION_ERROR", message: "Website check could not be completed." },
    };
  }

  return task;
}

function handleGetTask(params: Record<string, unknown>): Task {
  const id = String(params.id || "");
  const task = tasks.get(id);
  if (!task) throw { code: -32602, message: `Task not found: ${id}` };

  const historyLength = typeof params.historyLength === "number" ? params.historyLength : undefined;
  if (historyLength !== undefined) {
    return { ...task, history: task.history.slice(-historyLength) };
  }
  return task;
}

function handleCancelTask(params: Record<string, unknown>): Task {
  const id = String(params.id || "");
  const task = tasks.get(id);
  if (!task) throw { code: -32602, message: `Task not found: ${id}` };

  const terminal: TaskState[] = ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED"];
  if (terminal.includes(task.status.state)) {
    throw { code: -32600, message: `Task already in terminal state: ${task.status.state}` };
  }

  task.status = { state: "TASK_STATE_CANCELED", timestamp: now() };
  return task;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateHistoryLength(value: unknown): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || Number(value) < 0)) {
    throw { code: -32602, message: "historyLength must be a non-negative integer" };
  }
}

// Keep the existing execution path and store; adapt only the JSON-RPC 0.3 wire format.
async function sendModernMessage(params: Record<string, unknown>): Promise<Task> {
  const message = params.message;
  if (!isRecord(message) || message.kind !== "message" || message.role !== "user" ||
      typeof message.messageId !== "string" || !message.messageId.trim() ||
      !Array.isArray(message.parts) || !message.parts.length || message.parts.length > 1000 ||
      [message.taskId, message.contextId].some(id => id !== undefined && (typeof id !== "string" || !id.trim()))) {
    throw { code: -32602, message: "Invalid A2A message" };
  }
  const parts: Part[] = message.parts.map((part: unknown) => {
    if (!isRecord(part)) throw { code: -32602, message: "Invalid message part" };
    if (part.kind === "text" && typeof part.text === "string") return { text: part.text };
    if (part.kind === "data" && isRecord(part.data)) return { structuredData: part.data };
    if (part.kind === "file") throw { code: -32005, message: "File parts are not supported" };
    throw { code: -32602, message: "Invalid message part" };
  });
  const config = params.configuration;
  if (config !== undefined && !isRecord(config)) throw { code: -32602, message: "Invalid configuration" };
  if (isRecord(config)) {
    validateHistoryLength(config.historyLength);
    if (config.blocking !== undefined && typeof config.blocking !== "boolean") {
      throw { code: -32602, message: "Invalid blocking option" };
    }
    if (config.pushNotificationConfig !== undefined) {
      throw { code: -32003, message: "Push notifications are not supported" };
    }
    if (config.acceptedOutputModes !== undefined) {
      if (!Array.isArray(config.acceptedOutputModes) || config.acceptedOutputModes.some(m => typeof m !== "string")) {
        throw { code: -32602, message: "Invalid acceptedOutputModes" };
      }
      if (config.acceptedOutputModes.length && !config.acceptedOutputModes.includes("text/plain")) {
        throw { code: -32005, message: "Only text/plain output is supported" };
      }
    }
  }
  if (message.taskId !== undefined) {
    const existing = tasks.get(message.taskId as string);
    if (!existing) throw { code: -32001, message: "Task not found" };
    if (["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED"].includes(existing.status.state)) {
      throw { code: -32602, message: "Terminal tasks cannot be restarted" };
    }
    if (message.contextId !== undefined && message.contextId !== existing.contextId) {
      throw { code: -32602, message: "Task context does not match" };
    }
  }
  const task = await handleSendMessage({
    taskId: message.taskId,
    contextId: message.contextId,
    message: { ...message, parts },
  }, true);
  for (const entry of task.history) entry.messageId ??= crypto.randomUUID();
  const length = isRecord(config) ? config.historyLength as number | undefined : undefined;
  return length === undefined ? task : { ...task, history: length === 0 ? [] : task.history.slice(-length) };
}

function modernTask(task: Task) {
  const states: Record<TaskState, string> = {
    TASK_STATE_QUEUED: "submitted", TASK_STATE_WORKING: "working", TASK_STATE_COMPLETED: "completed",
    TASK_STATE_FAILED: "failed", TASK_STATE_CANCELED: "canceled",
  };
  const history = task.history.map(message => ({
    kind: "message" as const, messageId: message.messageId!, role: message.role,
    taskId: task.id, contextId: task.contextId,
    parts: message.parts.map(part => part.text !== undefined
      ? { kind: "text" as const, text: part.text }
      : { kind: "data" as const, data: part.structuredData || {} }),
  }));
  return {
    kind: "task" as const, id: task.id, contextId: task.contextId,
    status: {
      state: states[task.status.state], timestamp: task.status.timestamp,
      ...(task.status.error ? { message: {
        kind: "message" as const, messageId: `${task.id}-status`, role: "agent" as const,
        taskId: task.id, contextId: task.contextId,
        parts: [{ kind: "text" as const, text: task.status.error.message }],
      } } : {}),
    },
    artifacts: task.artifacts.map(artifact => ({
      artifactId: artifact.id, name: artifact.label,
      parts: artifact.parts.map(part => ({ kind: "text" as const, text: part.text || "" })),
    })),
    history,
  };
}

// ─── Express Handler ────────────────────────────────────────────────────────

export async function a2aHandler(req: Request, res: Response): Promise<void> {
  const body = req.body as JsonRpcRequest;

  if (!isRecord(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string" || !body.method ||
      (typeof body.id !== "string" && (typeof body.id !== "number" || !Number.isFinite(body.id)))) {
    res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
      id: body?.id ?? null,
    });
    return;
  }

  try {
    if (body.params !== undefined && !isRecord(body.params)) {
      throw { code: -32602, message: "Invalid params" };
    }
    let result: unknown;

    switch (body.method) {
      case "message/send":
        result = modernTask(await sendModernMessage(body.params || {}));
        break;
      case "tasks/send":
      case "SendMessage":
        result = await handleSendMessage(body.params || {});
        break;
      case "tasks/get": {
        const params = body.params || {};
        if (typeof params.id !== "string" || !params.id) throw { code: -32602, message: "Task id required" };
        validateHistoryLength(params.historyLength);
        const task = tasks.get(params.id);
        if (!task) throw { code: -32001, message: "Task not found" };
        const found = handleGetTask(params);
        if (params.historyLength === 0) found.history = [];
        result = modernTasks.has(task) ? modernTask(found) : found;
        break;
      }
      case "GetTask":
        result = handleGetTask(body.params || {});
        break;
      case "tasks/cancel": {
        const params = body.params || {};
        if (typeof params.id !== "string" || !params.id) throw { code: -32602, message: "Task id required" };
        const task = tasks.get(params.id);
        if (!task) throw { code: -32001, message: "Task not found" };
        if (modernTasks.has(task) && ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED"].includes(task.status.state)) {
          throw { code: -32002, message: "Task cannot be canceled" };
        }
        const canceled = handleCancelTask(params);
        result = modernTasks.has(task) ? modernTask(canceled) : canceled;
        break;
      }
      case "CancelTask":
        result = handleCancelTask(body.params || {});
        break;
      default:
        res.json({
          jsonrpc: "2.0",
          error: { code: -32601, message: `Method not found: ${body.method}` },
          id: body.id,
        });
        return;
    }

    res.json({ jsonrpc: "2.0", result, id: body.id });
  } catch (err) {
    const error = err as { code?: number; message?: string };
    const expected = isRecord(err) && Number.isInteger(error.code) && error.code! <= -32000 && error.code! >= -32700;
    res.json({
      jsonrpc: "2.0",
      error: { code: expected ? error.code : -32603, message: expected ? error.message : "Internal error" },
      id: body.id,
    });
  }
}
