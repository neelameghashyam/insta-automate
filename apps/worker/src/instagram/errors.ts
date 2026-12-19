/** A parsed Graph API error. See https://developers.facebook.com/docs/graph-api/guides/error-handling */
export class GraphError extends Error {
  constructor(
    message: string,
    public readonly code: number | null,
    public readonly subcode: number | null,
    public readonly type: string | null,
    public readonly isTransient: boolean,
    public readonly httpStatus: number,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

/** Network-level failure (timeout, DNS, connection reset): outcome of the request is unknown. */
export class GraphNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GraphNetworkError";
  }
}

export type ErrorClass = "TRANSIENT" | "RATE_LIMIT" | "AUTH" | "PERMANENT";

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);
const TRANSIENT_CODES = new Set([1, 2]);

export function classifyError(err: unknown): ErrorClass {
  if (err instanceof GraphNetworkError) return "TRANSIENT";
  if (err instanceof GraphError) {
    if (err.code === 190 || err.code === 102 || err.code === 10 || (err.code !== null && err.code >= 200 && err.code <= 299)) {
      return "AUTH";
    }
    if (err.code !== null && RATE_LIMIT_CODES.has(err.code)) return "RATE_LIMIT";
    // 9 = "Application request limit reached" / content publishing limit.
    if (err.code === 9 && err.subcode === 2207042) return "RATE_LIMIT";
    if (err.isTransient || (err.code !== null && TRANSIENT_CODES.has(err.code)) || err.httpStatus >= 500) return "TRANSIENT";
    return "PERMANENT";
  }
  // Unknown errors (bugs, DB failures) are treated as transient so they get retried with backoff.
  return "TRANSIENT";
}

/** User-facing message for an error, never including tokens. */
export function describeError(err: unknown): string {
  if (err instanceof GraphError) return `Instagram error ${err.code ?? ""}${err.subcode ? `/${err.subcode}` : ""}: ${err.message}`.trim();
  if (err instanceof GraphNetworkError) return `Could not reach Instagram: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
