import { it, expect, vi } from "vitest";
import { emitConnectorEvent, setSessionClientInfo, deleteSession } from "../monitoring.js";
it("preserves MCP client provider independently from Google and emits correlation without URLs or keys", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  setSessionClientInfo("ps-monitoring-test", { clientName: "claude-ai", clientVersion: "1", protocolVersion: "2025-11-25" });
  try {
    emitConnectorEvent("connector_api_success", { sessionId: "ps-monitoring-test", requestId: "request", owner: "private-owner-digest" }, { strategy: "mobile", duration_ms: 123, quota_units: 1, report_id: "report" });
    const event = JSON.parse(String(log.mock.calls[0][0]));
    expect(event).toMatchObject({ schema_version: "1.3", provider: "Anthropic", source: "mcp", connector_source: "google_pagespeed_insights", mcp_session_id: "ps-monitoring-test", request_id: "request", duration_ms: 123 });
    expect(event.owner).toBeUndefined(); expect(event.url).toBeUndefined();
    expect(JSON.stringify(event)).not.toContain("private-owner-digest");
  } finally { log.mockRestore(); deleteSession("ps-monitoring-test"); }
});
