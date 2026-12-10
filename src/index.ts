import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomUUID, createHash } from "crypto";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import express, { Request, Response, NextFunction } from "express";
import { createServer, getToolDefinitions } from "./server.js";
import { mcpRequestLogger, setSessionClientInfo, deleteSession, touchSession } from "./monitoring.js";
import { pageSpeedContext } from "./pagespeed/context.js";
import { metricsDocumentation } from "./pagespeed/mcp.js";
import { LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { a2aHandler } from "./a2a.js";
import { registerShutdown } from "./shutdown.js";
import { closePageSpeedService } from "./pagespeed/service.js";
import { currentTrace } from "./trace.js";
import { gatewayVerifier, httpTraceMiddleware } from "./trace-http.js";
import { traceTransport } from "./trace-transport.js";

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
      /** Full key digest used only for PageSpeed ownership; never emitted as a credential. */
      eyediaOwnerId?: string;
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
  const server = createServer({ owner: "local-stdio" });
  const transport = new StdioServerTransport();
  await server.connect(traceTransport(transport, "stdio"));
  console.error("eyedia-mcp running (stdio)");
  const shutdown = registerShutdown(async () => {
    await server.close();
    await closePageSpeedService();
  });
  process.stdin.once("end", shutdown);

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
  const PUBLIC_METHODS = new Set(["initialize", "tools/list", "notifications/initialized", "resources/list", "resources/templates/list", "prompts/list", "prompts/get"]);

  function authMiddleware(req: Request, res: Response, next: NextFunction): void {
    // Validate supplied keys even on discovery; report authorization is request-scoped.
    const suppliedKey = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : undefined;
    if (suppliedKey && API_KEYS.has(suppliedKey)) {
      req.eyediaAuthVerified = true;
      req.eyediaOwnerId = createHash("sha256").update(suppliedKey).digest("hex");
      req.eyediaApiKeyId = req.eyediaOwnerId.slice(0, 12);
    }
    // No keys configured → dev mode, existing tools remain open; PageSpeed requires a verified key.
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
  app.use(httpTraceMiddleware(gatewayVerifier(API_KEYS, process.env.TRACE_GATEWAY_KEY_SHA256)));
  app.use(express.json({ limit: "100kb" }));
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
        "- check_website_performance: Google PageSpeed/Lighthouse analysis (configuration and verified Bearer key required); stores reports; sends public URLs to Google; cached 1h; default 2 fresh analyses/min/key",
        "- Resources: pagespeed://metrics; owner-only pagespeed://reports/{report_id}, pagespeed://latest/{url_key}/{strategy}, pagespeed://history/{url_key}/{strategy}",
        "- Prompt: website_performance_audit; url, strategy=mobile|desktop|both, include_history=true|false, language=de (string arguments)",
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

  app.get("/llms-full.txt", (_req, res) => {
    res.type("text/plain").send("EYEDIA PageSpeed: check_website_performance requires verified Bearer auth and configured PAGESPEED_API_KEY. Reports are owner-only. URL query strings, credentials and fragments rejected. No A2A PageSpeed skill.\n" + metricsDocumentation);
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
      resources: ["pagespeed://metrics"],
      resourceTemplates: ["pagespeed://reports/{report_id}", "pagespeed://latest/{url_key}/{strategy}", "pagespeed://history/{url_key}/{strategy}"],
      prompts: ["website_performance_audit"],
      tools: [
        { name: "check_website_performance", description: "Google PageSpeed analysis; verified Bearer key required; cached 1h; internal reports stored; sends public URLs to Google. Deployment configuration required." },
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
      url: "https://mcp.eyedia.de",
      provider: {
        organization: "eyedia",
        url: "https://eyedia.de",
      },
      supportedInterfaces: [
        {
          protocol: "json-rpc",
          url: "https://mcp.eyedia.de/a2a",
        },
      ],
      capabilities: {
        streaming: false,
        pushNotifications: false,
      },
      skills: [
        {
          id: "check_ard",
          name: "ARD Validation",
          description: "Validates ard.json and ai-catalog.json entries (URN format, required fields) and checks rel=\"ard\" in HTML head.",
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
          inputSchema: {
            type: "object",
            properties: { url: { type: "string", format: "uri", description: "Website URL to audit" } },
            required: ["url"],
          },
        },
      ],
      securitySchemes: {
        apiKey: {
          type: "apiKey",
          description: "Discovery is public. Tool execution without API key: 3 req/min. With Bearer API key: 60 req/h. Contact hallo@eyedia.de for a free key.",
        },
      },
      security: [{ apiKey: [] }],
    });
  });

  // ─── /.well-known/mcp.json — newer MCP discovery format ────────────────────
  app.get("/.well-known/mcp.json", (_req, res) => {
    res.json({
      mcp: {
        version: LATEST_PROTOCOL_VERSION,
        supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
        capabilities: { tools: {}, resources: {}, prompts: {} },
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
  app.post("/mcp", authMiddleware, (req, _res, next) => {
    pageSpeedContext.run({ owner: req.eyediaAuthVerified ? req.eyediaOwnerId : undefined, requestId: currentTrace()?.requestId ?? randomUUID(), isTest: req.headers["x-eyedia-test"] === "true", sessionId: typeof req.headers["mcp-session-id"] === "string" ? req.headers["mcp-session-id"] : undefined }, next);
  }, async (req, res) => {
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
      await server.connect(traceTransport(transport, "streamable_http"));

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

  const httpServer = app.listen(PORT, () => {
    const authStatus = API_KEYS.size > 0 ? `auth enabled (${API_KEYS.size} key(s))` : "no auth (dev mode)";
    console.log(`eyedia-mcp HTTP server running on port ${PORT} — ${authStatus}`);
  });
  registerShutdown(async () => {
    const closed = new Promise<void>((resolve, reject) => {
      httpServer.close(error => error ? reject(error) : resolve());
    });
    await Promise.all([...mcpSessions.values()].map(session => session.server.close()));
    httpServer.closeIdleConnections();
    await closed;
    await closePageSpeedService();
  });
}
