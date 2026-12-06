import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { Request, Response, NextFunction } from "express";
import { createServer } from "./server.js";
import { mcpRequestLogger } from "./monitoring.js";
import { a2aHandler } from "./a2a.js";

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
  const PUBLIC_RATE_LIMIT = 1; // 1 tool call per minute without API key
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
  // Tool execution: with API key → 10 req/day, without → 1 req/min per IP.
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
      if (!API_KEYS.has(key)) {
        res.status(401).json({ error: "Invalid API key" });
        return;
      }
      if (!checkRateLimit(key)) {
        res.status(429).json({
          error: `Rate limit exceeded: max ${RATE_LIMIT} requests per hour`,
          retryAfter: 3600,
        });
        return;
      }
      next();
      return;
    }

    // Without API key → public rate limit (1 req/min per IP)
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (!checkPublicRateLimit(ip)) {
      res.status(429).json({
        error: "Public rate limit exceeded: max 1 request per minute. For higher limits, use an API key.",
        retryAfter: 60,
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
    res.json({ status: "ok", server: "eyedia-mcp", version: "1.0.0" });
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
      version: "1.0.0",
      description: "AI-readiness audit for websites: validates ARD discovery files, llms.txt, Schema.org JSON-LD, and rel=\"ard\" link tags.",
      publisher: "eyedia",
      publisherUrl: "https://eyedia.de",
      endpoint: "https://mcp.eyedia.de/mcp",
      auth: {
        type: "bearer",
        description: "Discovery (initialize, tools/list) is public. Tool execution (tools/call) requires an API key. Contact hallo@eyedia.de to request access."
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
          description: "Bearer API key required for tool execution. Discovery (agent card) is public. Contact hallo@eyedia.de to request access.",
        },
      },
      security: [{ apiKey: [] }],
    });
  });

  // ─── /.well-known/mcp.json — newer MCP discovery format ────────────────────
  app.get("/.well-known/mcp.json", (_req, res) => {
    res.json({
      mcp: {
        version: "2024-11-05",
        serverInfo: {
          name: "eyedia-website-checker",
          version: "1.0.0",
        },
        endpoint: "https://mcp.eyedia.de/mcp",
      },
    });
  });

  // MCP endpoint — POST for requests, GET for SSE streams
  app.post("/mcp", authMiddleware, async (req, res) => {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const server = createServer();
    res.on("finish", () => server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  app.get("/mcp", async (req, res) => {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const server = createServer();
    res.on("finish", () => server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res);
  });

  app.listen(PORT, () => {
    const authStatus = API_KEYS.size > 0 ? `auth enabled (${API_KEYS.size} key(s))` : "no auth (dev mode)";
    console.log(`eyedia-mcp HTTP server running on port ${PORT} — ${authStatus}`);
  });
}
