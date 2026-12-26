/**
 * EYEDIA Agent Intelligence — MCP Server Monitoring
 *
 * Express middleware that emits structured JSON events to stdout
 * for Alloy/Loki ingestion. Non-blocking, error-resistant.
 */

import type { Request, Response, NextFunction } from "express";
import { currentTrace, traceFields, writeStructuredEvent } from "./trace.js";

const SCHEMA_VERSION = "1.3";

interface MCPEvent {
  schema_version: string;
  event_id: string;
  timestamp: string;
  event_type: string;
  source: "mcp" | "a2a";
  provider: string;
  agent_name: string;
  agent_category: string;
  page_path: string;
  tool_name?: string;
  mcp_method?: string;
  mcp_protocol_version?: string;
  mcp_client_name?: string;
  mcp_client_version?: string;
  mcp_transport_type?: string;
  mcp_session_id?: string;
  a2a_method?: string;
  a2a_skill_id?: string;
  a2a_task_id?: string;
  duration_ms?: number;
  status?: string;
  error_category?: string;
  http_method?: string;
  http_status?: number;
  is_test?: boolean;
  api_key_id?: string;
  auth_result?: string;
  attribution_source?: string;
  confidence: string;
  evidence_sources: string[];
  identity_verification: string;
}

// ─── Session Store ───────────────────────────────────────────────────────────
// Maps session IDs to client info learned during initialize.

export interface SessionClientInfo {
  clientName: string;
  clientVersion: string;
  protocolVersion: string;
}

const MAX_SESSIONS = 10_000;
const SESSION_TTL_MS = 30 * 60_000; // 30 minutes inactivity

const sessionStore = new Map<string, SessionClientInfo>();
const sessionTimestamps = new Map<string, number>();

export function setSessionClientInfo(sessionId: string, info: SessionClientInfo): void {
  // Enforce max sessions — evict oldest if full
  if (sessionStore.size >= MAX_SESSIONS && !sessionStore.has(sessionId)) {
    let oldestId: string | undefined;
    let oldestTs = Infinity;
    for (const [id, ts] of sessionTimestamps) {
      if (ts < oldestTs) {
        oldestTs = ts;
        oldestId = id;
      }
    }
    if (oldestId) {
      sessionStore.delete(oldestId);
      sessionTimestamps.delete(oldestId);
    }
  }
  sessionStore.set(sessionId, info);
  sessionTimestamps.set(sessionId, Date.now());
}

export function getSessionClientInfo(sessionId: string): SessionClientInfo | undefined {
  return sessionStore.get(sessionId);
}

export function deleteSession(sessionId: string): void {
  sessionStore.delete(sessionId);
  sessionTimestamps.delete(sessionId);
}

export function touchSession(sessionId: string): void {
  sessionTimestamps.set(sessionId, Date.now());
}

// Cleanup stale sessions every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, ts] of sessionTimestamps) {
    if (now - ts > SESSION_TTL_MS) {
      sessionStore.delete(id);
      sessionTimestamps.delete(id);
    }
  }
}, 5 * 60_000);

// ─── Method → Event Type Mapping ──────────────────────────────────────────
// Explicit mapping prevents unknown methods from being misclassified.
// If a method is not in this map, it gets event_type "mcp_unknown_method".

const MCP_METHOD_MAP: Record<string, string> = {
  // Lifecycle
  "initialize":                "mcp_initialize",
  "notifications/initialized": "mcp_notification",
  "ping":                      "mcp_ping",
  // Discovery
  "tools/list":                "mcp_tools_list",
  "resources/templates/list": "mcp_resource_template_list",
  "resources/list":            "mcp_resources_list",
  "resources/read":            "mcp_resources_read",
  "prompts/list":              "mcp_prompts_list",
  "prompts/get":               "mcp_prompts_get",
  // Execution
  "tools/call":                "mcp_tool_call",
};

// ─── Known Client Lookup ──────────────────────────────────────────────────
// Maps mcp_client_name → provider + category for dashboard filtering.
// Unknown names stay "unknown" and show up grouped for manual triage.
const KNOWN_CLIENTS: Record<string, { provider: string; category: string }> = {
  "mcpbeat":       { provider: "mcpbeat",   category: "monitoring" },
  "mcp-inspector": { provider: "Anthropic", category: "developer_tool" },
  "claude-ai":     { provider: "Anthropic", category: "assistant" },
  "openai-mcp":    { provider: "OpenAI",    category: "assistant" },
  "cursor-vscode":    { provider: "Cursor",    category: "ide" },
  "mcptry-playground": { provider: "mcptry",    category: "playground" },
};

const A2A_METHOD_MAP: Record<string, string> = {
  "SendMessage":  "a2a_send_message",
  "GetTask":      "a2a_get_task",
  "CancelTask":   "a2a_cancel_task",
};

