import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { reportIdSchema, timestampSchema } from "./validation.js";
import { normalizeResponse } from "./connectors/pagespeed.js";
import { fixture } from "./pagespeed/fixture.test-helper.js";

describe("preserved scalar validation boundaries", () => {
  it.each(["00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff", "12345678-1234-1234-1234-123456789abc"])("accepts legacy report UUID %s", value => expect(reportIdSchema.parse(value)).toBe(value));
  it.each(["", "not-a-uuid", "12345678-1234-1234-1234-123456789abg"])("rejects malformed report UUID %s", value => expect(reportIdSchema.safeParse(value).success).toBe(false));
  it.each(["2026-12-09T12:00Z", "2026-12-09T12:00:00Z", "2024-02-29T23:59:59.123Z"])("accepts legacy UTC timestamp %s", value => expect(timestampSchema().parse(value)).toBe(value));
  it.each(["2026-02-29T12:00Z", "2026-02-30T12:00:00Z", "2026-12-09T24:00Z", "2026-12-09T12:60Z", "2026-12-09T12:00", "2026-12-09T12:00:00+01:00"])("rejects invalid/non-UTC timestamp %s", value => expect(timestampSchema().safeParse(value).success).toBe(false));
  it.each(["2026-12-09T12:00+0100", "2026-12-09T12:00:00+01:00"])("retains provider offset timestamp %s", fetchTime => {
    expect(timestampSchema(true).safeParse(fetchTime).success).toBe(true);
    const raw = fixture(); raw.lighthouseResult.fetchTime = fetchTime;
    expect(normalizeResponse(raw).measurement_at).toBe(new Date(fetchTime).toISOString());
  });
  it.each([-1, NaN, Infinity, "123"])("rejects invalid provider numeric metric %s", value => {
    const raw = fixture(); raw.lighthouseResult.audits["largest-contentful-paint"].numericValue = value as number;
    expect(() => normalizeResponse(raw)).toThrow("invalid_api_response");
  });
});

it("rejects oversized constrained arrays/sets before running per-item refinements", () => {
  for (const kind of ["array", "set"] as const) {
    const refine = vi.fn(() => true);
    const item = z.string().refine(refine);
    const schema = kind === "array" ? z.array(item).max(10) : z.set(item).max(10);
    const values = Array.from({ length: 11 }, (_, i) => String(i));
    const result = schema.safeParse(kind === "array" ? values : new Set(values));
    expect(result.success).toBe(false);
    expect(refine).not.toHaveBeenCalled();
  }
});
