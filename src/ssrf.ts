import { withSpan } from "./trace.js";
/**
 * EYEDIA — SSRF-safe HTTP client
 *
 * Shared by MCP server (server.ts) and A2A handler (a2a.ts).
 *
 * Protections:
 * - IPv4 private ranges (RFC 1918, loopback, link-local, CGN, reserved)
 * - IPv6 private ranges (::1, fc00::/7, fe80::/10 full range)
 * - IPv4-mapped IPv6 in both dotted (::ffff:127.0.0.1) and hex (::ffff:7f00:1) notation
 * - DNS resolution before fetch, pinned to validated IP (prevents DNS rebinding)
 * - Every redirect hop re-validated
 * - Protocol restricted to http/https
 * - Response size capped
 */

import fetch from "node-fetch";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

export type FetchResult = { ok: boolean; status: number; text: string; contentType?: string };

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_REDIRECTS = 5;

// ─── IP Validation ──────────────────────────────────────────────────────────

function ipToLong(ip: string): number {
  return ip.split(".").reduce((acc, octet) => ((acc << 8) | parseInt(octet, 10)) >>> 0, 0) >>> 0;
}

const PRIVATE_IPV4_RANGES: [string, number][] = [
  ["0.0.0.0",         8],  // this network
  ["10.0.0.0",        8],  // RFC 1918
  ["100.64.0.0",     10],  // shared/CGN
  ["127.0.0.0",       8],  // loopback
  ["168.63.129.16",   32], // Azure platform virtual address
  ["169.254.0.0",    16],  // link-local / cloud metadata (169.254.169.254)
  ["172.16.0.0",     12],  // RFC 1918
  ["192.168.0.0",    16],  // RFC 1918
  ["198.18.0.0",     15],  // benchmarking
  ["224.0.0.0",       4],  // multicast
  ["240.0.0.0",       4],  // reserved
  ["255.255.255.255", 32], // broadcast
];

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv6(ip)) {
    const lower = new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();

    // Unspecified, multicast and deprecated site-local addresses.
    if (lower === "::" || lower.startsWith("ff") || /^fe[c-f]/.test(lower)) return true;

    // Loopback
    if (lower === "::1") return true;

    // ULA fc00::/7 (fc00::–fdff::)
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;

    // Link-local fe80::/10 (fe80::–febf::)
    if (/^fe[89ab]/i.test(lower)) return true;

    // IPv4-mapped — dotted notation: ::ffff:127.0.0.1
    const v4mappedDotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4mappedDotted) return isPrivateIp(v4mappedDotted[1]);

    // IPv4-mapped — hex notation: ::ffff:7f00:1 (Node normalizes to this form)
    const v4mappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4mappedHex) {
      const high = parseInt(v4mappedHex[1], 16);
      const low = parseInt(v4mappedHex[2], 16);
      const ipv4 = `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
      return isPrivateIp(ipv4);
    }

    return false;
  }

  if (!net.isIPv4(ip)) return true; // unknown format — block

  const n = ipToLong(ip);
  for (const [base, prefix] of PRIVATE_IPV4_RANGES) {
    const mask = prefix === 32 ? 0xffffffff : (~((1 << (32 - prefix)) - 1)) >>> 0;
    if ((n & mask) === (ipToLong(base) & mask)) return true;
  }
  return false;
}

// ─── DNS Resolution with Validation ─────────────────────────────────────────

interface ResolvedTarget {
  address: string;
  family: 4 | 6;
}

async function resolveAndValidate(hostname: string): Promise<ResolvedTarget[]> {
  return withSpan("website.dns", () => resolveAndValidateTarget(hostname));
}
async function resolveAndValidateTarget(hostname: string): Promise<ResolvedTarget[]> {
  hostname = hostname.replace(/^\[|\]$/g, "");
  // Direct IP literal
  if (net.isIP(hostname) !== 0) {
    if (isPrivateIp(hostname)) throw new Error("Access to private IP ranges is not allowed");
    return [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }];
  }

  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Cannot resolve hostname: ${hostname}`);
  }

  if (addresses.length === 0) {
    throw new Error(`No addresses found for hostname: ${hostname}`);
  }

  for (const { address } of addresses) {
    if (isPrivateIp(address)) {
      throw new Error(`Hostname resolves to a private address (${address})`);
    }
  }

  return addresses.map(a => ({ address: a.address, family: a.family as 4 | 6 }));
}

