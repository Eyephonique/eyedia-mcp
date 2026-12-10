import { z } from "zod";

// Preserve the Zod 3 UUID contract (hex groups, without version/variant checks).
// Metadata retains the previously advertised JSON Schema format.
export const reportIdSchema = z.guid().meta({ format: "uuid", pattern: undefined });

// Zod 3 allowed omitted seconds and compact offsets; Zod 4's datetime no longer does.
// Keep leap-year/day validation, hour/minute/second ranges and the existing offset policy.
const dateSource = z.regexes.date.source.slice(1, -1);
export function timestampSchema(offset = false) {
  const time = String.raw`([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?`;
  const zone = offset ? String.raw`(Z|[+-]\d{2}:?\d{2})` : "Z";
  return z.string().regex(new RegExp(`^${dateSource}T${time}${zone}$`))
    .meta({ format: "date-time", pattern: undefined });
}
