import { describe, expect, it } from 'vitest';
import { extractHttpStatus, isTransientSyncError } from './syncErrorClassifier';

describe('extractHttpStatus', () => {
  it('extracts status code from standard InnertubeError message', () => {
    const error = new Error('Request to https://www.youtube.com/youtubei/v1/browse failed with status code 429');
    expect(extractHttpStatus(error)).toBe(429);
  });

  it('extracts status code when error has numeric status property', () => {
    const error = { status: 503, message: 'Service Unavailable' };
    expect(extractHttpStatus(error)).toBe(503);
  });

  it('extracts status code when error has numeric statusCode property', () => {
    const error = { statusCode: 504, message: 'Gateway Timeout' };
    expect(extractHttpStatus(error)).toBe(504);
  });

  it('does not match digits present inside URL paths or query params', () => {
    const error = new Error('Request to https://www.youtube.com/v1234/browse?v=5678 failed with status code 404');
    expect(extractHttpStatus(error)).toBe(404);
  });

  it('returns null when no status code is present in error message', () => {
    const error = new Error('Authentication missing: No SAPISID cookie found');
    expect(extractHttpStatus(error)).toBeNull();
  });

  it('returns null for non-error values', () => {
    expect(extractHttpStatus(null)).toBeNull();
    expect(extractHttpStatus('some string')).toBeNull();
    expect(extractHttpStatus(123)).toBeNull();
  });
});

describe('isTransientSyncError', () => {
  it('identifies Chromium network drop as transient (Type 1)', () => {
    const error = new TypeError('Failed to fetch');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies Firefox network drop as transient (Type 1)', () => {
    const error = new TypeError('NetworkError when attempting to fetch resource.');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies generic network error as transient (Type 1)', () => {
    const error = new TypeError('Network error occurred');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies request timeout as transient (Type 1)', () => {
    const error = new Error('Network request timed out after 30000ms');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies native TimeoutError as transient (Type 1)', () => {
    const error = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies generic connection timeout string as transient (Type 1)', () => {
    const error = new Error('Connection timeout while establishing socket');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies HTTP 429 Too Many Requests as transient (Type 2)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 429');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies HTTP 503 Service Unavailable as transient (Type 2)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 503');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies HTTP 504 Gateway Timeout as transient (Type 2)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 504');
    expect(isTransientSyncError(error)).toBe(true);
  });

  it('identifies object with status 503 as transient (Type 2)', () => {
    expect(isTransientSyncError({ status: 503 })).toBe(true);
    expect(isTransientSyncError({ statusCode: 504 })).toBe(true);
  });

  it('identifies HTTP 400 Bad Request as fatal (Type 3)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 400');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies HTTP 401 Unauthorized as fatal (Type 3)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 401');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies HTTP 403 Forbidden as fatal (Type 3)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 403');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies HTTP 404 Not Found as fatal (Type 3)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 404');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies HTTP 500 Internal Server Error as fatal in YouTube client model (Type 3)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 500');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies HTTP 502 Bad Gateway as fatal in YouTube client model (Type 3)', () => {
    const error = new Error('Request to https://www.youtube.com/v1/browse failed with status code 502');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies missing SAPISID cookie as fatal (Type 3)', () => {
    const error = new Error('Authentication missing: No SAPISID cookie found');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies YouTube in-body alert errors as fatal (Type 3)', () => {
    const error = new Error('The playlist does not exist or is private.');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies empty continuation response as fatal (Type 3)', () => {
    const error = new Error('Got empty continuation response. This is likely the end of the playlist.');
    expect(isTransientSyncError(error)).toBe(false);
  });

  it('identifies unknown objects as fatal (Type 3)', () => {
    expect(isTransientSyncError({ some: 'error' })).toBe(false);
    expect(isTransientSyncError(null)).toBe(false);
    expect(isTransientSyncError(undefined)).toBe(false);
  });
});
