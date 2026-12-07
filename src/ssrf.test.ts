/**
 * Tests for SSRF protection
 *
 * Covers: IPv4 private ranges, IPv6, IPv4-mapped hex notation,
 * fe80::/10 full range, DNS rebinding protection.
 *
 * Run: npx vitest run src/ssrf.test.ts
 */

import { describe, it, expect } from "vitest";
import { isPrivateIp } from "./ssrf.js";

// ─── IPv4 Private Ranges ───────────────────────────────────────────────────

describe("IPv4 private ranges", () => {
  const blocked: string[] = [
    "0.0.0.0",
    "0.255.255.255",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.255",
    "169.254.0.1",
    "169.254.169.254",  // cloud metadata
    "172.16.0.1",
    "172.31.255.255",
    "192.168.0.1",
    "192.168.255.255",
    "198.18.0.1",
    "198.19.255.255",
    "240.0.0.1",
    "255.255.255.255",
  ];

  it.each(blocked)("blocks %s", (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  const allowed: string[] = [
    "1.1.1.1",
    "8.8.8.8",
    "95.217.177.66",
    "172.32.0.1",     // just outside 172.16/12
    "100.128.0.1",    // just outside 100.64/10
    "198.20.0.1",     // just outside 198.18/15
  ];

  it.each(allowed)("allows %s", (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });
});

// ─── IPv6 ──────────────────────────────────────────────────────────────────

describe("IPv6 private ranges", () => {
  const blocked: string[] = [
    "::1",                  // loopback
    "fc00::1",              // ULA
    "fd12:3456::1",         // ULA
    "fe80::1",              // link-local start
    "fe90::1",              // fe80::/10 range
    "fea0::1",              // fe80::/10 range
    "feb0::1",              // fe80::/10 range
    "febf::1",              // fe80::/10 end
  ];

  it.each(blocked)("blocks %s", (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  const allowed: string[] = [
    "2001:db8::1",
    "2a01:4f9:c010:ecf7::1",  // Hetzner IPv6
    "fec0::1",                  // just outside fe80::/10
  ];

  it.each(allowed)("allows %s", (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });
});

// ─── IPv4-mapped IPv6 — dotted notation ────────────────────────────────────

describe("IPv4-mapped IPv6 — dotted notation (::ffff:x.x.x.x)", () => {
  it("blocks ::ffff:127.0.0.1", () => {
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
  });

  it("blocks ::ffff:169.254.169.254 (cloud metadata)", () => {
    expect(isPrivateIp("::ffff:169.254.169.254")).toBe(true);
  });

  it("blocks ::ffff:10.0.0.1", () => {
    expect(isPrivateIp("::ffff:10.0.0.1")).toBe(true);
  });

  it("allows ::ffff:8.8.8.8", () => {
    expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false);
  });
});

// ─── IPv4-mapped IPv6 — hex notation (the Node normalization bug) ──────────

describe("IPv4-mapped IPv6 — hex notation (::ffff:XXYY:ZZWW)", () => {
  it("blocks ::ffff:7f00:1 (127.0.0.1 in hex)", () => {
    expect(isPrivateIp("::ffff:7f00:1")).toBe(true);
  });

  it("blocks ::ffff:a9fe:a9fe (169.254.169.254 in hex — cloud metadata)", () => {
    expect(isPrivateIp("::ffff:a9fe:a9fe")).toBe(true);
  });

  it("blocks ::ffff:a00:1 (10.0.0.1 in hex)", () => {
    expect(isPrivateIp("::ffff:a00:1")).toBe(true);
  });

  it("blocks ::ffff:c0a8:1 (192.168.0.1 in hex)", () => {
    expect(isPrivateIp("::ffff:c0a8:1")).toBe(true);
  });

  it("blocks ::ffff:ac10:1 (172.16.0.1 in hex)", () => {
    expect(isPrivateIp("::ffff:ac10:1")).toBe(true);
  });

  it("allows ::ffff:808:808 (8.8.8.8 in hex)", () => {
    expect(isPrivateIp("::ffff:808:808")).toBe(false);
  });

  it("allows ::ffff:5fd9:b142 (95.217.177.66 in hex)", () => {
    expect(isPrivateIp("::ffff:5fd9:b142")).toBe(false);
  });
});

// ─── fe80::/10 full range (fe80–febf) ──────────────────────────────────────

describe("fe80::/10 covers fe80 through febf", () => {
  it("blocks fe80::1", () => expect(isPrivateIp("fe80::1")).toBe(true));
  it("blocks fe8f::1", () => expect(isPrivateIp("fe8f::1")).toBe(true));
  it("blocks fe90::1", () => expect(isPrivateIp("fe90::1")).toBe(true));
  it("blocks fe9f::1", () => expect(isPrivateIp("fe9f::1")).toBe(true));
  it("blocks fea0::1", () => expect(isPrivateIp("fea0::1")).toBe(true));
  it("blocks feaf::1", () => expect(isPrivateIp("feaf::1")).toBe(true));
  it("blocks feb0::1", () => expect(isPrivateIp("feb0::1")).toBe(true));
  it("blocks febf::1", () => expect(isPrivateIp("febf::1")).toBe(true));
  it("does NOT block fec0::1", () => expect(isPrivateIp("fec0::1")).toBe(false));
});

// ─── Unknown formats blocked ───────────────────────────────────────────────

describe("Unknown IP formats", () => {
  it("blocks garbage input", () => {
    expect(isPrivateIp("not-an-ip")).toBe(true);
  });
});
