import { AsyncLocalStorage } from "node:async_hooks";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage, RequestId } from "@modelcontextprotocol/sdk/types.js";
import { childTrace, createTrace, currentTrace, mcpOperation, resultStatus, runWithTrace, startSpan } from "./trace.js";

/** Public Transport decorator; no SDK internals, session context or wire metadata mutation. */
export function traceTransport(transport: Transport, mode: "stdio" | "streamable_http"): Transport {
  const pending = new Set<{ id: RequestId; finish: ReturnType<typeof startSpan>; timer: NodeJS.Timeout }>();
  const decorated: Transport = {
    get sessionId() { return transport.sessionId; },
    setProtocolVersion: transport.setProtocolVersion?.bind(transport),
    async start() {
      transport.onclose = () => {
        for (const entry of pending) { clearTimeout(entry.timer); entry.finish("cancelled"); }
        pending.clear(); decorated.onclose?.();
      };
      transport.onerror = error => decorated.onerror?.(error);
      transport.onmessage = (message, extra) => {
        if (!("method" in message)) { decorated.onmessage?.(message, extra); return; }
        if (message.method === "notifications/cancelled") {
          const id = (message.params as { requestId?: RequestId } | undefined)?.requestId;
          for (const entry of pending) if (entry.id === id) { clearTimeout(entry.timer); entry.finish("cancelled"); pending.delete(entry); }
        }
        const parent = mode === "streamable_http" ? currentTrace() : undefined;
        const context = parent ? childTrace(mcpOperation(message.method), parent) : createTrace(mcpOperation(message.method), mode);
        const finish = startSpan(context, mode === "stdio" ? "trace_request" : "trace_span");
        // Metadata lifetime bounded independently of SDK request cancellation semantics.
        const entry = "id" in message ? { id: message.id, finish, timer: setTimeout(() => { finish("timeout"); pending.delete(entry!); }, 900_000) } : undefined;
        entry?.timer.unref();
        if (entry) pending.add(entry);
        const end = (status: Parameters<typeof finish>[0]) => {
          if (entry) { clearTimeout(entry.timer); pending.delete(entry); }
          finish(status);
        };
        // Response send runs in the request's ALS continuation, not a session-wide map.
        runWithTrace(context, () => {
          completions.run(end, () => {
            try { decorated.onmessage?.(message, extra); if (!("id" in message)) end("success"); }
            catch (error) { end("failure"); throw error; }
          });
        });
      };
      await transport.start();
    },
    async send(message: JSONRPCMessage, options) {
      const end = completions.getStore();
      try {
        await transport.send(message, options);
        if ("id" in message && !("method" in message)) end?.("error" in message ? "failure" : resultStatus(message.result));
      } catch (error) { end?.("failure"); throw error; }
    },
    async close() { await transport.close(); },
  };
  return decorated;
}
// Function-local lifecycles are isolated by ALS just like immutable trace metadata.
const completions = new AsyncLocalStorage<(status: "success" | "failure" | "timeout" | "cancelled") => void>();
