/** Bounded W3C v00 correlation, not an OpenTelemetry exporter or an authorization layer. */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export const SERVICE = "eyedia-mcp";
export const SERVICE_VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
export type TraceTransport = "streamable_http" | "a2a" | "stdio" | "internal";
export interface TraceContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly requestId: string;
  readonly traceFlags: "00";
  readonly operation: string;
  readonly transport: TraceTransport;
}
const storage = new AsyncLocalStorage<Readonly<TraceContext>>();
const nonzero = (size: number): string => {
  let value: string;
  do { value = randomBytes(size).toString("hex"); } while (/^0+$/.test(value));
  return value;
};
export function parseTraceparent(value: unknown): { traceId: string; parentSpanId: string; sampled: boolean } | undefined {
  // Deliberately v00 only: unknown versions start a new local trace, including ff.
  if (typeof value !== "string" || value.length !== 55) return;
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value);
  if (!match || /^0+$/.test(match[1]) || /^0+$/.test(match[2])) return;
  return { traceId: match[1], parentSpanId: match[2], sampled: (parseInt(match[3], 16) & 1) === 1 };
}
export function singleHeader(headers: Record<string, unknown>, name: string, rawHeaders?: readonly string[]): string | undefined {
  if (rawHeaders) {
    let count = 0;
    for (let i = 0; i < rawHeaders.length; i += 2) if (rawHeaders[i].toLowerCase() === name) count++;
    if (count !== 1) return;
  }
  const value = headers[name];
  return typeof value === "string" ? value : undefined;
}
export function createTrace(operation: string, transport: TraceTransport, incoming?: unknown, trusted = false, requestId = randomUUID()): Readonly<TraceContext> {
  const remote = trusted ? parseTraceparent(incoming) : undefined;
  return Object.freeze({ traceId: remote?.traceId ?? nonzero(16), spanId: nonzero(8), parentSpanId: remote?.parentSpanId, requestId, traceFlags: "00", operation, transport });
}
export const currentTrace = (): Readonly<TraceContext> | undefined => storage.getStore();
export function withoutTrace<T>(work: () => T): T { return storage.exit(work); }
export function runWithTrace<T>(context: Readonly<TraceContext>, work: () => T): T { return storage.run(context, work); }
export function traceparent(context = currentTrace()): string | undefined {
  return context ? `00-${context.traceId}-${context.spanId}-${context.traceFlags}` : undefined;
}
export function traceFields(context = currentTrace()): Record<string, unknown> {
  return { service: SERVICE, service_version: SERVICE_VERSION, ...(context ? {
    trace_id: context.traceId, span_id: context.spanId, parent_span_id: context.parentSpanId ?? null,
    request_id: context.requestId, operation: context.operation, transport: context.transport,
  } : {}) };
}
export function writeStructuredEvent(event: Record<string, unknown>, transport = currentTrace()?.transport): void {
  try {
    const line = JSON.stringify(event);
    if (line.length > 4096) return;
    if (transport === "stdio" || process.env.MODE === "stdio" || process.argv.includes("--stdio")) console.error(line);
    else console.log(line);
  } catch { /* Observability must never break protocol handling. */ }
}
export type SpanStatus = "success" | "failure" | "timeout" | "cancelled";
export function resultStatus(value: unknown): SpanStatus {
  if (value && typeof value === "object") {
    const r = value as Record<string, unknown>;
    if (r.isError === true || r.ok === false || r.error || r.status === "error") return "failure";
  }
  return "success";
}
export function startSpan(context: Readonly<TraceContext>, eventType = "trace_span") {
  const start = performance.now();
  let done = false;
  return (status: SpanStatus): void => {
    if (done) return;
    done = true;
    writeStructuredEvent({ schema_version: "1.3", timestamp: new Date().toISOString(), event_id: randomUUID(),
      event_type: eventType, ...traceFields(context), duration_ms: Math.max(0, Math.round(performance.now() - start)), status }, context.transport);
  };
}
export function childTrace(operation: string, parent: Readonly<TraceContext>): Readonly<TraceContext> {
  return Object.freeze({ ...parent, spanId: nonzero(8), parentSpanId: parent.spanId, operation });
}
/** Preserves sync return types; completion records never contain inputs or results. */
function measured<T>(context: Readonly<TraceContext>, work: () => T, classify: (value: unknown) => SpanStatus, eventType = "trace_span"): T {
  const finish = startSpan(context, eventType);
  return runWithTrace(context, () => {
    try {
      const result = work();
      if (result && typeof (result as { then?: unknown }).then === "function") {
        return Promise.resolve(result).then(value => { finish(classify(value)); return value; }, error => {
          finish(error instanceof Error && (/Timeout|Abort/.test(error.name) || (error as { code?: string }).code === "analysis_deadline_exceeded") ? "timeout" : "failure");
          throw error;
        }) as T;
      }
      finish(classify(result));
      return result;
    } catch (error) { finish("failure"); throw error; }
  });
}
export function withSpan<T>(operation: string, work: () => T, classify: (value: unknown) => SpanStatus = resultStatus): T {
  const parent = currentTrace();
  return parent ? measured(childTrace(operation, parent), work, classify) : work();
}
/** Detached background trace; authorization ALS must also be detached by the caller. */
export function runBackground<T>(operation: string, work: () => T): T {
  return measured(createTrace(operation, "internal"), work, resultStatus, "trace_request");
}
const MCP_OPERATIONS = new Set(["initialize", "notifications/initialized", "notifications/cancelled", "ping", "tools/list", "tools/call", "resources/list", "resources/read", "resources/templates/list", "prompts/list", "prompts/get"]);
export function mcpOperation(method: string): string { return `mcp.${MCP_OPERATIONS.has(method) ? method : "unknown_method"}`; }