// ─── Pinned Fetch (DNS rebinding protection) ───────────────────────────────
// Resolves DNS once, validates all IPs, then pins the connection to the
// validated address. The hostname is never re-resolved by the HTTP client.

function createPinnedAgent(
  protocol: string,
  targets: ResolvedTarget[]
): http.Agent | https.Agent {
  const target = targets[0];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lookup = (_hostname: string, options: any, callback: any): void => {
    // Handle both (hostname, callback) and (hostname, options, callback) signatures.
    // node-fetch calls with {all: true} and expects an array result in that case.
    if (typeof options === "function") {
      options(null, target.address, target.family);
    } else if (options?.all) {
      callback(null, [{ address: target.address, family: target.family }]);
    } else {
      callback(null, target.address, target.family);
    }
  };

  return protocol === "https:"
    ? new https.Agent({ lookup })
    : new http.Agent({ lookup });
}

// ─── Public API ─────────────────────────────────────────────────────────────

export async function validateUrl(urlStr: string): Promise<void> {
  const parsed = new URL(urlStr);
  if (parsed.username || parsed.password) throw new Error("URL credentials are not allowed");
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http/https URLs are allowed");
  }
  await resolveAndValidate(parsed.hostname);
}

export function tryFetch(url: string): Promise<FetchResult> {
  return withSpan("website.fetch", () => fetchWebsite(url));
}
async function fetchWebsite(url: string): Promise<FetchResult> {
  let currentUrl: string;
  try {
    currentUrl = new URL(url).toString();
  } catch {
    return { ok: false, status: 0, text: "Invalid URL" };
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = new URL(currentUrl);

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, status: 0, text: "Only http/https URLs are allowed" };
    }

    if (parsed.username || parsed.password) return { ok: false, status: 0, text: "URL credentials are not allowed" };

    // Resolve DNS and validate — returns pinnable addresses
    let targets: ResolvedTarget[];
    try {
      targets = await resolveAndValidate(parsed.hostname);
    } catch (e) {
      return { ok: false, status: 0, text: String((e as Error).message) };
    }

    // Create agent pinned to validated IP (prevents DNS rebinding)
    const agent = createPinnedAgent(parsed.protocol, targets);

    let res: Awaited<ReturnType<typeof fetch>>;
    try {
      res = await fetch(currentUrl, {
        signal: AbortSignal.timeout(8000),
        redirect: "manual",
        agent,
      });
    } catch {
      agent.destroy();
      return { ok: false, status: 0, text: "" };
    }
    // Note: do NOT destroy agent here — the body stream still needs the connection.

    // Follow redirects with re-validation
    if (res.status >= 300 && res.status < 400) {
      agent.destroy();
      const location = res.headers.get("location");
      if (!location) return { ok: false, status: res.status, text: "" };
      currentUrl = new URL(location, currentUrl).toString();
      continue; // next hop will re-validate
    }

    if (!res.ok) {
      agent.destroy();
      return { ok: false, status: res.status, text: "" };
    }

    // Read body with size cap
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of res.body as AsyncIterable<Buffer>) {
        total += chunk.length;
        chunks.push(chunk);
        if (total >= MAX_RESPONSE_BYTES) break;
      }
    } catch {
      return { ok: false, status: res.status, text: "" };
    } finally {
      agent.destroy();
    }
    return {
      ok: true,
      status: res.status,
      text: Buffer.concat(chunks).toString("utf-8"),
      contentType: res.headers?.get?.("content-type") ?? undefined,
    };
  }

  return { ok: false, status: 0, text: "Too many redirects" };
}
