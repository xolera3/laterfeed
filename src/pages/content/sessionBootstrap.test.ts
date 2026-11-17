import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { on, SESSION_INFO_EVENT } from '../../shared/bridge';
import { PageSessionInfoSchema } from '../../shared/pageSession';
import { configureStorageAccess } from '../../shared/storageAccess';
import { loadCachedVideos, loadSessionInfo, loadSyncMeta } from '../../shared/storage';
import { DEFAULT_SETTINGS, type SessionInfo, type YtWindow } from '../../shared/types';
import { extractSessionInfoFromInitialData } from './dispatchSessionInfo';
import { handleSessionReport } from '../background/sessionCoordinator';
import { runSingleSync } from '../background/syncRunner';

vi.mock('../background/syncRunner', () => ({
  cancelActiveSync: vi.fn(async () => {}),
  runSingleSync: vi.fn(async () => ({ ok: true, syncType: 'quick', videoCount: 20 })),
}));
vi.mock('../background/alarms', () => ({
  clearAllAlarms: vi.fn(async () => {}),
  setupAlarms: vi.fn(async () => {}),
  syncAlarmsOnSettingsChange: vi.fn(),
  SESSION_CHANGE_FULL_SYNC_ALARM_NAME: 'session-full-sync',
}));
vi.mock('../background/innertubeCache', () => ({ clearInnertubeContextCache: vi.fn(async () => {}) }));

const account: SessionInfo = { sessionIndex: 1, dataSyncId: 'account-a||' };
const videos = Array.from({ length: 500 }, (_, index) => ({
  id: `saved-${index}`, title: `Saved ${index}`, thumbnailUrl: 'https://example.com/thumb.jpg',
}));
const syncMeta = { lastQuickSyncTime: 1000, lastFullSyncTime: 900, cachedVideoCount: 500, syncedPlaylistId: 'WL' };
let store: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  configureStorageAccess(async () => {});
  store = { sessionInfo: account, cachedVideos: videos, syncMeta, settings: DEFAULT_SETTINGS,
    accountSettings: { version: 1, profiles: { 'yt:account-a||': { settings: DEFAULT_SETTINGS } } } };
  vi.stubGlobal('chrome', {
    storage: { local: {
      get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter(key => key in store).map(key => [key, store[key]]))),
      set: vi.fn(async (data: Record<string, unknown>) => { Object.assign(store, data); }),
    } },
    alarms: { create: vi.fn(async () => {}) },
  });
});

it.each([
  { name: 'logout', response: { mainAppWebResponseContext: { loggedOut: true } },
    expected: { sessionIndex: null } },
  { name: 'another profile', response: {
    mainAppWebResponseContext: { loggedOut: false, datasyncId: 'account-b||' },
    webResponseContextExtensionData: { ytConfigData: { sessionIndex: 2 } },
  }, expected: { sessionIndex: 2, dataSyncId: 'account-b||' } },
])('still clears the old cache for a confirmed $name', async ({ response, expected }) => {
  const session = extractSessionInfoFromInitialData({ responseContext: response });
  if (!session) throw new Error('Expected a complete session observation');
  await handleSessionReport(session);
  expect(await loadSessionInfo()).toEqual(expected);
  expect(await loadCachedVideos()).toEqual([]);
  expect(store.accountSettings).toMatchObject({ profiles: { 'yt:account-a||': { settings: DEFAULT_SETTINGS } } });
});
afterEach(() => vi.unstubAllGlobals());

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
    expect(await loadCachedVideos()).toEqual(videos);
    expect(await loadSyncMeta()).toEqual(syncMeta);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(runSingleSync).not.toHaveBeenCalled();
  } finally { stop(); win.ytcfg = previous; }
});
