/**
 * Error classification for Watch Later sync operations.
 *
 * Implements YouTube's internal FetchMachine (kG/vSk) classification:
 *   Type 1 (Network):   TypeError (Chrome "Failed to fetch", Firefox "NetworkError"), request timeout
 *   Type 2 (Transient): HTTP 429 (Too Many Requests), 503 (Service Unavailable), 504 (Gateway Timeout)
 *   Type 3 (Fatal):     HTTP 400/401/403/404/500/502, alert errors, missing auth, schema drift
 *
 * Retry criterion: Type 1 || Type 2 -> retryable; Type 3 -> fatal (no retry)
 */

const HTTP_STATUS_PATTERN = /(?:failed with status code|status code:?)\s*(\d{3})\b/i;
const RETRYABLE_HTTP_STATUSES = new Set([429, 503, 504]);

/**
 * Extracts a 3-digit HTTP status code from an error or its message.
 * Safely ignores numbers present elsewhere in request URLs.
 */
export function extractHttpStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null) {
    if ('status' in error && typeof (error as { status: unknown }).status === 'number') {
      return (error as { status: number }).status;
    }
    if ('statusCode' in error && typeof (error as { statusCode: unknown }).statusCode === 'number') {
      return (error as { statusCode: number }).statusCode;
    }
  }

  if (error instanceof Error) {
    const match = error.message.match(HTTP_STATUS_PATTERN);
    return match ? Number(match[1]) : null;
  }

  return null;
}

export function isNetworkSyncError(error: unknown): boolean {
  return error instanceof TypeError && /Failed to fetch|NetworkError|Network error/i.test(error.message);
}

/**
 * Determines whether a sync error is transient and eligible for short bounded retries.
 * Returns false for non-retryable client errors (4xx except 429), fatal server errors (500, 502),
 * missing authentication credentials, and structural parsing mismatches.
 */
export function isTransientSyncError(error: unknown): boolean {
  // Type 1: Network failure or client timeout
  if (isNetworkSyncError(error)) return true;
  if (
    error instanceof Error &&
    (error.name === 'TimeoutError' || /timed?\s*out|timeout/i.test(error.message))
  ) {
    return true;
  }

  // Type 2: Transient HTTP status (YouTube: 429, 503, 504)
  const status = extractHttpStatus(error);
  if (status !== null && RETRYABLE_HTTP_STATUSES.has(status)) {
    return true;
  }

  // Type 3: Everything else (400, 401, 403, 404, 500, 502, alert errors, missing cookie, etc.)
  return false;
}
