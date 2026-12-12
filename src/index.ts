import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomUUID, createHash } from "crypto";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import express, { Request, Response, NextFunction } from "express";
import { createServer, getToolDefinitions } from "./server.js";
import { mcpRequestLogger, setSessionClientInfo, deleteSession, touchSession } from "./monitoring.js";
import { a2aHandler } from "./a2a.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8"));
const VERSION: string = pkg.version;

// Extend Express Request to pass auth state to monitoring middleware
declare global {
  namespace Express {
    interface Request {
      /** Set by authMiddleware when API key is valid */
      eyediaAuthVerified?: boolean;
      /** SHA-256 hash prefix (12 chars) of the API key (valid or invalid) */
      eyediaApiKeyId?: string;
      /** Auth outcome: "valid" | "invalid" | "rate_limited" | "missing" */
      eyediaAuthResult?: string;
    }
  }
}

// ─── Mode detection ──────────────────────────────────────────────────────────
// Use stdio for Claude Desktop: MODE=stdio or --stdio flag
// Default: HTTP server for public deployment

const isStdio =
  process.env.MODE === "stdio" || process.argv.includes("--stdio");

// ─── Stdio mode (Claude Desktop) ─────────────────────────────────────────────
if (isStdio) {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("eyedia-mcp running (stdio)");

// ─── HTTP mode (public server) ───────────────────────────────────────────────
} else {
  const app = express();
  const PORT = parseInt(process.env.PORT ?? "3000", 10);

  // API keys — comma-separated in API_KEYS env var.
  // If unset, the server runs without auth (useful for local development).
  const API_KEYS = new Set(
    (process.env.API_KEYS ?? "").split(",").filter((k) => k.trim().length > 0)
  );

  // ─── Rate limiting (in-memory, per key) ─────────────────────────────────────
  const RATE_LIMIT = 60; // requests per window
  const RATE_WINDOW_MS = 3_600_000; // 1 hour
  const rateLimits = new Map<string, { count: number; resetAt: number }>();

  function checkRateLimit(key: string): boolean {
    const now = Date.now();
    const entry = rateLimits.get(key);
    if (!entry || entry.resetAt < now) {
      rateLimits.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
      return true;
    }
    if (entry.count >= RATE_LIMIT) return false;
    entry.count++;
    return true;
  }

  // Periodically clean up stale entries (every 5 minutes)
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of rateLimits) {
      if (entry.resetAt < now) rateLimits.delete(key);
    }
  }, 60 * 60_000); // cleanup every hour

  // ─── Public (unauthenticated) rate limiting per IP ───────────────────────────
  const PUBLIC_RATE_LIMIT = 3; // 3 tool calls per minute without API key
  const PUBLIC_RATE_WINDOW_MS = 60_000;
  const publicRateLimits = new Map<string, { count: number; resetAt: number }>();

  function checkPublicRateLimit(ip: string): boolean {
    const now = Date.now();
    const entry = publicRateLimits.get(ip);
    if (!entry || entry.resetAt < now) {
      publicRateLimits.set(ip, { count: 1, resetAt: now + PUBLIC_RATE_WINDOW_MS });
      return true;
    }
    if (entry.count >= PUBLIC_RATE_LIMIT) return false;
    entry.count++;
    return true;
  }

  // Clean up stale public rate limit entries
  setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of publicRateLimits) {
      if (entry.resetAt < now) publicRateLimits.delete(ip);
    }
  }, 5 * 60_000);

  // ─── Auth middleware ─────────────────────────────────────────────────────────
  // Public Discovery: initialize + tools/list are open (no API key needed).
  // Tool execution: with API key → 60 req/h, without → 3 req/min per IP.
  const PUBLIC_METHODS = new Set(["initialize", "tools/list", "notifications/initialized"]);

  function authMiddleware(req: Request, res: Response, next: NextFunction): void {
    // No keys configured → dev mode, everything open
    if (API_KEYS.size === 0) {
      next();
      return;
    }

    // Allow public discovery methods without auth
    const method = req.body?.method;
    if (typeof method === "string" && PUBLIC_METHODS.has(method)) {
      next();
      return;
    }

    const auth = req.headers.authorization;

    // With API key → authenticated rate limit
    if (auth?.startsWith("Bearer ")) {
      const key = auth.slice(7).trim();
      const keyHash = createHash("sha256").update(key).digest("hex").slice(0, 12);
      req.eyediaApiKeyId = keyHash;

      if (!API_KEYS.has(key)) {
        req.eyediaAuthResult = "invalid";
        res.status(401).json({ error: "Invalid API key" });
        return;
      }
      if (!checkRateLimit(key)) {
        req.eyediaAuthResult = "rate_limited";
        res.status(429).json({
          error: `Rate limit exceeded: max ${RATE_LIMIT} requests per hour`,
          retryAfter: 3600,
        });
        return;
      }
      // Mark request as verified for monitoring middleware
      req.eyediaAuthVerified = true;
      req.eyediaAuthResult = "valid";
      next();
      return;
    }

    // Without API key → public rate limit (3 req/min per IP)
    req.eyediaAuthResult = "missing";
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (!checkPublicRateLimit(ip)) {
      res.status(429).json({
        jsonrpc: "2.0",
        id: req.body?.id ?? null,
        error: {
          code: -32000,
          message: "Rate limit reached: 3 requests per minute without API key. For unlimited access, contact hallo@eyedia.de for a free API key.",
        },
      });
      return;
    }
    next();
  }

  // ─── Express setup ───────────────────────────────────────────────────────────
  app.use(express.json());
  app.use(mcpRequestLogger);

  app.get("/", (_req, res) => {
    res.redirect(301, "https://eyedia.de/mcp-integration");
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", server: "eyedia-mcp", version: VERSION });
  });

  app.get("/llms.txt", (_req, res) => {
    res.type("text/plain").send(
      [
        "# eyedia Website Checker — MCP Server",
        "",
        "> AI-readiness audit service for websites. Validates ARD discovery files,",
        "> llms.txt, Schema.org JSON-LD, robots.txt, and rel=\"ard\" link tags.",
        "",
        "## Endpoint",
        "",
        "- MCP: https://mcp.eyedia.de/mcp (Streamable HTTP, JSON-RPC)",
        "- A2A: https://mcp.eyedia.de/a2a (Google A2A 1.0)",
        "",
        "## Tools",
        "",
        "- check_ard: Validates ard.json, ai-catalog.json entries and rel=\"ard\" in HTML head",
        "- check_llms_txt: Fetches /llms.txt and returns its content",
        "- check_ai_readiness: Full audit with score and improvement suggestions",
        "",
        "## Auth",
        "",
        "Discovery (initialize, tools/list) is public. Tool execution without API key: 3 req/min.",
        "With API key: 60 req/h. Contact hallo@eyedia.de for a free API key.",
        "",
        "## Publisher",
        "",
        "eyedia — Webdesign, SEO & KI-Agentur Köln",
        "https://eyedia.de",
      ].join("\n")
    );
  });

  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain").send(
      [
        "User-agent: ClaudeBot",
        "Disallow: /",
        "",
        "User-agent: GPTBot",
        "Disallow: /",
        "",
        "User-agent: *",
        "Allow: /",
        "",
        "Content-Signal: search=yes, ai-input=yes, ai-train=no",
      ].join("\n")
    );
  });

  app.get("/.well-known/mcp-server-card.json", (_req, res) => {
    res.json({
      "@context": "https://agenticresourcediscovery.org/context/v1",
      schema: "mcp-server-card/v1",
      name: "eyedia Website Checker",
      version: VERSION,
      description: "AI-readiness audit for websites: validates ARD discovery files, llms.txt, Schema.org JSON-LD, and rel=\"ard\" link tags.",
      publisher: "eyedia",
      publisherUrl: "https://eyedia.de",
      endpoint: "https://mcp.eyedia.de/mcp",
      auth: {
        type: "bearer",
        description: "Discovery (initialize, tools/list) is public. Tool execution without API key: 3 req/min. With API key: 60 req/h. Contact hallo@eyedia.de for a free API key."
      },
      tools: [
        {
          name: "check_ard",
          description: "Validates ard.json and ai-catalog.json entries (URN format, required fields) and checks rel=\"ard\" in HTML head."
        },
        {
          name: "check_llms_txt",
          description: "Fetches /llms.txt and returns its content."
        },
        {
          name: "check_ai_readiness",
          description: "Full audit: ARD, llms.txt, robots.txt, Schema.org JSON-LD, rel=\"ard\". Returns score and improvement suggestions."
        }
      ]
    });
  });

  // ─── A2A 1.0 Endpoint ────────────────────────────────────────────────────────
  app.post("/a2a", authMiddleware, async (req, res) => {
    await a2aHandler(req, res);
  });

  // ─── A2A Agent Card ─────────────────────────────────────────────────────────
  app.get("/.well-known/agent-card.json", (_req, res) => {
    res.json({
      name: "eyedia Website Checker",
      description: "AI-readiness audit agent: validates ARD discovery files, llms.txt, Schema.org JSON-LD, and rel=\"ard\" link tags.",
      url: "https://mcp.eyedia.de/a2a",
      version: VERSION,
      protocolVersion: "0.2.1",
      provider: {
        organization: "eyedia",
        url: "https://eyedia.de",
      },
      capabilities: {
        streaming: false,
        pushNotifications: false,
      },
      defaultInputModes: ["application/json", "text/plain"],
      defaultOutputModes: ["application/json", "text/plain"],
      skills: [
        {
          id: "check_ard",
          name: "ARD Validation",
          description: "Validates ard.json and ai-catalog.json entries (URN format, required fields) and checks rel=\"ard\" in HTML head.",
          inputModes: ["application/json", "text/plain"],
          outputModes: ["text/plain"],
          inputSchema: {
            type: "object",
            properties: { url: { type: "string", format: "uri", description: "Website URL to check" } },
            required: ["url"],
          },
        },
        {
          id: "check_llms_txt",
          name: "llms.txt Check",
          description: "Fetches /llms.txt and returns its content.",
          inputModes: ["application/json", "text/plain"],
          outputModes: ["text/plain"],
          inputSchema: {
            type: "object",
            properties: { url: { type: "string", format: "uri", description: "Website URL to check" } },
            required: ["url"],
          },
        },
        {
          id: "check_ai_readiness",
          name: "AI Readiness Audit",
          description: "Full audit: ARD, llms.txt, robots.txt, Schema.org JSON-LD, rel=\"ard\". Returns score and improvement suggestions.",
          inputModes: ["application/json", "text/plain"],
          outputModes: ["text/plain"],
          inputSchema: {
            type: "object",
            properties: { url: { type: "string", format: "uri", description: "Website URL to audit" } },
            required: ["url"],
          },
        },
      ],
      authentication: {
        schemes: ["apiKey"],
        credentials: "Discovery is public. Tool execution without API key: 3 req/min. With Bearer API key: 60 req/h. Contact hallo@eyedia.de for a free key.",
      },
    });
  });

  // ─── /.well-known/mcp.json — newer MCP discovery format ────────────────────
  app.get("/.well-known/mcp.json", (_req, res) => {
    res.json({
      mcp: {
        version: "2024-11-05",
        serverInfo: {
          name: "eyedia-website-checker",
          version: VERSION,
        },
        endpoint: "https://mcp.eyedia.de/mcp",
      },
    });
  });

  // ─── MCP Session Store ─────────────────────────────────────────────────────
  // Persistent sessions: initialize creates a session, subsequent requests reuse it.
  const mcpSessions = new Map<string, { transport: StreamableHTTPServerTransport; server: ReturnType<typeof createServer> }>();

  // Cleanup stale sessions every 5 minutes
  setInterval(() => {
    // Sessions are cleaned up by the monitoring module's session store cleanup
    // Here we just sync: remove transport entries for deleted sessions
    for (const [id] of mcpSessions) {
      // Keep sessions alive as long as they're in the monitoring store
    }
  }, 5 * 60_000);

  // MCP endpoint — POST for JSON-RPC requests
  app.post("/mcp", authMiddleware, async (req, res) => {
    const existingSessionId = req.headers["mcp-session-id"] as string | undefined;
    const body = req.body as Record<string, unknown>;

    // ─── Discovery shortcut ──────────────────────────────────────
    // Monitoring probes (Serverdex, etc.) send tools/list without
    // a prior initialize handshake. Return tools directly.
    if (!existingSessionId && body.method === "tools/list") {
      res.json({
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: { tools: getToolDefinitions() },
      });
      return;
    }

    if (existingSessionId && mcpSessions.has(existingSessionId)) {
      // ─── Existing session: route to stored transport ──────────
      const session = mcpSessions.get(existingSessionId)!;
      touchSession(existingSessionId);
      await session.transport.handleRequest(req, res, req.body);
    } else {
      // ─── New session: create transport with known session ID ──
      const sessionId = randomUUID();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => sessionId,
      });
      const server = createServer();
      await server.connect(transport);

      // Register session immediately so follow-up requests find it
      mcpSessions.set(sessionId, { transport, server });
      touchSession(sessionId);

      // Extract client info from initialize request
      const body = req.body as Record<string, unknown>;
      if (body.method === "initialize") {
        const params = body.params as Record<string, unknown> | undefined;
        const clientInfo = params?.clientInfo as Record<string, unknown> | undefined;
        if (clientInfo) {
          setSessionClientInfo(sessionId, {
            clientName: String(clientInfo.name || "unknown"),
            clientVersion: String(clientInfo.version || "unknown"),
            protocolVersion: String(params?.protocolVersion || "unknown"),
          });
        }
      }

      await transport.handleRequest(req, res, req.body);
    }
  });

  // MCP endpoint — GET for SSE streams
  app.get("/mcp", async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && mcpSessions.has(sessionId)) {
      const session = mcpSessions.get(sessionId)!;
      touchSession(sessionId);
      await session.transport.handleRequest(req, res);
    } else {
      res.status(400).json({ error: "No valid session. Send an initialize request first." });
    }
  });

  // MCP endpoint — DELETE to close session
  app.delete("/mcp", (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (sessionId && mcpSessions.has(sessionId)) {
      const session = mcpSessions.get(sessionId)!;
      session.server.close();
      mcpSessions.delete(sessionId);
      deleteSession(sessionId);
      res.status(204).end();
    } else {
      res.status(404).json({ error: "Session not found" });
    }
  });

  app.listen(PORT, () => {
    const authStatus = API_KEYS.size > 0 ? `auth enabled (${API_KEYS.size} key(s))` : "no auth (dev mode)";
    console.log(`eyedia-mcp HTTP server running on port ${PORT} — ${authStatus}`);
  });
}
