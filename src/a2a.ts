import { withSpan } from "./trace.js";
/**
 * EYEDIA A2A 1.0 — Agent-to-Agent Protocol Implementation
 *
 * Exposes the same website-checker tools as the MCP server,
 * but via Google's A2A 1.0 JSON-RPC protocol.
 *
 * Methods: SendMessage, GetTask, CancelTask
 * Discovery: /.well-known/agent-card.json (served by eyedia.de)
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
import { isRealLlmsTxt, summarizeRobotsTxt } from "./checks.js";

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
    if (!isRealLlmsTxt(result)) return `llms.txt not found (${result.ok ? "not valid llms.txt" : (result.status || "unreachable")})`;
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
    const llmsOk = isRealLlmsTxt(llms);
    const robotsSummary = summarizeRobotsTxt(robots.text);
    const checks = [
      { label: "ard.json", ok: ard.ok, detail: ard.ok ? "present" : "missing" },
      { label: "ai-catalog.json", ok: catalog.ok, detail: catalog.ok ? "present" : "missing" },
      { label: "llms.txt", ok: llmsOk, detail: llmsOk ? "present" : "missing" },
      { label: "robots.txt", ok: robots.ok, detail: robots.ok ? robotsSummary.detail : "missing" },
      { label: "Schema.org JSON-LD", ok: html.text.includes("application/ld+json"), detail: html.text.includes("application/ld+json") ? "present" : "missing" },
      { label: 'rel="ard"', ok: html.text.includes('rel="ard"'), detail: html.text.includes('rel="ard"') ? "present" : "missing" },
    ];
    const passed = checks.filter(c => c.ok).length;
    const lines = [
      `AI Readiness Audit: ${base}`,
      `Score: ${passed}/${checks.length}\n`,
      ...checks.map(c => `${c.ok ? "PASS" : "FAIL"} ${c.label}: ${c.detail}`),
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

async function handleSendMessage(params: Record<string, unknown>): Promise<Task> {
  const message = params.message as Message;
  if (!Array.isArray(message?.parts) || !message.parts.length || message.parts.length > 1000 ||
      message.parts.some(p => !p || typeof p !== "object" || (p.text !== undefined && typeof p.text !== "string"))) {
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

  const handler = SKILLS[route.skillId];
  if (!handler) {
    task.status = {
      state: "TASK_STATE_FAILED",
      timestamp: now(),
      error: { code: "SKILL_NOT_FOUND", message: `Unknown skill: ${route.skillId}` },
    };
    return task;
  }

  try {
    const result = await withSpan(`website.${route.skillId}`, () => handler(route.args));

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
  } catch (err) {
    task.status = {
      state: "TASK_STATE_FAILED",
      timestamp: now(),
      error: { code: "EXECUTION_ERROR", message: String(err) },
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

// ─── Express Handler ────────────────────────────────────────────────────────

export function a2aHandler(req: Request, res: Response): Promise<void> {
  const method = ["SendMessage", "GetTask", "CancelTask"].includes(req.body?.method) ? req.body.method : "unknown_method";
  return withSpan(`a2a.${method}`, () => handleA2aRequest(req, res), value => value ? "success" : "failure").then(() => undefined);
}
async function handleA2aRequest(req: Request, res: Response): Promise<boolean> {
  const body = req.body as JsonRpcRequest;

  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string" || !body.method) {
    res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
      id: body?.id ?? null,
    });
    return false;
  }

  try {
    let result: unknown;

    switch (body.method) {
      case "SendMessage":
        result = await handleSendMessage(body.params || {});
        break;
      case "GetTask":
        result = handleGetTask(body.params || {});
        break;
      case "CancelTask":
        result = handleCancelTask(body.params || {});
        break;
      default:
        res.json({
          jsonrpc: "2.0",
          error: { code: -32601, message: `Method not found: ${body.method}` },
          id: body.id,
        });
        return false;
    }

    res.json({ jsonrpc: "2.0", result, id: body.id });
    return (result as Task)?.status?.state !== "TASK_STATE_FAILED";
  } catch (err) {
    const error = err as { code?: number; message?: string };
    res.json({
      jsonrpc: "2.0",
      error: { code: error.code || -32603, message: error.message || "Internal error" },
      id: body.id,
    });
    return false;
  }
}
