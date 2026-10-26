import { describe, it, expect, vi } from 'vitest';
import { dispatchSessionInfo, extractSessionInfoFromYtcfg, initSessionTracking } from './dispatchSessionInfo';
import type { YtWindow } from '../../shared/types';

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


describe('stable account identity extraction', () => {
  const config = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });

  it('preserves the complete opaque datasync identity and optional display name', () => {
    expect(extractSessionInfoFromYtcfg(config({
      SESSION_INDEX: '2', DATASYNC_ID: 'delegated||user', USER_ACCOUNT_NAME: 'Work account',
    }))).toMatchObject({ sessionIndex: 2, dataSyncId: 'delegated||user', accountName: 'Work account' });
  });

  it('does not coerce object identities or names into account keys', () => {
    const session = extractSessionInfoFromYtcfg(config({
      SESSION_INDEX: '0', DATASYNC_ID: {}, USER_ACCOUNT_NAME: {},
    }));
    expect(session?.dataSyncId).toBeUndefined();
    expect(session?.accountName).toBeUndefined();
  });

  it.each(['invalid', -1, 1.5, Infinity, {}])('rejects malformed account index %s', value => {
    expect(extractSessionInfoFromYtcfg(config({ SESSION_INDEX: value, DATASYNC_ID: 'profile||' }))).toBeNull();
  });

  it('rejects an oversized identity rather than truncating it into another key', () => {
    expect(extractSessionInfoFromYtcfg(config({ SESSION_INDEX: 0, DATASYNC_ID: 'a'.repeat(257) }))).toBeNull();
  });

  it('does not expose an anonymous config namespace as a signed-in profile', () => {
    expect(extractSessionInfoFromYtcfg(config({ DATASYNC_ID: 'anonymous||' }))?.dataSyncId).toBeUndefined();
  });
});

it('publishes an available profile before DOMContentLoaded and resamples late bootstrap config', () => {
  const win = window as unknown as YtWindow;
  const previous = win.ytcfg;
  const state = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
  // Do not install persistent lifecycle listeners in this bootstrap timing test.
  const documentListener = vi.spyOn(document, 'addEventListener').mockImplementation(() => {});
  const windowListener = vi.spyOn(window, 'addEventListener').mockImplementation(() => {});
  const dispatch = vi.spyOn(document, 'dispatchEvent');
  const sessionEvents = () => new Set(dispatch.mock.calls
    .map(([event]) => event).filter(event => event.type === 'YTWL_SESSION_READY'));
  try {
    win.ytcfg = { get: key => ({ SESSION_INDEX: '0', DATASYNC_ID: 'early-bootstrap||' })[key] };
    initSessionTracking();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'YTWL_SESSION_READY' }));
    const count = sessionEvents().size;
    dispatchSessionInfo();
    expect(sessionEvents().size).toBe(count);
    win.ytcfg = { get: key => ({ SESSION_INDEX: '1', DATASYNC_ID: 'late-bootstrap||' })[key] };
    dispatchSessionInfo();
    expect(sessionEvents().size).toBe(count + 1);
  } finally {
    win.ytcfg = previous;
    state.mockRestore();
    documentListener.mockRestore();
    windowListener.mockRestore();
    dispatch.mockRestore();
  }
});


it('preserves native operation when reading ytcfg throws', () => {
  expect(extractSessionInfoFromYtcfg({ get: () => { throw new Error('unavailable'); } })).toBeNull();
});
