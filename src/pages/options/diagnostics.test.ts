import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as storage from '../../shared/storage';
import { INNERTUBE_CONTEXT_CACHE_KEY } from '../background/innertubeCache';
import { DEFAULT_CLIENT_VERSION } from '../background/remoteConfig';
import { DEFAULT_SETTINGS } from '../../shared/types';
import type { LogEntry } from '../../shared/types';
import { copyDiagnostics, exportDiagnostics, generateDiagnosticsPayload } from './diagnostics';
import { configureStorageAccess } from '../../shared/storageAccess';

vi.mock('../../shared/storage', () => ({
  loadSettings: vi.fn(),
  loadSyncLogs: vi.fn(),
  loadCachedVideos: vi.fn(),
  loadSessionInfo: vi.fn(),
  loadSyncMeta: vi.fn(),
  loadRemoteConfigState: vi.fn(),
  loadSyncProgress: vi.fn(),
}));

const NOW = Date.parse('2026-10-23T12:00:00.000Z');
const PRIVATE_PLAYLIST_ID = 'private-playlist-identifier';
const PRIVATE_ACCOUNT_ID = 'private-delegated-account-id';
const PRIVATE_VIDEO_ID = 'private-video-identifier';
const PRIVATE_VIDEO_TITLE = 'Private video title';
const PRIVATE_CONTEXT_KEY = 'private-innertube-context-key';
const PRIVATE_LATERFEED_TOKEN = 'private-laterfeed-session-token';

const pageReply = {
  pageType: 'home',
  viewport: '1920x1080',
  mainWorldReady: true,
  hasGridRenderer: true,
  page: {
    status: 'ok',
    experiments: { rich_grid_min_item_width: 310, enable_ai_companion: true },
    bridge: true,
    videoCount: 20,
    row: { state: 'visible', attached: true, cardCount: 6 },
    cacheStatus: 'ready',
    mode: 'first-row',
    horizontal: true,
    feedTargetPresent: true,
    nativeChip: false,
    offset: 12,
  },
};

function createChrome() {
  let lastError: { message: string } | undefined;
  let lastErrorReadCount = 0;
  const cookies = vi.fn(async ({ name }: { name: string }) =>
    ['SAPISID', '__Secure-PAPISID', 'APISID'].includes(name) ? { value: `value-for-${name}` } : null,
  );
  const tabs = {
    query: vi.fn((_query: unknown, callback: (result: Array<{ id?: number; active?: boolean; discarded?: boolean; frozen?: boolean }>) => void) => {
      callback([{ id: 4, active: true, discarded: false, frozen: false }]);
    }),
    sendMessage: vi.fn((_id: number, _message: unknown, callback: (response: unknown) => void) => callback(pageReply)),
  };
  const fakeChrome = {
    runtime: {
      getManifest: () => ({ version: '1.2.3' }),
      get lastError() { lastErrorReadCount++; return lastError; },
    },
    tabs,
    storage: {
      local: {
        getBytesInUse: vi.fn(async () => 1024),
        get: vi.fn(async (keys?: string | string[] | null) => {
          const data: Record<string, unknown> = { storageSchemaVersion: 1,
            laterfeedSession: { version: 1, origin: 'https://api.example.test', session: { accessToken: PRIVATE_LATERFEED_TOKEN } },
            [INNERTUBE_CONTEXT_CACHE_KEY]: {
            [PRIVATE_CONTEXT_KEY]: { data: 'private-cache-payload', cachedAt: NOW - 1_000 },
            olderEntry: { data: 'older-cache-payload', cachedAt: NOW - 5_000 },
          } };
          return keys == null ? data : Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(key => key in data).map(key => [key, data[key]]));
        }),
      },
      session: {},
    },
    alarms: { getAll: vi.fn(async () => [{ name: 'watch-later-sync', scheduledTime: NOW + 60_000, periodInMinutes: 30 }]) },
    cookies: { get: cookies },
    setLastError(error: { message: string } | undefined) { lastError = error; },
    getLastErrorReadCount() { return lastErrorReadCount; },
  };
  return fakeChrome;
}

