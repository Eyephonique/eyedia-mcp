import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { createTrace, runWithTrace, singleHeader, startSpan, traceparent } from "./trace.js";

/** An administrator must dedicate a valid API_KEYS credential to the gateway. Default deny. */
export function gatewayVerifier(apiKeys: ReadonlySet<string>, configuredDigest = ""): (req: Request) => boolean {
  const expected = /^[0-9a-f]{64}$/.test(configuredDigest) ? Buffer.from(configuredDigest, "hex") : undefined;
  return req => {
    if (!expected) return false;
    const auth = singleHeader(req.headers, "authorization", req.rawHeaders);
    if (!auth?.startsWith("Bearer ")) return false;
    const key = auth.slice(7).trim();
    if (!apiKeys.has(key)) return false;
    return timingSafeEqual(createHash("sha256").update(key).digest(), expected);
  };
}
export function httpTraceMiddleware(isTrustedGateway: (req: Request) => boolean = () => false) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const transport = req.path === "/a2a" ? "a2a" : "streamable_http";
    const context = createTrace(transport === "a2a" ? "a2a.http" : "http.request", transport,
      singleHeader(req.headers, "traceparent", req.rawHeaders), isTrustedGateway(req));
    res.setHeader("traceparent", traceparent(context)!);
    const finish = startSpan(context, "trace_request");
    // Capture immutable metadata explicitly: completion may run in a transport callback.
    let completed = false;
    res.once("finish", () => { completed = true; if (req.path !== "/health") finish(res.statusCode < 400 ? "success" : "failure"); });
    res.once("close", () => { if (!completed && req.path !== "/health") finish("cancelled"); });
    runWithTrace(context, next);
  };
}
