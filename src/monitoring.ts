/**
 * EYEDIA Agent Intelligence — MCP Server Monitoring
 *
 * Express middleware that emits structured JSON events to stdout
 * for Alloy/Loki ingestion. Non-blocking, error-resistant.
 */

import type { Request, Response, NextFunction } from "express";

const SCHEMA_VERSION = "1.0";

interface MCPEvent {
  schema_version: string;
  event_id: string;
  timestamp: string;
  event_type: string;
  source: "mcp";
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
  duration_ms?: number;
  status?: string;
  error_category?: string;
  http_method?: string;
  http_status?: number;
  confidence: string;
  evidence_sources: string[];
  identity_verification: string;
}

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

function emitMCPEvent(event: MCPEvent): void {
  const json = JSON.stringify(event);
  if (json.length > 4096) return;
  console.log(json);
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

  const originalEnd = res.end;
  res.end = function (...args: Parameters<typeof originalEnd>) {
    const duration = Date.now() - startTime;
    const path = req.path || "/";

    let eventType = "mcp_initialize";
    let toolName: string | undefined;
    let mcpMethod: string | undefined;

    if (path === "/mcp" && req.method === "POST" && req.body) {
      const body = req.body as Record<string, unknown>;
      mcpMethod = sanitize(body.method, 50);

      switch (mcpMethod) {
        case "initialize":
          eventType = "mcp_initialize";
          break;
        case "tools/list":
          eventType = "mcp_tools_list";
          break;
        case "tools/call":
          eventType = "mcp_tool_call";
          toolName = sanitize(
            (body.params as Record<string, unknown>)?.name,
            100
          );
          break;
        case "resources/list":
          eventType = "mcp_resources_list";
          break;
        case "resources/read":
          eventType = "mcp_resources_read";
          break;
        case "prompts/list":
          eventType = "mcp_prompts_list";
          break;
        case "prompts/get":
          eventType = "mcp_prompts_get";
          break;
        default:
          eventType = "mcp_tool_call";
      }
    } else if (path === "/.well-known/mcp-server-card.json") {
      eventType = "mcp_tools_list";
    } else if (path === "/health") {
      return originalEnd.apply(res, args);
    }

    let clientName: string | undefined;
    let clientVersion: string | undefined;
    let protocolVersion: string | undefined;

    if (req.body && typeof req.body === "object") {
      const body = req.body as Record<string, unknown>;
      const params = body.params as Record<string, unknown> | undefined;
      if (params) {
        const clientInfo = params.clientInfo as Record<string, unknown> | undefined;
        if (clientInfo) {
          clientName = sanitize(clientInfo.name, 100);
          clientVersion = sanitize(clientInfo.version, 50);
        }
        if (params.protocolVersion) {
          protocolVersion = sanitize(params.protocolVersion, 20);
        }
      }
    }

    const event: MCPEvent = {
      schema_version: SCHEMA_VERSION,
      event_id: generateEventId(),
      timestamp: new Date().toISOString(),
      event_type: eventType,
      source: "mcp",
      provider: "unknown",
      agent_name: clientName || "unknown",
      agent_category: "unknown",
      page_path: path,
      tool_name: toolName,
      mcp_method: mcpMethod,
      mcp_protocol_version: protocolVersion,
      mcp_client_name: clientName,
      mcp_client_version: clientVersion,
      mcp_transport_type: "streamable_http",
      duration_ms: duration,
      status: res.statusCode < 400 ? "success" : "failure",
      http_method: req.method,
      http_status: res.statusCode,
      confidence: "high",
      evidence_sources: ["server_instrumentation"],
      identity_verification: "unverified",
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
