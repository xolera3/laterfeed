import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { on, SESSION_INFO_EVENT } from '../../shared/bridge';
import { PageSessionInfoSchema } from '../../shared/pageSession';
import { configureStorageAccess } from '../../shared/storageAccess';
import { loadCachedVideos, loadSessionInfo, loadSyncMeta, saveSettings, saveSyncResult } from '../../shared/storage';
import { DEFAULT_SETTINGS, type YtWindow } from '../../shared/types';
import { extractSessionInfoFromInitialData } from './dispatchSessionInfo';
import { handleSessionReport } from '../background/sessionCoordinator';
import { runSingleSync } from '../background/syncRunner';
import { fetchPlaylistPages } from '../background/playlistFetcher';

vi.mock('../background/syncRunner', { spy: true });
vi.mock('../background/innertubeClient', () => ({
  buildSapisidCookie: vi.fn(async () => ''),
  createWatchLaterClient: vi.fn(async () => ({})),
}));
vi.mock('../background/playlistFetcher', () => ({
  fetchPlaylistPages: vi.fn(async function* () {
    yield { videos: [], hadVideoCandidates: false, pageNumber: 1 };
  }),
}));
vi.mock('../background/alarms', () => ({
  clearAllAlarms: vi.fn(async () => {}),
  setupAlarms: vi.fn(async () => {}),
  syncAlarmsOnSettingsChange: vi.fn(),
  setupQuickSyncAlarm: vi.fn(),
}));
vi.mock('../background/innertubeCache', () => ({ clearInnertubeContextCache: vi.fn(async () => {}) }));

const account = { sessionIndex: 1, dataSyncId: 'account-a||' };
const videos = Array.from({ length: 500 }, (_, index) => ({
  id: `saved-${index}`, title: `Saved ${index}`, thumbnailUrl: 'https://example.com/thumb.jpg',
}));
const syncMeta = { lastQuickSyncTime: 1000, lastFullSyncTime: 900, cachedVideoCount: 500, syncedPlaylistId: 'WL' };
let store: Record<string, unknown>;
let sessionStore: Record<string, unknown>;
const now = 1_800_000_000_000;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  sessionStore = {};
  configureStorageAccess(async () => {});
  store = { sessionInfo: account, 'cachedVideos:yt:account-a||': videos, 'syncMeta:yt:account-a||': syncMeta, settings: DEFAULT_SETTINGS,
    accountSettings: { version: 1, profiles: { 'yt:account-a||': { settings: DEFAULT_SETTINGS } } } };
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter(key => key in store).map(key => [key, store[key]]))),
        set: vi.fn(async (data: Record<string, unknown>) => { Object.assign(store, data); }),
      },
      session: {
        get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.map(key => [key, sessionStore[key]]))),
        set: vi.fn(async (data: Record<string, unknown>) => { Object.assign(sessionStore, data); }),
        remove: vi.fn(async () => {}),
      },
    },
    alarms: { create: vi.fn(async () => {}) },
  });
});

