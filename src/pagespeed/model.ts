import { z } from "zod";
import { reportIdSchema, timestampSchema } from "../validation.js";
const metric = z.number().finite().nonnegative().nullable();
const field = z.object({ available: z.boolean(), scope: z.enum(["url", "origin"]), metrics: z.record(z.string(), metric), core_web_vitals: z.enum(["passed", "failed"]).nullable() });
export const normalizedSchema = z.object({
  scores: z.object({ performance: metric, accessibility: metric, best_practices: metric, seo: metric }),
  lab_data: z.record(z.string(), metric),
  field_data: z.object({ available: z.boolean(), url: field, origin: field }),
  opportunities: z.array(z.object({ id: z.string(), title: z.string(), score: metric, estimated_savings_ms: metric, estimated_savings_bytes: metric, metric_savings: z.record(z.string(), metric).nullable() })),
  diagnostics: z.array(z.object({ id: z.string(), title: z.string(), numeric_value: metric, numeric_unit: z.string().nullable() })),
  measurement_at: timestampSchema().nullable().default(null),
  lighthouse_version: z.string().nullable(),
});
export const reportSchema = normalizedSchema.extend({
  status: z.literal("success"), report_id: reportIdSchema, url: z.string(), url_key: z.string(),
  strategy: z.enum(["mobile", "desktop"]), source: z.literal("google_pagespeed_insights"),
  analyzed_at: z.string(), expires_at: z.string(), cached: z.boolean(), resource_uri: z.string(),
});
// Delivery describes this response, never the persisted measurement's creation history.
export const deliverySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new_measurement"), new_measurement: z.literal(true) }),
  z.object({ kind: z.enum(["cache_hit", "deduplicated", "stored_report"]), new_measurement: z.literal(false) }),
]);
export const analysisResultSchema = reportSchema.extend({ delivery: deliverySchema }).meta({
  // Preserve the published schema: measurement_at is optional for older stored reports.
  required: [...Object.keys(reportSchema.shape).filter(key => key !== "measurement_at"), "delivery"],
});
export type AnalysisResult = z.infer<typeof analysisResultSchema>;
export function storedReportResult(report: Report): AnalysisResult {
  return { ...report, delivery: { kind: "stored_report", new_measurement: false } };
}
export type Normalized = z.infer<typeof normalizedSchema>;
export type Report = z.infer<typeof reportSchema>;
export type StoredReport = { owner: string; report: Report };