function generateEventId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function sanitize(value: unknown, maxLen = 200): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\x00-\x1f\x7f]/g, "").slice(0, maxLen);
}

/** Strict sanitizer for identity fields: only safe chars for logs/Grafana. */
function sanitizeIdentifier(value: unknown, maxLen = 64): string {
  if (typeof value !== "string") return "";
  return value.replace(/[^a-zA-Z0-9._\-/ ]/g, "").slice(0, maxLen);
}

function emitMCPEvent(event: MCPEvent): void {
  const json = JSON.stringify(event);
  if (json.length > 4096) return;
  writeStructuredEvent(event as unknown as Record<string, unknown>);
}

/**
 * Express middleware that logs MCP HTTP requests as structured JSON events.
 * Add to Express app: app.use(mcpRequestLogger);
 */
export function mcpRequestLogger(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const startTime = Date.now();
  const requestTrace = currentTrace();

  const originalEnd = res.end;
  res.end = function (...args: Parameters<typeof originalEnd>) {
    const duration = Date.now() - startTime;
    const path = req.path || "/";

    let eventType = "mcp_request";
    let toolName: string | undefined;
    let mcpMethod: string | undefined;
    let source: "mcp" | "a2a" = "mcp";
    let a2aMethod: string | undefined;
    let a2aSkillId: string | undefined;
    let a2aTaskId: string | undefined;

    if (path === "/mcp" && req.method === "POST" && req.body) {
      // ─── MCP JSON-RPC ─────────────────────────────────────────
      const body = req.body as Record<string, unknown>;
      mcpMethod = sanitize(body.method, 50);
      eventType = MCP_METHOD_MAP[mcpMethod] ?? "mcp_unknown_method";

      if (mcpMethod === "tools/call") {
        toolName = sanitize(
          (body.params as Record<string, unknown>)?.name,
          100
        );
      }
    } else if (path === "/a2a" && req.method === "POST" && req.body) {
      // ─── A2A JSON-RPC ─────────────────────────────────────────
      source = "a2a";
      const body = req.body as Record<string, unknown>;
      a2aMethod = sanitize(body.method, 50);
      eventType = A2A_METHOD_MAP[a2aMethod] ?? "a2a_unknown_method";

      const params = body.params as Record<string, unknown> | undefined;
      if (params) {
        a2aTaskId = sanitize(params.taskId || params.id, 50) || undefined;
        // Extract skill from message for SendMessage
        const message = params.message as Record<string, unknown> | undefined;
        if (message?.parts) {
          const parts = message.parts as Array<Record<string, unknown>>;
          const structured = parts.find(p => p.structuredData) as Record<string, unknown> | undefined;
          if (structured?.structuredData) {
            const sd = structured.structuredData as Record<string, unknown>;
            a2aSkillId = sanitize(sd.skill, 50) || undefined;
          }
        }
      }
    } else if (
      path === "/.well-known/mcp-server-card.json" ||
      path === "/.well-known/mcp.json"
    ) {
      eventType = "mcp_discovery";
    } else if (path === "/.well-known/agent-card.json") {
      source = "a2a";
      eventType = "a2a_discovery";
    } else if (path === "/health") {
      return originalEnd.apply(res, args);
    } else if (path === "/mcp" && req.method === "GET") {
      eventType = "mcp_sse_connect";
    }

    // ─── Session ID: from request header OR response header (initialize) ───
    // On initialize the request has no session ID yet — the server sets it
    // in the response. For all subsequent requests, the client sends it back.
    const reqSessionId = sanitize(req.headers["mcp-session-id"], 100) || undefined;
    const resSessionId = sanitize(res.getHeader("mcp-session-id"), 100) || undefined;
    const sessionId = reqSessionId || resSessionId;

    // ─── Client info: from request body (initialize) or session store ───
    let clientName: string | undefined;
    let clientVersion: string | undefined;
    let protocolVersion: string | undefined;
    let attributionSource: string | undefined;

    // Try to get client info from initialize request body
    if (req.body && typeof req.body === "object") {
      const body = req.body as Record<string, unknown>;
      const params = body.params as Record<string, unknown> | undefined;
      if (params) {
        const clientInfo = params.clientInfo as Record<string, unknown> | undefined;
        if (clientInfo) {
          clientName = sanitizeIdentifier(clientInfo.name, 64);
          clientVersion = sanitizeIdentifier(clientInfo.version, 32);
          attributionSource = "client_info";
        }
        if (params.protocolVersion) {
          protocolVersion = sanitizeIdentifier(params.protocolVersion, 20);
        }
      }
    }

    // On initialize: store client info with the response session ID
    if (mcpMethod === "initialize" && clientName && resSessionId) {
      setSessionClientInfo(resSessionId, {
        clientName,
        clientVersion: clientVersion || "unknown",
        protocolVersion: protocolVersion || "unknown",
      });
    }

    // For non-initialize requests: look up stored session info
    if (!clientName && sessionId) {
      const sessionInfo = getSessionClientInfo(sessionId);
      if (sessionInfo) {
        clientName = sessionInfo.clientName;
        clientVersion = sessionInfo.clientVersion;
        protocolVersion = sessionInfo.protocolVersion;
        attributionSource = "session_lookup";
      }
    }

    // ─── API Key identity ─────────────────────────────────────────────────
    // Only trust auth state set by authMiddleware after successful validation.
    // req.eyediaAuthVerified is true only if the key was checked and accepted.
    // req.eyediaApiKeyId is a SHA-256 hash prefix (12 chars), never the key itself.
    const apiKeyId = req.eyediaApiKeyId;
    const identityVerification = req.eyediaAuthVerified ? "api_key_verified" : "unverified";

    // ─── Known client enrichment ─────────────────────────────
    const knownClient = clientName ? KNOWN_CLIENTS[clientName] : undefined;
    const provider = knownClient?.provider ?? "unknown";
    const agentCategory = knownClient?.category ?? "unknown";

    // ─── Confidence: depends on how the identity was established ──────────
    // api_key_verified + known client = high, client_info only = medium, nothing = low
    let confidence: string;
    if (identityVerification === "api_key_verified" && knownClient) {
      confidence = "high";
    } else if (attributionSource) {
      confidence = "medium";
    } else {
      confidence = "low";
    }

    // ─── Test event detection ─────────────────────────────────
    const isTest = req.headers["x-eyedia-test"] === "true";

    const event: MCPEvent = {
      schema_version: SCHEMA_VERSION,
      event_id: generateEventId(),
      timestamp: new Date().toISOString(),
      event_type: eventType,
      source,
      provider,
      agent_name: clientName || "unknown",
      agent_category: agentCategory,
      page_path: path,
      tool_name: toolName,
      mcp_method: mcpMethod,
      mcp_protocol_version: protocolVersion,
      mcp_client_name: clientName,
      mcp_client_version: clientVersion,
      mcp_transport_type: source === "mcp" ? "streamable_http" : undefined,
      mcp_session_id: sessionId,
      a2a_method: a2aMethod,
      a2a_skill_id: a2aSkillId,
      a2a_task_id: a2aTaskId,
      duration_ms: duration,
      status: res.statusCode < 400 ? "success" : "failure",
      http_method: req.method,
      http_status: res.statusCode,
      is_test: isTest || undefined,
      api_key_id: apiKeyId,
      auth_result: req.eyediaAuthResult,
      attribution_source: attributionSource,
      confidence,
      evidence_sources: ["server_instrumentation"],
      identity_verification: identityVerification,
      ...traceFields(requestTrace),
    };

    if (res.statusCode >= 400) {
      if (res.statusCode === 401) event.error_category = "authentication";
      else if (res.statusCode === 429) event.error_category = "rate_limit";
      else if (res.statusCode >= 500) event.error_category = "server_error";
      else event.error_category = "client_error";
    }

    emitMCPEvent(event);

    return originalEnd.apply(res, args);
  } as typeof originalEnd;

  next();
}

