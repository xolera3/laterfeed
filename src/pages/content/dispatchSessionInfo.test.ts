import { afterEach, describe, it, expect, vi } from 'vitest';
import { dispatchSessionInfo, extractSessionInfoFromInitialData, extractSessionInfoFromYtcfg, initSessionTracking } from './dispatchSessionInfo';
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

    expect(extractSessionInfoFromYtcfg(mockYtcfg({ SESSION_INDEX: '0', DATASYNC_ID: 'brand1||user', DELEGATED_SESSION_ID: 'brand1' }))).toEqual({
      sessionIndex: 0,
      dataSyncId: 'brand1||user',
      delegatedSessionId: 'brand1',
    });
  });

  it('does not interpret an empty account index as logout', () => {
    const mockYtcfg = (data: Record<string, unknown>) => ({
      get: (key: string) => data[key],
    });

    expect(extractSessionInfoFromYtcfg(mockYtcfg({ SESSION_INDEX: '', DELEGATED_SESSION_ID: '' }))).toBeNull();
  });

  it('does not interpret missing configuration as logout', () => {
    const mockYtcfg = (data: Record<string, unknown>) => ({
      get: (key: string) => data[key],
    });

    expect(extractSessionInfoFromYtcfg(mockYtcfg({}))).toBeNull();
  });

  it('recognizes explicit signed-out configuration without trusting stale identity fields', () => {
    expect(extractSessionInfoFromYtcfg({ get: key => ({
      LOGGED_IN: false, SESSION_INDEX: '0', DATASYNC_ID: 'old-account||',
    })[key] })).toEqual({ sessionIndex: null });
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
    expect(extractSessionInfoFromYtcfg(config({
      SESSION_INDEX: '0', DATASYNC_ID: {}, USER_ACCOUNT_NAME: {},
    }))).toBeNull();
    expect(extractSessionInfoFromYtcfg(config({
      SESSION_INDEX: '0', DATASYNC_ID: 'profile||', USER_ACCOUNT_NAME: {},
    }))?.accountName).toBeUndefined();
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

function initialData(dataSyncId = 'profile||', sessionIndex = 0) {
  return { responseContext: {
    mainAppWebResponseContext: { loggedOut: false, datasyncId: dataSyncId },
    webResponseContextExtensionData: { ytConfigData: { sessionIndex } },
  } };
}

describe('initial payload identity', () => {
  it('extracts profile and routing index from the captured responseContext paths', () => {
    expect(extractSessionInfoFromInitialData(initialData('delegated||user', 2)))
      .toEqual({ sessionIndex: 2, dataSyncId: 'delegated||user' });
  });

  it('recognizes an explicit signed-out response without requiring an account index', () => {
    expect(extractSessionInfoFromInitialData({ responseContext: {
      mainAppWebResponseContext: { loggedOut: true },
    } })).toEqual({ sessionIndex: null });
  });

  it.each([
    undefined, {},
    { responseContext: { mainAppWebResponseContext: { loggedOut: false, datasyncId: 'profile||' } } },
    { responseContext: { mainAppWebResponseContext: { loggedOut: false },
      webResponseContextExtensionData: { ytConfigData: { sessionIndex: 0 } } } },
    initialData(''), initialData('profile||', -1), initialData('profile||', 0.5),
    initialData('profile||', Number.MAX_SAFE_INTEGER + 1),
  ])('leaves an incomplete or invalid response unresolved: %j', data => {
    expect(extractSessionInfoFromInitialData(data)).toBeNull();
  });
});

describe('document profile reporting', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses the payload immediately despite empty config and authorizes only its own cache', async () => {
    vi.resetModules();
    const tracking = await import('./dispatchSessionInfo');
    const { isCacheOwnerValid } = await import('./feedModifier');
    const { FeedSessionManager } = await import('./FeedSessionManager');
    const { DEFAULT_SETTINGS } = await import('../../shared/types');
    const win = window as unknown as YtWindow;
    const previous = win.ytcfg;
    const events = vi.spyOn(document, 'dispatchEvent');
    const reports = () => [...new Set(events.mock.calls.map(([event]) => event)
      .filter(event => event.type === 'YTWL_SESSION_READY'))];
    try {
      win.ytcfg = { get: () => undefined };
      tracking.dispatchSessionInfo();
      expect(reports()).toHaveLength(0);
      tracking.dispatchSessionInfo(initialData());
      expect(reports()).toHaveLength(1);
      expect(tracking.getCurrentSessionInfo()).toEqual({ sessionIndex: 0, dataSyncId: 'profile||', routingReady: false });
      const context = {
        currentPage: 'home' as const,
        feedSession: new FeedSessionManager(),
        bridgeData: { videos: [], settings: DEFAULT_SETTINGS, settingsAccountId: 'profile||',
          cachePlaylistId: 'WL', cacheOwnerDataSyncId: 'profile||', cacheOwnerSessionIndex: 0,
          cacheStatus: 'ready' as const, cacheOwnerDelegatedSessionId: undefined },
      };
      expect(isCacheOwnerValid(context)).toBe(true);
      context.bridgeData.cacheOwnerDataSyncId = 'other||';
      expect(isCacheOwnerValid(context)).toBe(false);
      tracking.dispatchSessionInfo();
      expect(reports()).toHaveLength(1);
    } finally { win.ytcfg = previous; }
  });

  it('takes identity from each new payload and supplements only a matching config', async () => {
    vi.resetModules();
    const tracking = await import('./dispatchSessionInfo');
    const win = window as unknown as YtWindow;
    const previous = win.ytcfg;
    try {
      win.ytcfg = { get: key => ({ SESSION_INDEX: '2', DATASYNC_ID: 'delegated||user',
        DELEGATED_SESSION_ID: 'delegated', USER_ACCOUNT_NAME: 'Work' })[key] };
      tracking.dispatchSessionInfo(initialData('delegated||user', 2));
      expect(tracking.getCurrentSessionInfo()).toEqual({ sessionIndex: 2, dataSyncId: 'delegated||user',
        delegatedSessionId: 'delegated', accountName: 'Work', routingReady: true });
      tracking.dispatchSessionInfo(initialData('other||', 1));
      expect(tracking.getCurrentSessionInfo()).toEqual({ sessionIndex: 1, dataSyncId: 'other||', routingReady: false });
      tracking.dispatchSessionInfo({ responseContext: { mainAppWebResponseContext: { loggedOut: true } } });
      expect(tracking.getCurrentSessionInfo()).toEqual({ sessionIndex: null, routingReady: true });
    } finally { win.ytcfg = previous; }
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

it('re-dispatches session info on repeated SESSION_INFO_REQUEST_EVENT handshakes', async () => {
  vi.resetModules();
  const { SESSION_INFO_EVENT, SESSION_INFO_REQUEST_EVENT } = await import('../../shared/bridge');
  const tracking = await import('./dispatchSessionInfo');
  const win = window as unknown as YtWindow;
  const previous = win.ytcfg;
  const onSession = vi.fn();
  document.addEventListener(SESSION_INFO_EVENT, onSession);
  try {
    win.ytcfg = { get: key => ({ SESSION_INDEX: '0', DATASYNC_ID: 'reloaded-profile||' })[key] };
    tracking.initSessionTracking();
    const afterInit = onSession.mock.calls.length;
    document.dispatchEvent(new CustomEvent(SESSION_INFO_REQUEST_EVENT));
    document.dispatchEvent(new CustomEvent(SESSION_INFO_REQUEST_EVENT));
    expect(onSession).toHaveBeenCalledTimes(afterInit + 2);
  } finally {
    document.removeEventListener(SESSION_INFO_EVENT, onSession);
    win.ytcfg = previous;
  }
});
