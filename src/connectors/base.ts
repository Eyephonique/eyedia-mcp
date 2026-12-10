export interface Connector<T> {
  analyze(url: string, strategy: "mobile" | "desktop"): Promise<T>;
}
export class ConnectorError extends Error {
  constructor(public code: string, public retryAfter?: number) { super(code); }
}
