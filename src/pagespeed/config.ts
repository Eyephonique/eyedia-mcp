import { ConnectorError } from "../connectors/base.js";

function integer(name: string, fallback: number, max: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ConnectorError("connector_not_configured", undefined, { stage: "config", causeCode: name });
  }
  return value;
}
export function pageSpeedConfig() {
  return {
    enabled: process.env.PAGESPEED_ENABLED !== "false",
    apiKey: process.env.PAGESPEED_API_KEY ?? "",
    timeout: integer("PAGESPEED_TIMEOUT_SECONDS", 120, 300) * 1000,
    totalTimeout: integer("PAGESPEED_TOTAL_TIMEOUT_SECONDS", 180, 600) * 1000,
    ttl: integer("PAGESPEED_CACHE_TTL_SECONDS", 3600, 86400) * 1000,
    retries: (() => {
      const n = Number(process.env.PAGESPEED_MAX_RETRIES ?? 2);
      if (!Number.isInteger(n) || n < 0 || n > 5) {
        throw new ConnectorError("connector_not_configured", undefined, { stage: "config", causeCode: "PAGESPEED_MAX_RETRIES" });
      }
      return n;
    })(),
    rate: integer("PAGESPEED_RATE_LIMIT_PER_MINUTE", 2, 60),
    retention: integer("PAGESPEED_REPORT_RETENTION_DAYS", 90, 365) * 86400000,
    concurrency: integer("PAGESPEED_MAX_CONCURRENT_REQUESTS", 2, 10),
    dailyQuota: integer("PAGESPEED_DAILY_API_BUDGET", 100, 100000),
    maxReports: integer("PAGESPEED_MAX_REPORTS", 10000, 100000),
    storePath: process.env.PAGESPEED_STORE_PATH ?? "./data/pagespeed.sqlite",
  };
}
export type PageSpeedConfig = ReturnType<typeof pageSpeedConfig>;
