// Pure card builder, shared by HTTP discovery and isolated compatibility tests.
export function createAgentCard(version: string) {
  return {
    name: "eyedia Website Checker",
    description: "AI-readiness audit agent: validates ARD discovery files, llms.txt, Schema.org JSON-LD, and rel=\"ard\" link tags.",
    url: "https://mcp.eyedia.de/a2a",
    version,
    protocolVersion: "0.3.0",
    preferredTransport: "JSONRPC",
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain"],
    provider: {
      organization: "eyedia",
      url: "https://eyedia.de",
    },
    additionalInterfaces: [
      {
        transport: "JSONRPC",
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
        tags: ["ard"],
        examples: ["Validate ARD discovery for https://example.com"],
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
        tags: ["llms.txt"],
        examples: ["Check the llms.txt file of https://example.com"],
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
        tags: ["ai-readiness"],
        examples: ["Run an AI readiness audit of https://example.com"],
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
        type: "http",
        scheme: "bearer",
        description: "Discovery is public. Tool execution without API key: 3 req/min. With Bearer API key: 60 req/h. Contact hallo@eyedia.de for a free key.",
      },
    },
    security: [{ apiKey: [] }],
  };
}
