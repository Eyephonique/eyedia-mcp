import { expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

it("performs a real stdio MCP handshake using the updated cross-spawn dependency", async () => {
  const client = new Client({ name: "local-stdio-regression", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx/esm", "src/index.ts", "--stdio"], stderr: "pipe" });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools).toHaveLength(4);
    expect((await client.listResourceTemplates()).resourceTemplates).toHaveLength(3);
    expect((await client.listPrompts()).prompts).toHaveLength(1);
    const invalid = await client.callTool({ name: "check_llms_txt", arguments: { url: "example.com" } });
    expect(invalid.isError).toBe(true); // rejected before any external request
    expect((await client.readResource({ uri: "pagespeed://metrics" })).contents).toHaveLength(1);
  } finally { await client.close(); await transport.close(); }
}, 10000);