/** Connector data source is separate from the MCP client provider. No URLs or secrets. */
export function emitConnectorEvent(event: string, context: import("./pagespeed/context.js").AccessContext, fields: Record<string, unknown> = {}): void {
  const clientName = context.sessionId ? getSessionClientInfo(context.sessionId)?.clientName : undefined;
  const client = clientName ? KNOWN_CLIENTS[clientName] : undefined;
  const safeFields: Record<string, unknown> = {};
  for (const name of ["strategy", "cached", "report_id", "new_measurement", "status", "duration_ms", "quota_units", "error_category", "error_stage", "error_code", "resource_kind"]) {
    const value = fields[name];
    if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) safeFields[name] = value;
    else if (typeof value === "string") safeFields[name] = sanitizeIdentifier(value, 100);
  }
  const payload = { schema_version: SCHEMA_VERSION, timestamp: new Date().toISOString(), event_id: crypto.randomUUID(), event_type: event,
    source: "mcp", connector: "google_pagespeed", connector_source: "google_pagespeed_insights", provider: client?.provider ?? "unknown",
    agent_name: clientName ?? "unknown", agent_category: client?.category ?? "unknown", is_test: context.isTest || undefined,
    tool_name: "check_website_performance", request_id: context.requestId, mcp_session_id: context.sessionId, ...safeFields, ...traceFields(),
    status: safeFields.status ?? "success", duration_ms: safeFields.duration_ms ?? 0 };
  // stderr preserves stdio MCP framing; same JSON ingestion convention for HTTP.
  writeStructuredEvent(payload);
}