it.each([
  { name: 'logout', response: { mainAppWebResponseContext: { loggedOut: true } },
    expected: { sessionIndex: null, dataSyncId: undefined } },
  { name: 'another profile', response: {
    mainAppWebResponseContext: { loggedOut: false, datasyncId: 'account-b||' },
    webResponseContextExtensionData: { ytConfigData: { sessionIndex: 2 } },
  }, expected: { sessionIndex: 2, dataSyncId: 'account-b||' } },
])('retains the old profile cache across a confirmed $name', async ({ response, expected }) => {
  const session = extractSessionInfoFromInitialData({ responseContext: response });
  if (!session) throw new Error('Expected a complete session observation');
  await handleSessionReport(session);
  expect(await loadSessionInfo()).toEqual(expected);
  expect(await loadCachedVideos(expected.dataSyncId)).toEqual([]);
  expect(await loadCachedVideos(account.dataSyncId)).toEqual(videos);
  expect(await loadSyncMeta(account.dataSyncId)).toEqual(syncMeta);
  expect(store.accountSettings).toMatchObject({ profiles: { 'yt:account-a||': { settings: DEFAULT_SETTINGS } } });
  expect(runSingleSync).not.toHaveBeenCalled();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reuses a custom playlist cache on return and refreshes it only when due', async () => {
  const playlistId = 'PL_custom';
  const customVideo = { id: 'custom', title: 'Custom video', thumbnailUrl: 'https://example.com/custom.jpg' };
  const fullAt = now - 60 * 60_000;
  await saveSettings({ ...DEFAULT_SETTINGS, playlistId }, account.dataSyncId);
  await saveSyncResult([customVideo], {
    ...syncMeta, cachedVideoCount: 1, syncedPlaylistId: playlistId, lastQuickSyncTime: now, lastFullSyncTime: fullAt,
  }, account.dataSyncId);

  await handleSessionReport({ sessionIndex: 2, dataSyncId: 'account-b||' });
  await expect(handleSessionReport(account)).resolves.toEqual({ status: 'transitioned', session: account });
  await expect(runSingleSync('quick', 'tab-activation', account.dataSyncId)).resolves.toMatchObject({ ok: false });
  expect(fetchPlaylistPages).not.toHaveBeenCalled();
  expect(await loadCachedVideos(account.dataSyncId)).toEqual([customVideo]);

  vi.mocked(Date.now).mockReturnValue(now + 31 * 60_000);
  vi.mocked(fetchPlaylistPages).mockImplementationOnce(async function* () {
    yield { videos: [customVideo], hadVideoCandidates: true, pageNumber: 1, playlistTitle: 'Custom playlist' };
  });
  await expect(runSingleSync('quick', 'tab-activation', account.dataSyncId)).resolves.toMatchObject({ ok: true, syncType: 'quick' });
  expect(fetchPlaylistPages).toHaveBeenLastCalledWith(expect.anything(), playlistId);
  expect(await loadCachedVideos(account.dataSyncId)).toEqual([customVideo]);
  expect(await loadSyncMeta(account.dataSyncId)).toMatchObject({
    syncedPlaylistId: playlistId, cachedVideoCount: 1, lastQuickSyncTime: now + 31 * 60_000, lastFullSyncTime: fullAt,
  });
});

it('preserves all 500 cached videos through empty config, initial payload and page publication', async () => {
  vi.resetModules();
  const { dispatchSessionInfo } = await import('./dispatchSessionInfo');
  const win = window as unknown as YtWindow;
  const previous = win.ytcfg;
  const reports: Promise<unknown>[] = [];
  const stop = on<unknown>(SESSION_INFO_EVENT, raw => {
    const session = v.parse(PageSessionInfoSchema, raw);
    if (session.routingReady) reports.push(handleSessionReport(session));
  });
  try {
    win.ytcfg = { get: () => undefined };
    dispatchSessionInfo();
    expect(reports).toHaveLength(0);
    const data = { responseContext: {
      mainAppWebResponseContext: { loggedOut: false, datasyncId: account.dataSyncId },
      webResponseContextExtensionData: { ytConfigData: { sessionIndex: 1 } },
    } };
    dispatchSessionInfo(data);
    await Promise.all(reports);
    win.ytcfg = { get: key => ({ LOGGED_IN: true, SESSION_INDEX: '1', DATASYNC_ID: account.dataSyncId })[key] };
    dispatchSessionInfo(data);
    await Promise.all(reports);
    expect(await loadSessionInfo()).toEqual(account);
    expect(await loadCachedVideos(account.dataSyncId)).toEqual(videos);
    expect(await loadSyncMeta(account.dataSyncId)).toEqual(syncMeta);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(runSingleSync).not.toHaveBeenCalled();
  } finally { stop(); win.ytcfg = previous; }
});
