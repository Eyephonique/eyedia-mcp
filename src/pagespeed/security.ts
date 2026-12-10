import { createHash } from "node:crypto";
import { validateUrl } from "../ssrf.js";
import { ConnectorError } from "../connectors/base.js";

// v1 deliberately rejects all query strings: names alone cannot reliably identify secrets.
export function normalizeUrl(input: string): string {
  try {
    if (input.length > 2048 || /[\x00-\x20\\]/.test(input)) throw 0;
    const u = new URL(input);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash || !u.hostname || (u.port && !["80", "443"].includes(u.port))) throw 0;
    if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(u.hostname.replace(/\.$/, ""))) throw 0;
    return u.href;
  } catch { throw new ConnectorError("invalid_public_url"); }
}
export async function publicUrl(input: string): Promise<string> {
  const url = normalizeUrl(input);
  try { await validateUrl(url); } catch { throw new ConnectorError("invalid_public_url"); }
  return url;
}
export function urlKey(url: string): string { return createHash("sha256").update(url).digest("hex"); }
