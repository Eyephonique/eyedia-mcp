import { describe, expect, it } from "vitest";
import { InitializeRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { initializeMetadataError, MAX_INITIALIZE_ICONS, MAX_ICON_SIZES } from "./mcp-input.js";

const initialize = (icons: unknown) => ({
  method: "initialize", params: {
    protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "synthetic-security-test", version: "1.0", icons },
  },
});

describe("bounded public MCP initialize metadata", () => {
  it("preserves valid metadata at the documented array limits", () => {
    const request = initialize(Array.from({ length: MAX_INITIALIZE_ICONS }, () => ({
      src: "https://example.com/icon.png", sizes: Array(MAX_ICON_SIZES).fill("32x32"),
    })));
    expect(initializeMetadataError(request)).toBeUndefined();
    expect(InitializeRequestSchema.safeParse(request).success).toBe(true);
  });

  it("rejects the exact oversized SDK icon path identified in the assessment", () => {
    const request = initialize(Array(4096).fill(null));
    expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(102400);
    expect(initializeMetadataError(request)).toBe("Too many initialize icons");
  });

  it("bounds nested size arrays even when the icon count is small", () => {
    const request = initialize([{ src: "https://example.com/icon.png", sizes: Array(MAX_ICON_SIZES + 1).fill(null) }]);
    expect(initializeMetadataError(request)).toBe("Too many initialize icon sizes");
  });

  it("rejects one icon above the boundary", () => {
    expect(initializeMetadataError(initialize(Array(MAX_INITIALIZE_ICONS + 1).fill(null)))).toBe("Too many initialize icons");
  });

  it.each([undefined, null, "invalid", {}])("leaves non-array schema validation to the SDK %#", icons => {
    const request = initialize(icons);
    expect(initializeMetadataError(request)).toBeUndefined();
    expect(InitializeRequestSchema.safeParse(request).success).toBe(icons === undefined);
  });

  it.each([null, [], {}, { method: "tools/list" }, { method: "initialize", params: null }])("does not alter unrelated or malformed envelopes %#", body => {
    expect(initializeMetadataError(body)).toBeUndefined();
  });
});
