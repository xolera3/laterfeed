import { describe, it, expect } from 'vitest';
import { extractSessionInfoFromYtcfg } from './dispatchSessionInfo';

describe('extractSessionInfoFromYtcfg', () => {
  it('returns null when ytcfg is missing or malformed', () => {
    expect(extractSessionInfoFromYtcfg(null)).toBeNull();
    expect(extractSessionInfoFromYtcfg(undefined)).toBeNull();
    expect(extractSessionInfoFromYtcfg({})).toBeNull();
  });

  it('extracts numeric sessionIndex and delegatedSessionId when present', () => {
    const mockYtcfg = (data: Record<string, unknown>) => ({
      get: (key: string) => data[key],
    });

    expect(extractSessionInfoFromYtcfg(mockYtcfg({ SESSION_INDEX: '0', DELEGATED_SESSION_ID: 'brand1' }))).toEqual({
      sessionIndex: 0,
      delegatedSessionId: 'brand1',
    });
  });

  it('normalizes empty strings to null sessionIndex and undefined delegatedId', () => {
    const mockYtcfg = (data: Record<string, unknown>) => ({
      get: (key: string) => data[key],
    });

    expect(extractSessionInfoFromYtcfg(mockYtcfg({ SESSION_INDEX: '', DELEGATED_SESSION_ID: '' }))).toEqual({
      sessionIndex: null,
      delegatedSessionId: undefined,
    });
  });

  it('handles missing keys as anonymous session', () => {
    const mockYtcfg = (data: Record<string, unknown>) => ({
      get: (key: string) => data[key],
    });

    expect(extractSessionInfoFromYtcfg(mockYtcfg({}))).toEqual({
      sessionIndex: null,
      delegatedSessionId: undefined,
    });
  });
});
