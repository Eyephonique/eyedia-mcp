export interface Connector<T> {
  analyze(url: string, strategy: "mobile" | "desktop"): Promise<T>;
}
export interface ConnectorErrorDetails {
  stage?: string;
  causeCode?: string;
}
export class ConnectorError extends Error {
  constructor(
    public code: string,
    public retryAfter?: number,
    public details?: ConnectorErrorDetails,
  ) {
    super(code);
  }
}