let fakeChrome = createChrome();
const settings = {
  ...DEFAULT_SETTINGS,
  playlistId: PRIVATE_PLAYLIST_ID,
  archivePlaylistId: 'PL_PRIVATE_ARCHIVE_999',
  archivePlaylistTitle: 'Secret Archive Title',
};
const meta = {
  lastQuickSyncTime: NOW - 100_000,
  lastFullSyncTime: NOW - 200_000,
  cachedVideoCount: 2,
  fullSyncFailureCount: 0,
  syncedPlaylistId: PRIVATE_PLAYLIST_ID,
  syncedPlaylistTitle: PRIVATE_VIDEO_TITLE,
};
const cachedVideos = [{
  id: PRIVATE_VIDEO_ID,
  title: PRIVATE_VIDEO_TITLE,
  thumbnailUrl: 'https://private.example/thumbnail.jpg',
  thumbnailWidth: 320,
  thumbnailHeight: 180,
  percentDurationWatched: 90,
}];

function payloadOf(value: string) {
  return JSON.parse(value);
}

function setTabResponse(response: unknown): void {
  fakeChrome.tabs.sendMessage.mockImplementation((_id, _message, callback) => callback(response));
}

beforeEach(() => {
  configureStorageAccess(() => Promise.resolve());
  vi.useRealTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  fakeChrome = createChrome();
  vi.stubGlobal('chrome', fakeChrome);
  vi.stubGlobal('navigator', {
    userAgent: 'Unit Test Browser',
    clipboard: { writeText: vi.fn(async () => undefined) },
  });
  vi.mocked(storage.loadSettings).mockResolvedValue(settings);
  vi.mocked(storage.loadSyncMeta).mockResolvedValue(meta);
  vi.mocked(storage.loadSyncLogs).mockResolvedValue([]);
  vi.mocked(storage.loadCachedVideos).mockResolvedValue(cachedVideos);
  vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: 0, delegatedSessionId: PRIVATE_ACCOUNT_ID });
  vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(null);
  vi.mocked(storage.loadSyncProgress).mockResolvedValue({
    type: 'full', phase: 'fetching', fetched: 4, total: 20, page: 2, startedAt: NOW - 1_000,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('diagnostics report', () => {
  it('exposes storage version and initialization failure code/stage while keeping user data private', async () => {
    configureStorageAccess(undefined as unknown as () => Promise<void>);
    vi.mocked(storage.loadSettings).mockRejectedValue(new Error('Storage blocked'));
    fakeChrome.storage.local.get.mockResolvedValue({
      storageSchemaVersion: 2,
      accountSettings: { version: 1, profiles: { [`yt:${PRIVATE_ACCOUNT_ID}`]: { settings: {} } } },
    });
    (fakeChrome.runtime as Record<string, unknown>).sendMessage = vi.fn(async () => ({
      status: 'error',
      code: 'unsupported-version',
      stage: 'schema-version',
      message: 'This storage requires a newer extension version.',
    }));
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.storage.schema).toEqual({
      supportedVersion: 1,
      storedVersion: 2,
      status: 'error',
      errorCode: 'unsupported-version',
      errorStage: 'schema-version',
    });
    expect(JSON.stringify(payload.storage)).not.toContain(PRIVATE_ACCOUNT_ID);
  });
  it('projects trusted sources and a schema-validated live tab snapshot without private identifiers or content', async () => {
    setTabResponse({
      ...pageReply,
      url: 'https://www.youtube.com/watch?v=private',
      targetId: 'private-target-id',
      experiments: { unrelated_page_flag: 'private' },
      page: { ...pageReply.page, targetId: 'private-target-id', videoIds: [PRIVATE_VIDEO_ID] },
    });

    fakeChrome.alarms.getAll.mockResolvedValue([
      { name: `yt-wl-full-sync-retry:${PRIVATE_ACCOUNT_ID}`, scheduledTime: NOW + 60_000, periodInMinutes: 0 },
    ]);
    const payload = payloadOf(await generateDiagnosticsPayload());
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain('yt-wl-full-sync-retry');
    expect(payload.schemaVersion).toBe(2);
    expect(payload.collectedAt).toBe('2026-10-23T12:00:00.000Z');
    expect(payload.environment).toEqual({ extensionVersion: '1.2.3', userAgent: 'Unit Test Browser' });
    expect(payload.collection).toMatchObject({ settings: 'ok', syncMeta: 'ok', logs: 'ok', cache: 'ok', session: 'ok' });
    expect(payload.settings).toMatchObject({ source: 'custom', hasArchivePlaylist: true, displayMode: 'first-row' });
    expect(payload.settings).not.toHaveProperty('playlistId');
    expect(payload.settings).not.toHaveProperty('archivePlaylistId');
    expect(payload.settings).not.toHaveProperty('archivePlaylistTitle');
    expect(serialized).not.toContain('PL_PRIVATE_ARCHIVE_999');
    expect(serialized).not.toContain('Secret Archive Title');
    expect(payload.sync.syncMeta).toMatchObject({ matchesCurrentSource: true, cachedVideoCount: 2 });
    expect(payload.auth).toMatchObject({ sessionState: 'authenticated', hasDelegatedSessionId: true, hasAuthCookie: true });
    expect(payload.cacheHealth).toEqual({
      cachedVideoCount: 1,
      watchedVideoCount: 1,
      innertubeContext: { entryCount: 2, oldestAgeMs: 5_000, newestAgeMs: 1_000 },
    });
    expect(payload.youtubeTab).toEqual({ status: 'ok', ...pageReply,
      selection: { strategy: 'active-youtube', scope: 'all-windows', tabId: 4, unavailableActiveTabs: [] },
    });
    expect(payload.client).toEqual({ version: DEFAULT_CLIENT_VERSION, source: 'default' });
    expect(serialized).not.toContain(PRIVATE_PLAYLIST_ID);
    expect(serialized).not.toContain(PRIVATE_ACCOUNT_ID);
    expect(serialized).not.toContain(PRIVATE_VIDEO_ID);
    expect(serialized).not.toContain(PRIVATE_VIDEO_TITLE);
    expect(serialized).not.toContain(PRIVATE_CONTEXT_KEY);
    expect(serialized).not.toContain(PRIVATE_LATERFEED_TOKEN);
    expect(serialized).not.toContain('private-target-id');
    expect(serialized).not.toContain('private-cache-payload');
    expect(serialized).not.toContain('unrelated_page_flag');
    expect(serialized).not.toContain('https://www.youtube.com/watch');
  });

  it('retains only actual Innertube cache summary fields and reports trimmed remote versions', async () => {
    vi.mocked(storage.loadRemoteConfigState).mockResolvedValue({
      config: { innertube: { clientVersion: '  2.20261001.01.00  ' } },
    });
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.client).toEqual({ version: '2.20261001.01.00', source: 'remote' });
    expect(payload.cacheHealth.innertubeContext).toEqual({ entryCount: 2, oldestAgeMs: 5_000, newestAgeMs: 1_000 });
    expect(JSON.stringify(payload.cacheHealth.innertubeContext)).not.toContain(PRIVATE_CONTEXT_KEY);
  });

  it('reports empty and failed remote overrides as default and unavailable respectively', async () => {
    vi.mocked(storage.loadRemoteConfigState).mockResolvedValue({ config: { innertube: { clientVersion: '  ' } } });
    expect(payloadOf(await generateDiagnosticsPayload()).client).toEqual({ version: DEFAULT_CLIENT_VERSION, source: 'default' });
    vi.mocked(storage.loadRemoteConfigState).mockRejectedValue(new Error('private remote failure'));
    expect(payloadOf(await generateDiagnosticsPayload()).client).toEqual({ source: 'unavailable' });
  });

  it('recognizes SAPISID and both PAPISID variants even when LOGIN_INFO is absent', async () => {
    for (const candidate of ['SAPISID', '__Secure-PAPISID', 'APISID']) {
      fakeChrome.cookies.get.mockImplementation(async ({ name }) => name === candidate ? { value: 'cookie-secret' } : null);
      const payload = payloadOf(await generateDiagnosticsPayload());
      expect(payload.auth.hasAuthCookie).toBe(true);
      expect(fakeChrome.cookies.get).toHaveBeenCalledWith({ url: 'https://www.youtube.com', name: candidate });
    }
    fakeChrome.cookies.get.mockImplementation(async () => null);
    expect(payloadOf(await generateDiagnosticsPayload()).auth.hasAuthCookie).toBe(false);
  });

  it('distinguishes anonymous and uninitialized sessions', async () => {
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({ sessionIndex: null });
    expect(payloadOf(await generateDiagnosticsPayload()).auth.sessionState).toBe('anonymous');
    vi.mocked(storage.loadSessionInfo).mockResolvedValue({});
    expect(payloadOf(await generateDiagnosticsPayload()).auth.sessionState).toBe('uninitialized');
  });

  it('keeps the rest of the report when a required storage source fails', async () => {
    vi.mocked(storage.loadSettings).mockRejectedValue(new Error('private settings storage error'));
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.collection.settings).toBe('error');
    expect(payload.settings).toBeNull();
    expect(payload.cacheHealth.cachedVideoCount).toBe(1);
    expect(payload.sync.syncMeta).toMatchObject({ cachedVideoCount: 2 });
    expect(payload.environment.extensionVersion).toBe('1.2.3');
    expect(JSON.stringify(payload)).not.toContain('private settings storage error');
  });

  it('keeps projection failures inside the affected source', async () => {
    const corruptRemote = { config: { innertube: { clientVersion: 'initial' } } };
    Object.assign(corruptRemote.config.innertube, { clientVersion: 123 });
    vi.mocked(storage.loadRemoteConfigState).mockResolvedValue(corruptRemote);
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.collection.remoteConfig).toBe('error');
    expect(payload.client).toEqual({ source: 'unavailable' });
    expect(payload.cacheHealth.cachedVideoCount).toBe(1);
    expect(payload.youtubeTab.status).toBe('ok');
  });

  it('retains page state when experiment flags cannot be collected', async () => {
    setTabResponse({ ...pageReply, page: { ...pageReply.page, experiments: null } });
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.youtubeTab.page).toMatchObject({ status: 'ok', bridge: true, mode: 'first-row', experiments: null });
  });

  it('handles Firefox runtime shapes where lastError is null and tab.frozen is absent', async () => {
    const firefoxChrome = {
      ...fakeChrome,
      runtime: {
        getManifest: () => ({ version: '1.0.0' }),
        lastError: null,
      },
      tabs: {
        query: vi.fn((_query: unknown, callback: (result: Array<{ id?: number; active?: boolean; discarded?: boolean }>) => void) => {
          callback([{ id: 4, active: true, discarded: false }]);
        }),
        sendMessage: vi.fn((_id: number, _message: unknown, callback: (response: unknown) => void) => callback(pageReply)),
      },
    };
    vi.stubGlobal('chrome', firefoxChrome);
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.youtubeTab).toMatchObject({
      status: 'ok',
      selection: { strategy: 'active-youtube', scope: 'all-windows', tabId: 4, unavailableActiveTabs: [] },
    });
  });

  it('marks missing optional APIs unavailable rather than reporting false values', async () => {
    const withoutOptionalApis = {
      runtime: fakeChrome.runtime,
      tabs: undefined,
      storage: { local: { get: fakeChrome.storage.local.get }, session: undefined },
      alarms: undefined,
      cookies: undefined,
    };
    vi.stubGlobal('chrome', withoutOptionalApis);
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.youtubeTab.status).toBe('unavailable');
    expect(payload.collection.storageUsage).toBe('unavailable');
    expect(payload.collection.alarms).toBe('unavailable');
    expect(payload.collection.authCookies).toBe('unavailable');
    expect(payload.collection.syncProgress).toBe('unavailable');
    expect(payload.auth.hasAuthCookie).toBeUndefined();
  });

  it('distinguishes frozen and missing YouTube tabs', async () => {
    fakeChrome.tabs.query.mockImplementation((_query, callback) => callback([{ id: 7, frozen: true, discarded: false }]));
    expect(payloadOf(await generateDiagnosticsPayload()).youtubeTab.status).toBe('frozen');
    fakeChrome.tabs.query.mockImplementation((_query, callback) => callback([]));
    expect(payloadOf(await generateDiagnosticsPayload()).youtubeTab.status).toBe('no_tab');
  });

  it('labels a fallback snapshot separately from the frozen active tab', async () => {
    fakeChrome.tabs.query.mockImplementation((_query, callback) => callback([
      { id: 7, active: true, frozen: true }, { id: 8, active: false },
    ]));
    const report = payloadOf(await generateDiagnosticsPayload());
    expect(report.youtubeTab.status).toBe('ok');
    expect(report.youtubeTab.selection).toEqual({ strategy: 'fallback-youtube', scope: 'all-windows', tabId: 8,
      unavailableActiveTabs: [{ tabId: 7, frozen: true, discarded: false }],
    });
    expect(fakeChrome.tabs.sendMessage).toHaveBeenCalledWith(8, { type: 'GET_TAB_DIAGNOSTICS' }, expect.any(Function));
  });

  it('exports saved support history without a live YouTube tab and retains other sources on support read failure', async () => {
    fakeChrome.tabs.query.mockImplementation((_query, callback) => callback([]));
    const capture = { status: 'stopped', id: '58dc656b-2b0c-41c8-9365-123456789abc', startedAt: 1, stoppedAt: 2 };
    fakeChrome.storage.local.get.mockResolvedValue({ storageSchemaVersion: 1, supportCapture: capture, supportLogs: [] });
    let report = payloadOf(await generateDiagnosticsPayload());
    expect(report.supportRecording).toMatchObject({ capture, records: [], coverage: 'bounded-best-effort' });
    expect(report.youtubeTab.status).toBe('no_tab');
    fakeChrome.storage.local.get.mockResolvedValue({ storageSchemaVersion: 1, supportCapture: { invalid: true } });
    report = payloadOf(await generateDiagnosticsPayload());
    expect(report.supportRecording).toBeNull();
    expect(report.collection.supportRecording).toBe('error');
    expect(report.settings).not.toBeNull();
  });

  it('bounds a query whose callback never returns', async () => {
    vi.useFakeTimers();
    fakeChrome.tabs.query.mockImplementation(() => undefined);
    const pending = generateDiagnosticsPayload();
    await vi.advanceTimersByTimeAsync(500);
    expect(payloadOf(await pending).youtubeTab.status).toBe('timeout');
  });

  it('bounds a missing sendMessage reply and rejects an invalid tab reply', async () => {
    vi.useFakeTimers();
    fakeChrome.tabs.sendMessage.mockImplementation(() => undefined);
    const pending = generateDiagnosticsPayload();
    await vi.advanceTimersByTimeAsync(500);
    expect(payloadOf(await pending).youtubeTab.status).toBe('timeout');

    setTabResponse({ pageType: 'home', viewport: '999999999999', page: { status: 'ok', experiments: {} } });
    expect(payloadOf(await generateDiagnosticsPayload()).youtubeTab.status).toBe('invalid_response');
  });

  it('consumes a delayed runtime error after the tab timeout', async () => {
    vi.useFakeTimers();
    let sendCallback: ((response: unknown) => void) | undefined;
    fakeChrome.tabs.sendMessage.mockImplementation((_id, _message, callback) => { sendCallback = callback; });
    const pending = generateDiagnosticsPayload();
    await vi.advanceTimersByTimeAsync(500);
    expect(payloadOf(await pending).youtubeTab.status).toBe('timeout');
    const lastError = { message: 'late disconnected recipient' };
    const readCount = fakeChrome.getLastErrorReadCount();
    fakeChrome.setLastError(lastError);
    sendCallback?.(undefined);
    expect(fakeChrome.getLastErrorReadCount()).toBeGreaterThan(readCount);
    fakeChrome.setLastError(undefined);
  });

  it('reports source deadlines while owning a later rejection', async () => {
    vi.useFakeTimers();
    let rejectCache: ((error: Error) => void) | undefined;
    vi.mocked(storage.loadCachedVideos).mockReturnValue(new Promise((_, reject) => { rejectCache = reject; }));
    const pending = generateDiagnosticsPayload();
    await vi.advanceTimersByTimeAsync(1_500);
    const payload = payloadOf(await pending);
    expect(payload.collection.cache).toBe('timeout');
    expect(payload.cacheHealth.cachedVideoCount).toBeUndefined();
    rejectCache?.(new Error('late cache rejection'));
    await Promise.resolve();
  });

  it('caps recent logs to the newest 50 entries', async () => {
    const manyLogs: LogEntry[] = Array.from({ length: 80 }, (_, index) => ({
      timestamp: `2026-10-23T12:${String(index % 60).padStart(2, '0')}:00.000Z`,
      level: 'info',
      context: 'test',
      message: `log entry ${index}`,
    }));
    vi.mocked(storage.loadSyncLogs).mockResolvedValue(manyLogs);
    const payload = payloadOf(await generateDiagnosticsPayload());
    expect(payload.recentLogs).toHaveLength(50);
    expect(payload.recentLogs[0].message).toBe('log entry 30');
    expect(payload.recentLogs[49].message).toBe('log entry 79');
  });

  it('downloads and revokes the generated object URL even when clicking throws', async () => {
    const createObjectURL = vi.fn(() => 'blob:diagnostics');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const showToast = vi.fn();
    await exportDiagnostics(showToast);
    expect(click).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:diagnostics');
    expect(showToast).toHaveBeenCalledWith('Diagnostics exported');

    revokeObjectURL.mockClear();
    click.mockImplementation(() => { throw new Error('click failed'); });
    await exportDiagnostics(showToast);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:diagnostics');
    expect(showToast).toHaveBeenLastCalledWith('Failed to export diagnostics', true);
  });

  it('copies diagnostics and reports clipboard failures', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { userAgent: 'Unit Test Browser', clipboard: { writeText } });
    const showToast = vi.fn();
    await copyDiagnostics(showToast);
    expect(writeText).toHaveBeenCalledOnce();
    expect(showToast).toHaveBeenCalledWith('Diagnostics copied to clipboard');

    writeText.mockRejectedValue(new Error('clipboard unavailable'));
    await copyDiagnostics(showToast);
    expect(showToast).toHaveBeenLastCalledWith('Failed to copy diagnostics', true);
  });
});
