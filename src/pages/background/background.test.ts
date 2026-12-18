import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as alarms from './alarms';
import { FULL_ALARM_NAME, FULL_SYNC_RETRY_ALARM_NAME, profileSyncAlarmName, QUICK_ALARM_NAME } from '../../shared/syncAlarms';
import * as syncRunner from './syncRunner';
import * as remoteConfig from './remoteConfig';
import * as storage from '../../shared/storage';
import * as sessionCoordinator from './sessionCoordinator';
import * as innertubeCache from './innertubeCache';
import * as commands from './commands';
import * as identity from './plusAccount';
import * as storageAccess from '../../shared/storageAccess';
import * as storageMigrations from './storageMigrations';
import { bgLogger } from './backgroundLogger';
import * as supportRecorder from './supportRecorder';
import * as playlistActions from './playlistActions';
import * as userPlaylists from './userPlaylists';
import type { AppSettings, LogEntry, SyncMeta, SyncResult } from '../../shared/types';

const defaultSyncMeta: SyncMeta = {
  lastQuickSyncTime: 0,
  lastFullSyncTime: 0,
  cachedVideoCount: 0,
  syncedPlaylistId: 'WL',
};

vi.mock('./alarms', () => ({
  setupAlarms: vi.fn(() => Promise.resolve()),
  syncAlarmsOnSettingsChange: vi.fn(() => Promise.resolve()),
}));

vi.mock('./syncRunner', () => ({
  cancelActiveSync: vi.fn(() => Promise.resolve()),
  cancelRequestedSync: vi.fn(async () => true),
  startSync: vi.fn(async () => ({ started: true, result: Promise.resolve({ ok: true, syncType: 'quick', freshCount: 0, totalCached: 0 }) })),
  runSingleSync: vi.fn(() =>
    Promise.resolve({
      ok: true,
      syncType: 'quick',
      freshCount: 10,
      totalCached: 10,
    } satisfies SyncResult)
  ),
}));

vi.mock('./remoteConfig', () => ({
  fetchRemoteConfig: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../shared/storage', () => ({
  appendSyncLog: vi.fn(() => Promise.resolve()),
  clearRemoteConfigState: vi.fn(() => Promise.resolve()),
  loadSessionInfo: vi.fn(() => Promise.resolve({ sessionIndex: 0, dataSyncId: 'account-a||' })),
  removeCachedVideo: vi.fn(() => Promise.resolve(true)),
  loadSettings: vi.fn(() =>
    Promise.resolve({
      enabled: true,
      syncInterval: '30',
      fullSyncInterval: '1440',
      maxVideos: 500,
      displayMode: 'first-row',
      previousDisplayMode: 'first-row',
      horizontalTopRow: false,
      scrollTopRowWithWheel: true,
      showNotifications: true,
      videoOrder: 'default',
      filterAds: false,
      filterWatched: false,
      filterWatchedThreshold: 80,
      playlistId: 'WL',
      archivePlaylistId: '',
      archivePlaylistTitle: '',
    } satisfies AppSettings)
  ),
  loadSyncMeta: vi.fn(() => Promise.resolve(defaultSyncMeta)),
  resetFullSyncFailureCount: vi.fn(() => Promise.resolve()),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('./sessionCoordinator', () => ({
  handleSessionReport: vi.fn(() => Promise.resolve({ status: 'unchanged' })),
  saveAccountSettings: vi.fn(() => Promise.resolve()),
}));

vi.mock('./innertubeCache', () => ({
  clearInnertubeContextCache: vi.fn(() => Promise.resolve()),
}));

vi.mock('./playlistActions', () => ({
  moveVideoToArchivePlaylist: vi.fn(async () => ({ ok: true })),
  verifyArchivePlaylist: vi.fn(async () => ({ status: 'verified', title: 'My Archive' })),
}));

vi.mock('./userPlaylists', () => ({
  fetchUserPlaylists: vi.fn(async () => ({ ok: true, playlists: [] })),
}));

vi.mock('./commands', () => ({
  initCommands: vi.fn(),
}));
vi.mock('../../shared/supportStorage', () => ({ loadSupportCapture: vi.fn(async () => null) }));
vi.mock('./supportRecorder', () => ({
  appendSupportLog: vi.fn(async () => true), controlSupportRecording: vi.fn(async () => null),
}));
vi.mock('./plusAccount', () => ({
  initializeLaterFeedAccess: vi.fn(async () => {}),
  PLUS_EXPIRY_ALARM: 'laterfeed-plus-expiry',
  SESSION_RENEWAL_ALARM: 'laterfeed-session-renewal',
  handleSessionRenewalAlarm: vi.fn(async () => {}),
  handleLaterFeedAccount: vi.fn(async () => ({ ok: true, state: { configured: true, account: null, busy: false } })),
}));

vi.mock('../../shared/storageAccess', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/storageAccess')>(),
  CURRENT_STORAGE_VERSION: 1,
  configureStorageAccess: vi.fn(),
  ensureStorageAccess: vi.fn(() => Promise.resolve()),
  withStorageVersion: (message: { type: string }) => ({ ...message, storageSchemaVersion: 1 }),
}));

vi.mock('./storageMigrations', () => ({
  ensureStorageReady: vi.fn(() => Promise.resolve()),
  retryStorageInitialization: vi.fn(() => Promise.resolve()),
  resetStorageData: vi.fn(() => Promise.resolve()),
  isStorageReady: vi.fn(() => true),
  getStorageStatus: vi.fn(() => Promise.resolve({ status: 'ready', version: 1 })),
}));

describe('background service worker', () => {
  let messageListener: (
    message: unknown,
    sender: unknown,
    sendResponse: (res?: unknown) => void
  ) => boolean | undefined;
  let alarmListener: (alarm: chrome.alarms.Alarm) => void;
  let storageListener: (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => void;
  let installedListener: (details: chrome.runtime.InstalledDetails) => void;
  let startupListener: () => void;
  let rawMessageListener: typeof messageListener;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const storageListeners: Array<typeof storageListener> = [];

    globalThis.chrome = {
      action: { setBadgeText: vi.fn(async () => {}) },
      alarms: {
        clearAll: vi.fn(async () => true),
        onAlarm: {
          addListener: vi.fn((listener) => {
            alarmListener = listener;
          }),
        },
      },
      runtime: {
        id: 'laterfeed',
        getURL: (path: string) => `chrome-extension://laterfeed/${path}`,
        onMessage: {
          addListener: vi.fn((listener) => {
            rawMessageListener = listener;
          }),
        },
        onInstalled: {
          addListener: vi.fn((listener) => {
            installedListener = listener;
          }),
        },
        onStartup: {
          addListener: vi.fn((listener) => {
            startupListener = listener;
          }),
        },
      },
      storage: {
        onChanged: {
          addListener: vi.fn((listener) => {
            storageListeners.push(listener);
            storageListener = (changes, area) => { for (const registered of storageListeners) registered(changes, area); };
          }),
        },
      },
    } as unknown as typeof chrome;

    await import('./background');
    messageListener = (message, sender, response) => {
      const tagged = typeof message === 'object' && message !== null
        ? { ...message, storageSchemaVersion: 1 }
        : message;
      return rawMessageListener(tagged, sender, response);
    };
    vi.mocked(storageMigrations.ensureStorageReady).mockResolvedValue(undefined);
    vi.mocked(storageAccess.ensureStorageAccess).mockResolvedValue(undefined);
  });

  describe('support IPC boundaries', () => {
    const captureId = '58dc656b-2b0c-41c8-9365-123456789abc';
    const entry = { timestamp: '2026-11-17T12:00:00.000Z', context: 'Feed', level: 'debug',
      event: 'feed-processed', message: 'feed', details: { modified: false } };
    const request = { type: 'APPEND_SUPPORT_LOG', captureId, contextId: captureId, entry };
    const options = { id: 'laterfeed', url: 'chrome-extension://laterfeed/src/pages/options/index.html' };
    const page = { id: 'laterfeed', url: 'https://www.youtube.com/', tab: { id: 42 } };

    it('allows controls only from the actual options surface', async () => {
      const rejected = vi.fn();
      messageListener({ type: 'CONTROL_SUPPORT_RECORDING', action: 'start' }, page, rejected);
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledWith({ ok: false, error: 'forbidden' }));
      expect(supportRecorder.controlSupportRecording).not.toHaveBeenCalled();
      const reply = vi.fn();
      messageListener({ type: 'CONTROL_SUPPORT_RECORDING', action: 'start' }, options, reply);
      await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: true, capture: null }));
      expect(supportRecorder.controlSupportRecording).toHaveBeenCalledWith('start');
    });

    it('rejects forged worker/options provenance and derives tab metadata from the sender', async () => {
      for (const source of ['worker', 'options']) {
        const reply = vi.fn();
        messageListener({ ...request, source }, page, reply);
        await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: false, error: 'forbidden' }));
      }
      expect(supportRecorder.appendSupportLog).not.toHaveBeenCalled();
      const reply = vi.fn();
      messageListener({ ...request, source: 'page', tabId: 999 }, page, reply);
      await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: true }));
      expect(supportRecorder.appendSupportLog).toHaveBeenCalledWith({ ...request, source: 'page' }, 42);
    });

    it('rejects malformed support entries before invoking storage', () => {
      messageListener({ ...request, source: 'page', entry: { ...entry, details: { nested: { raw: [] } } } }, page, vi.fn());
      expect(supportRecorder.appendSupportLog).not.toHaveBeenCalled();
    });
  });

  describe('module initialization', () => {
    it('initializes commands and registers all event listeners', () => {
      expect(commands.initCommands).toHaveBeenCalledTimes(1);
      expect(chrome.alarms.onAlarm.addListener).toHaveBeenCalledTimes(1);
      expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
      expect(chrome.storage.onChanged.addListener).toHaveBeenCalled();
      expect(chrome.runtime.onInstalled.addListener).toHaveBeenCalledTimes(1);
      expect(chrome.runtime.onStartup.addListener).toHaveBeenCalledTimes(1);
      expect(storageAccess.configureStorageAccess).toHaveBeenCalledWith(storageMigrations.ensureStorageReady);
    });

    it('starts migration only after registering listeners', async () => {
      const listenerOrder = vi.mocked(chrome.runtime.onMessage.addListener).mock.invocationCallOrder[0];
      const initializationOrder = vi.mocked(storageMigrations.ensureStorageReady).mock.invocationCallOrder[0];
      expect(listenerOrder).toBeLessThan(initializationOrder);
      await vi.waitFor(() => expect(alarms.setupAlarms).toHaveBeenCalled());
    });
  });

  describe('chrome.runtime.onMessage', () => {
    it.each(['LATERFEED_AUTH_STATE', 'LATERFEED_SIGN_IN', 'LATERFEED_SIGN_OUT', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_CHECKOUT_RESTART', 'LATERFEED_ACCOUNT_UPDATE'])('rejects page-derived %s even with our extension ID', async type => {
      for (const sender of [
        { id: 'laterfeed', url: 'https://www.youtube.com/', tab: { id: 4 } },
        { id: 'laterfeed', url: 'chrome-extension://laterfeed/other.html' },
        { id: 'foreign', url: 'chrome-extension://laterfeed/src/pages/options/index.html' },
        {},
      ]) {
        const reply = vi.fn();
        messageListener({ type }, sender, reply);
        await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: false, error: 'forbidden' }));
      }
      expect(identity.handleLaterFeedAccount).not.toHaveBeenCalled();
    });

    it.each(['LATERFEED_AUTH_STATE', 'LATERFEED_SIGN_IN', 'LATERFEED_SIGN_OUT', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_CHECKOUT_RESTART', 'LATERFEED_ACCOUNT_UPDATE'])('routes %s from the actual extension options surface', async type => {
      const reply = vi.fn();
      messageListener({ type }, { id: 'laterfeed', url: 'chrome-extension://laterfeed/src/pages/options/index.html?plusAction=restore#plus' }, reply);
      await vi.waitFor(() => expect(identity.handleLaterFeedAccount).toHaveBeenCalledWith(type, false));
      await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ok: true })));
    });

    it.each(['LATERFEED_CHECKOUT', 'LATERFEED_CHECKOUT_RESTART'])('passes the explicit full-page choice to %s', async type => {
      const reply = vi.fn();
      messageListener({ type, openFullView: true }, { id: 'laterfeed', url: 'chrome-extension://laterfeed/src/pages/options/index.html' }, reply);
      await vi.waitFor(() => expect(identity.handleLaterFeedAccount).toHaveBeenCalledWith(type, true));
    });
    it('serves the readiness status without waiting on domain storage access', async () => {
      const status = { status: 'error', code: 'migration-failed', message: 'pending' } as const;
      vi.mocked(storageMigrations.getStorageStatus).mockResolvedValueOnce(status);
      const accessCallsBeforeRequest = vi.mocked(storageAccess.ensureStorageAccess).mock.calls.length;
      const sendResponse = vi.fn();
      const handled = messageListener({ type: 'GET_STORAGE_STATUS' }, {}, sendResponse);
      expect(handled).toBe(true);
      expect(storageAccess.ensureStorageAccess).toHaveBeenCalledTimes(accessCallsBeforeRequest);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(status));
    });

    it('awaits explicit initialization retry and returns its final status', async () => {
      const status = { status: 'ready', version: 1 } as const;
      vi.mocked(storageMigrations.retryStorageInitialization).mockResolvedValueOnce(undefined);
      vi.mocked(storageMigrations.getStorageStatus).mockResolvedValueOnce(status);
      const sendResponse = vi.fn();
      const handled = messageListener({ type: 'RETRY_STORAGE_INITIALIZATION' }, {}, sendResponse);
      expect(handled).toBe(true);
      await vi.waitFor(() => expect(storageMigrations.retryStorageInitialization).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(status));
    });

    it('rejects RESET_STORAGE_DATA from non-options senders and resets storage + alarms from options', async () => {
      const status = { status: 'ready', version: 1 } as const;
      vi.mocked(storageMigrations.getStorageStatus).mockResolvedValueOnce(status);
      const rejected = vi.fn();
      const nonOptionsHandled = messageListener(
        { type: 'RESET_STORAGE_DATA' },
        { id: 'laterfeed', url: 'https://www.youtube.com/' },
        rejected,
      );
      expect(nonOptionsHandled).toBe(false);
      expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
      expect(storageMigrations.resetStorageData).not.toHaveBeenCalled();

      const accepted = vi.fn();
      const optionsHandled = messageListener(
        { type: 'RESET_STORAGE_DATA' },
        { id: 'laterfeed', url: 'chrome-extension://laterfeed/src/pages/options/index.html' },
        accepted,
      );
      expect(optionsHandled).toBe(true);
      await vi.waitFor(() => expect(chrome.alarms.clearAll).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(storageMigrations.resetStorageData).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledWith(status));
    });

    it('rejects a mismatched raw storage version before parsing or running a domain handler', () => {
      const accessCallsBeforeRequest = vi.mocked(storageAccess.ensureStorageAccess).mock.calls.length;
      const sendResponse = vi.fn();
      const handled = rawMessageListener({ type: 'MANUAL_SYNC', storageSchemaVersion: 2 }, {}, sendResponse);
      expect(handled).toBe(false);
      expect(sendResponse).toHaveBeenCalledWith({
        ok: false, error: 'Reload the extension page to use the current storage format.',
        status: 'error', code: 'client-version-mismatch',
        message: 'Reload the extension page to use the current storage format.',
      });
      expect(storageAccess.ensureStorageAccess).toHaveBeenCalledTimes(accessCallsBeforeRequest);
      expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    });

    it('does not dispatch domain work until storage readiness resolves', async () => {
      let release: (() => void) | undefined;
      const pending = new Promise<void>((resolve) => { release = resolve; });
      vi.mocked(storageAccess.ensureStorageAccess).mockReturnValueOnce(pending);
      const sendResponse = vi.fn();
      messageListener({ type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'account-b||', settings: {} }, {}, sendResponse);
      expect(sessionCoordinator.saveAccountSettings).not.toHaveBeenCalled();
      release?.();
      await vi.waitFor(() => expect(sessionCoordinator.saveAccountSettings).toHaveBeenCalled());
    });

    it('saves explicit account preferences through the coordinator', async () => {
      const settings = await storage.loadSettings();
      const sendResponse = vi.fn();
      messageListener({ type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'account-b||', settings }, {}, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
      expect(sessionCoordinator.saveAccountSettings).toHaveBeenCalledWith('account-b||', settings, undefined);
    });

    it('rejects a page-origin settings write', async () => {
      const sendResponse = vi.fn();
      messageListener({ type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'account-a||', settings: {} }, { tab: { id: 4 } }, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false })));
      expect(sessionCoordinator.saveAccountSettings).not.toHaveBeenCalled();
    });

    const youtubeTab = { id: 'laterfeed', tab: { id: 4 }, frameId: 0, url: 'https://www.youtube.com/' };
    const removal = { type: 'REMOVE_CACHED_VIDEO', dataSyncId: 'account-a||', playlistId: 'WL', videoId: 'v1' };

    it('rejects a removal for a stale playlist or cache source', async () => {
      const stalePlaylistResponse = vi.fn();
      messageListener({ ...removal, playlistId: 'another-playlist' }, youtubeTab, stalePlaylistResponse);
      await vi.waitFor(() => expect(stalePlaylistResponse).toHaveBeenCalledWith({ ok: false }));

      vi.mocked(storage.loadSyncMeta).mockResolvedValueOnce({ ...defaultSyncMeta, syncedPlaylistId: 'another-playlist' });
      const staleCacheResponse = vi.fn();
      messageListener(removal, youtubeTab, staleCacheResponse);
      await vi.waitFor(() => expect(staleCacheResponse).toHaveBeenCalledWith({ ok: false }));

      expect(storage.removeCachedVideo).not.toHaveBeenCalled();
      expect(syncRunner.cancelActiveSync).not.toHaveBeenCalled();
    });

    it('rejects a removal from an options tab', async () => {
      const sendResponse = vi.fn();
      messageListener(removal, { ...youtubeTab, url: chrome.runtime.getURL('src/pages/options/index.html') }, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: false }));
      expect(storage.removeCachedVideo).not.toHaveBeenCalled();
      expect(syncRunner.cancelActiveSync).not.toHaveBeenCalled();
    });

    it('drains sync for the matching profile before committing a removal', async () => {
      const sendResponse = vi.fn();
      messageListener(removal, youtubeTab, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
      expect(syncRunner.cancelActiveSync).toHaveBeenCalledExactlyOnceWith('account-a||');
      expect(storage.removeCachedVideo).toHaveBeenCalledWith('v1', 'account-a||');
      expect(vi.mocked(syncRunner.cancelActiveSync).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(storage.removeCachedVideo).mock.invocationCallOrder[0]);
    });

    it('rejects MOVE_PLAYLIST_VIDEO outside YouTube top frame and delegates valid requests', async () => {
      const rejected = vi.fn();
      const move = { type: 'MOVE_PLAYLIST_VIDEO', dataSyncId: 'account-a||', playlistId: 'WL', videoId: 'v1' };
      messageListener(move, { ...youtubeTab, frameId: 1 }, rejected);
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledWith({ ok: false, error: 'Move requests must originate from YouTube' }));
      expect(playlistActions.moveVideoToArchivePlaylist).not.toHaveBeenCalled();

      const accepted = vi.fn();
      messageListener(move, youtubeTab, accepted);
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledWith({ ok: true }));
      expect(playlistActions.moveVideoToArchivePlaylist).toHaveBeenCalledWith(expect.objectContaining({
        dataSyncId: 'account-a||',
        playlistId: 'WL',
        videoId: 'v1',
      }));
    });

    it('restricts VERIFY_ARCHIVE_PLAYLIST to the options page and delegates valid requests', async () => {
      const verify = { type: 'VERIFY_ARCHIVE_PLAYLIST', dataSyncId: 'account-a||', playlistId: 'PL_ARCH' };
      const rejected = vi.fn();
      messageListener(verify, youtubeTab, rejected);
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledWith({ status: 'skipped' }));
      expect(playlistActions.verifyArchivePlaylist).not.toHaveBeenCalled();

      const accepted = vi.fn();
      messageListener(verify, { id: chrome.runtime.id, url: chrome.runtime.getURL('src/pages/options/index.html') }, accepted);
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledWith({ status: 'verified', title: 'My Archive' }));
      expect(playlistActions.verifyArchivePlaylist).toHaveBeenCalledWith('account-a||', 'PL_ARCH');
    });

    it('restricts FETCH_USER_PLAYLISTS to the options page and delegates valid requests', async () => {
      const fetchMsg = { type: 'FETCH_USER_PLAYLISTS', dataSyncId: 'account-a||' };
      const rejected = vi.fn();
      messageListener(fetchMsg, youtubeTab, rejected);
      await vi.waitFor(() => expect(rejected).toHaveBeenCalledWith({
        ok: false, reason: 'unavailable', error: 'forbidden',
      }));
      expect(userPlaylists.fetchUserPlaylists).not.toHaveBeenCalled();

      const accepted = vi.fn();
      messageListener(fetchMsg, { id: chrome.runtime.id, url: chrome.runtime.getURL('src/pages/options/index.html') }, accepted);
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledWith({ ok: true, playlists: [] }));
      expect(userPlaylists.fetchUserPlaylists).toHaveBeenCalledWith('account-a||');
    });


    it('returns false for invalid message schema without persisting a diagnostic', () => {
      const sendResponse = vi.fn();
      const handled = rawMessageListener({ invalid: 'unknown', storageSchemaVersion: 1 }, {}, sendResponse);

      expect(handled).toBe(false);
      expect(sendResponse).not.toHaveBeenCalled();
      expect(bgLogger.error).not.toHaveBeenCalled();
    });

    describe('REPORT_SESSION', () => {
      it('delegates to handleSessionReport and sends back the result', async () => {
        const sendResponse = vi.fn();
        const sessionPayload = { sessionIndex: 0, delegatedSessionId: 'brand123' };
        vi.mocked(sessionCoordinator.handleSessionReport).mockResolvedValueOnce({
          status: 'transitioned',
          session: sessionPayload,
        });

        const handled = messageListener(
          { type: 'REPORT_SESSION', payload: sessionPayload },
          {},
          sendResponse
        );

        expect(handled).toBe(true);
        await vi.waitFor(() => {
          expect(sessionCoordinator.handleSessionReport).toHaveBeenCalledWith(sessionPayload);
          expect(sendResponse).toHaveBeenCalledWith({
            status: 'transitioned',
            session: sessionPayload,
          });
        });
      });

      it('responds with unchanged status and logs error if handleSessionReport rejects', async () => {
        const sendResponse = vi.fn();
        const err = new Error('Session report failure');
        vi.mocked(sessionCoordinator.handleSessionReport).mockRejectedValueOnce(err);

        const handled = messageListener(
          { type: 'REPORT_SESSION', payload: { sessionIndex: 1 } },
          {},
          sendResponse
        );

        expect(handled).toBe(true);

        await vi.waitFor(() => {
          expect(bgLogger.error).toHaveBeenCalledWith(
            'Session',
            'Failed to handle session report',
            err
          );
          expect(sendResponse).toHaveBeenCalledWith({ status: 'unchanged' });
        });
      });
    });

    describe('MANUAL_SYNC and FULL_SYNC', () => {
      it('handles MANUAL_SYNC by executing quick sync with manual trigger', async () => {
        const sendResponse = vi.fn();
        const syncResult: SyncResult = { ok: true, syncType: 'quick', freshCount: 5, totalCached: 25 };
        vi.mocked(syncRunner.runSingleSync).mockResolvedValueOnce(syncResult);

        const handled = messageListener({ type: 'MANUAL_SYNC' }, {}, sendResponse);

        expect(handled).toBe(true);
        await vi.waitFor(() => {
          expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'manual', undefined, undefined);
          expect(sendResponse).toHaveBeenCalledWith(syncResult);
        });
      });

      it('handles FULL_SYNC by executing full sync with manual trigger', async () => {
        const sendResponse = vi.fn();
        const syncResult: SyncResult = { ok: true, syncType: 'full', videoCount: 200 };
        vi.mocked(syncRunner.runSingleSync).mockResolvedValueOnce(syncResult);

        const handled = messageListener({ type: 'FULL_SYNC' }, {}, sendResponse);

        expect(handled).toBe(true);
        await vi.waitFor(() => {
          expect(syncRunner.runSingleSync).toHaveBeenCalledWith('full', 'manual', undefined, undefined);
          expect(sendResponse).toHaveBeenCalledWith(syncResult);
        });
      });

      it('catches Error rejection in manual sync and responds with failure SyncResult', async () => {
        const sendResponse = vi.fn();
        const err = new Error('Network timeout');
        vi.mocked(syncRunner.runSingleSync).mockRejectedValueOnce(err);

        const handled = messageListener({ type: 'MANUAL_SYNC' }, {}, sendResponse);

        expect(handled).toBe(true);

        await vi.waitFor(() => {
          expect(bgLogger.error).toHaveBeenCalledWith(
            'Sync',
            'Manual sync failed unexpectedly',
            err
          );
          expect(sendResponse).toHaveBeenCalledWith({
            ok: false,
            syncType: 'quick',
            error: 'Network timeout',
          });
        });
      });

      it('catches non-Error rejection in full sync and responds with failure SyncResult', async () => {
        const sendResponse = vi.fn();
        vi.mocked(syncRunner.runSingleSync).mockRejectedValueOnce('Unknown failure string');

        const handled = messageListener({ type: 'FULL_SYNC' }, {}, sendResponse);

        expect(handled).toBe(true);

        await vi.waitFor(() => {
          expect(bgLogger.error).toHaveBeenCalledWith(
            'Sync',
            'Manual sync failed unexpectedly',
            'Unknown failure string'
          );
          expect(sendResponse).toHaveBeenCalledWith({
            ok: false,
            syncType: 'full',
            error: 'Unknown failure string',
          });
        });
      });
    });

    it('accepts cancellation only from an options view and forwards the selected run', async () => {
      const sendResponse = vi.fn();
      const runId = crypto.randomUUID();
      const message = { type: 'CANCEL_SYNC', dataSyncId: 'account-a||', runId };
      messageListener(message, { id: 'laterfeed', url: 'https://www.youtube.com/' }, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: false }));
      expect(syncRunner.cancelRequestedSync).not.toHaveBeenCalled();

      messageListener(message, { id: 'laterfeed', url: 'chrome-extension://laterfeed/src/pages/options/index.html' }, sendResponse);
      await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true, cancelled: true }));
      expect(syncRunner.cancelRequestedSync).toHaveBeenCalledExactlyOnceWith('account-a||', runId);
    });

    describe('OPPORTUNISTIC_SYNC', () => {
      it('responds with ok: true after readiness', async () => {
        const sendResponse = vi.fn();
        const handled = messageListener({ type: 'OPPORTUNISTIC_SYNC', dataSyncId: 'account-a||' }, {}, sendResponse);

        expect(handled).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true, started: true }));
      });

      it('delegates profile-specific activation to the sync runner', async () => {
        messageListener({ type: 'OPPORTUNISTIC_SYNC', dataSyncId: 'account-b||' }, {}, vi.fn());
        await vi.waitFor(() => expect(syncRunner.startSync).toHaveBeenCalledExactlyOnceWith('quick', 'tab-activation', 'account-b||'));
      });

      it('ignores a request without a profile', async () => {
        const response = vi.fn();
        messageListener({ type: 'OPPORTUNISTIC_SYNC' }, {}, response);
        await vi.waitFor(() => expect(response).toHaveBeenCalledWith({ ok: true, started: false }));
        expect(syncRunner.startSync).not.toHaveBeenCalled();
      });

      it('logs a rejected activation request', async () => {
        const failure = new Error('Opportunistic crash');
        vi.mocked(syncRunner.startSync).mockRejectedValueOnce(failure);
        messageListener({ type: 'OPPORTUNISTIC_SYNC', dataSyncId: 'account-a||' }, {}, vi.fn());
        await vi.waitFor(() => expect(bgLogger.error).toHaveBeenCalledWith('Sync', 'Could not start opportunistic sync', failure));
      });
    });

    describe('APPEND_LOG', () => {
      it('awaits persistence before acknowledging warn level', async () => {
        let release: (() => void) | undefined;
        vi.mocked(storage.appendSyncLog).mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
        const sendResponse = vi.fn();
        const warnEntry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z',
          level: 'warn',
          context: 'TestContext',
          message: 'Warning message',
        };

        const handled = messageListener(
          { type: 'APPEND_LOG', payload: warnEntry },
          {},
          sendResponse
        );

        expect(handled).toBe(true);
        await vi.waitFor(() => expect(storage.appendSyncLog).toHaveBeenCalledWith(warnEntry));
        expect(sendResponse).not.toHaveBeenCalled();
        release?.();
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
      });

      it('returns a failed acknowledgement when persistence rejects', async () => {
        vi.mocked(storage.appendSyncLog).mockRejectedValueOnce(new Error('storage failed'));
        const sendResponse = vi.fn();
        const entry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z', level: 'warn', context: 'TestContext', message: 'Warning message',
        };

        const handled = messageListener({ type: 'APPEND_LOG', payload: entry }, {}, sendResponse);

        expect(handled).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: false }));
      });

      it('catches exceptions thrown by the success response callback', async () => {
        const responseError = new Error('response callback failed');
        const sendResponse = vi.fn()
          .mockImplementationOnce(() => { throw responseError; })
          .mockImplementationOnce(() => {});
        const entry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z', level: 'warn', context: 'TestContext', message: 'Warning message',
        };

        const handled = messageListener({ type: 'APPEND_LOG', payload: entry }, {}, sendResponse);

        expect(handled).toBe(true);
        await vi.waitFor(() => expect(bgLogger.warn).toHaveBeenCalledWith(
          'Messages', 'Could not deliver extension message response', responseError,
        ));
        expect(sendResponse).toHaveBeenCalledOnce();
      });

      it('appends log entry for error level', async () => {
        const sendResponse = vi.fn();
        const errorEntry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z',
          level: 'error',
          context: 'TestContext',
          message: 'Error message',
        };

        const handled = messageListener(
          { type: 'APPEND_LOG', payload: errorEntry },
          {},
          sendResponse
        );

        expect(handled).toBe(true);
        await vi.waitFor(() => expect(storage.appendSyncLog).toHaveBeenCalledWith(errorEntry));
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
      });

      it('does not append log entry for info level', async () => {
        const sendResponse = vi.fn();
        const infoEntry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z',
          level: 'info',
          context: 'TestContext',
          message: 'Informational message',
        };

        const handled = messageListener(
          { type: 'APPEND_LOG', payload: infoEntry },
          {},
          sendResponse
        );

        expect(handled).toBe(true);
        expect(storage.appendSyncLog).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
      });

      it('does not append log entry for debug level', async () => {
        const sendResponse = vi.fn();
        const debugEntry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z',
          level: 'debug',
          context: 'TestContext',
          message: 'Debug message',
        };

        const handled = messageListener(
          { type: 'APPEND_LOG', payload: debugEntry },
          {},
          sendResponse
        );

        expect(handled).toBe(true);
        expect(storage.appendSyncLog).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
      });

      it('silently rejects oversized page logs without persistent invalid-message logging', () => {
        const sendResponse = vi.fn();
        const handled = rawMessageListener({
          type: 'APPEND_LOG',
          payload: { timestamp: '2026-10-01T12:00:00Z', level: 'error', context: 'Page', message: 'x'.repeat(2_001) },
          storageSchemaVersion: 1,
        }, {}, sendResponse);

        expect(handled).toBe(false);
        expect(bgLogger.error).not.toHaveBeenCalledWith('Alarms', 'Invalid extension message', expect.anything());
        expect(storage.appendSyncLog).not.toHaveBeenCalled();
        expect(sendResponse).not.toHaveBeenCalled();
      });

      it('rate limits APPEND_LOG messages by sender tab', async () => {
        const sendResponse = vi.fn();
        const entry: LogEntry = {
          timestamp: '2026-10-01T12:00:00Z', level: 'warn', context: 'Page', message: 'Warning',
        };

        for (let index = 0; index < 21; index += 1) {
          messageListener({ type: 'APPEND_LOG', payload: entry }, { tab: { id: 42 } }, sendResponse);
        }

        await vi.waitFor(() => {
          expect(sendResponse).toHaveBeenCalledWith({ ok: false, reason: 'rate_limited' });
          expect(storage.appendSyncLog).toHaveBeenCalledTimes(20);
        });
      });
    });
  });

  describe('chrome.alarms.onAlarm', () => {
    it('waits for storage readiness before handling an alarm', async () => {
      let release: (() => void) | undefined;
      vi.mocked(storageAccess.ensureStorageAccess).mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
      alarmListener({ name: profileSyncAlarmName(QUICK_ALARM_NAME, 'account-a||'), scheduledTime: 123 });
      expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
      release?.();
      await vi.waitFor(() => expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'alarm-quick', 'account-a||'));
    });

    it('dispatches a session renewal alarm without starting a playlist sync', async () => {
      alarmListener({ name: identity.SESSION_RENEWAL_ALARM, scheduledTime: 123 });
      await vi.waitFor(() => expect(identity.handleSessionRenewalAlarm).toHaveBeenCalledOnce());
      expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    });

    it('triggers quick sync on QUICK_ALARM_NAME', async () => {
      alarmListener({ name: profileSyncAlarmName(QUICK_ALARM_NAME, 'account-a||'), scheduledTime: 123 });

      await vi.waitFor(() => expect(syncRunner.runSingleSync).toHaveBeenCalledWith('quick', 'alarm-quick', 'account-a||'));
    });

    it('logs error if quick alarm sync rejects', async () => {
      const err = new Error('Quick sync fail');
      vi.mocked(syncRunner.runSingleSync).mockRejectedValueOnce(err);

      alarmListener({ name: profileSyncAlarmName(QUICK_ALARM_NAME, 'account-a||'), scheduledTime: 123 });

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith(
          'Alarms',
          'Quick alarm sync failed unexpectedly',
          err
        );
      });
    });

    it('triggers full sync on FULL_ALARM_NAME with alarm-full trigger', async () => {
      alarmListener({ name: profileSyncAlarmName(FULL_ALARM_NAME, 'account-a||'), scheduledTime: 123 });

      await vi.waitFor(() => expect(syncRunner.runSingleSync).toHaveBeenCalledWith('full', 'alarm-full', 'account-a||'));
    });

    it('triggers full sync on FULL_SYNC_RETRY_ALARM_NAME with retry trigger', async () => {
      alarmListener({ name: profileSyncAlarmName(FULL_SYNC_RETRY_ALARM_NAME, 'account-a||'), scheduledTime: 123 });

      await vi.waitFor(() => expect(syncRunner.runSingleSync).toHaveBeenCalledWith('full', 'retry', 'account-a||'));
    });

    it('ignores legacy alarms with no profile owner', async () => {
      alarmListener({ name: 'yt-wl-install-full-sync', scheduledTime: 123 });
      alarmListener({ name: FULL_ALARM_NAME, scheduledTime: 123 });
      await Promise.resolve();
      expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    });

    it('logs error if full alarm sync rejects', async () => {
      const err = new Error('Full sync fail');
      vi.mocked(syncRunner.runSingleSync).mockRejectedValueOnce(err);

      alarmListener({ name: profileSyncAlarmName(FULL_ALARM_NAME, 'account-a||'), scheduledTime: 123 });

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith(
          'Alarms',
          'Full alarm sync failed unexpectedly',
          err
        );
      });
    });

    it('ignores unrecognized alarms', () => {
      alarmListener({ name: 'unrelated-alarm', scheduledTime: 123 });

      expect(syncRunner.runSingleSync).not.toHaveBeenCalled();
    });
  });

  describe('chrome.runtime.onInstalled', () => {
    it('waits for storage readiness before installation work', async () => {
      let release: (() => void) | undefined;
      vi.mocked(storageAccess.ensureStorageAccess).mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
      installedListener({ reason: 'install' });
      expect(storage.resetFullSyncFailureCount).not.toHaveBeenCalled();
      release?.();
      await vi.waitFor(() => expect(storage.resetFullSyncFailureCount).toHaveBeenCalled());
    });

    it('clears InnerTube cache and cached remote config, resets failures, sets up alarms, and refreshes remote config on update', async () => {
      installedListener({ reason: 'update' });

      await vi.waitFor(() => {
        expect(innertubeCache.clearInnertubeContextCache).toHaveBeenCalledTimes(1);
        expect(storage.clearRemoteConfigState).toHaveBeenCalledTimes(1);
        expect(storage.resetFullSyncFailureCount).toHaveBeenCalledTimes(1);
        expect(alarms.setupAlarms).toHaveBeenCalledTimes(1);
        expect(remoteConfig.fetchRemoteConfig).toHaveBeenCalledExactlyOnceWith({ revalidate: true });
      });
    });

    it('does not clear InnerTube cache or cached remote config on install reason', async () => {
      installedListener({ reason: 'install' });

      await vi.waitFor(() => {
        expect(innertubeCache.clearInnertubeContextCache).not.toHaveBeenCalled();
        expect(storage.clearRemoteConfigState).not.toHaveBeenCalled();
        expect(storage.resetFullSyncFailureCount).toHaveBeenCalledTimes(1);
        expect(alarms.setupAlarms).toHaveBeenCalledTimes(1);
        expect(remoteConfig.fetchRemoteConfig).toHaveBeenCalledExactlyOnceWith({ revalidate: true });
      });
    });

    it('catches and logs remoteConfig refresh failure without throwing', async () => {
      const err = new Error('Remote config error');
      vi.mocked(remoteConfig.fetchRemoteConfig).mockRejectedValueOnce(err);

      await installedListener({ reason: 'install' });

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith(
          'Install',
          'Remote config refresh on install failed',
          err
        );
      });
    });

    it('catches and logs install handler top-level failure', async () => {
      const err = new Error('Failure counter reset failed');
      vi.mocked(storage.resetFullSyncFailureCount).mockRejectedValueOnce(err);

      await installedListener({ reason: 'install' });

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith('Install', 'Install handler failed', err);
      });
    });
  });

  describe('chrome.runtime.onStartup', () => {
    it('serializes startup-immediate setup after a failing normal reconciliation', async () => {
      await vi.waitFor(() => expect(alarms.setupAlarms).toHaveBeenCalled());
      vi.mocked(alarms.setupAlarms).mockClear();
      vi.mocked(storage.resetFullSyncFailureCount).mockClear();

      let rejectNormalSetup: ((error: Error) => void) | undefined;
      vi.mocked(alarms.setupAlarms).mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
        rejectNormalSetup = reject;
      }));

      const retryResponse = vi.fn();
      messageListener({ type: 'RETRY_STORAGE_INITIALIZATION' }, {}, retryResponse);
      await vi.waitFor(() => expect(alarms.setupAlarms).toHaveBeenCalledOnce());
      expect(alarms.setupAlarms).toHaveBeenLastCalledWith({ preserveExisting: true });

      startupListener();
      expect(storage.resetFullSyncFailureCount).not.toHaveBeenCalled();
      expect(alarms.setupAlarms).toHaveBeenCalledOnce();

      rejectNormalSetup?.(new Error('normal reconciliation failed'));
      await vi.waitFor(() => expect(alarms.setupAlarms).toHaveBeenLastCalledWith({ immediateQuick: true }));
      expect(storage.resetFullSyncFailureCount).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(retryResponse).toHaveBeenCalledWith({ status: 'ready', version: 1 }));
    });

    it('resets full sync failure count, configures alarms with immediate quick sync, and refreshes remote config', async () => {
      await startupListener();

      await vi.waitFor(() => {
        expect(storage.resetFullSyncFailureCount).toHaveBeenCalledTimes(1);
        expect(alarms.setupAlarms).toHaveBeenCalledWith({ immediateQuick: true });
        expect(remoteConfig.fetchRemoteConfig).toHaveBeenCalledTimes(1);
      });
    });

    it('catches and logs remoteConfig refresh failure on startup without throwing', async () => {
      const err = new Error('Startup remote config error');
      vi.mocked(remoteConfig.fetchRemoteConfig).mockRejectedValueOnce(err);

      await startupListener();

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith(
          'Startup',
          'Remote config refresh on startup failed',
          err
        );
      });
    });

    it('catches and logs startup setup failure', async () => {
      const err = new Error('Startup alarm error');
      vi.mocked(alarms.setupAlarms).mockRejectedValueOnce(err);

      await startupListener();

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith(
          'Alarms',
          'Startup alarm setup failed',
          err
        );
      });
    });
  });

  describe('chrome.storage.onChanged', () => {
    const baseSettings: AppSettings = {
      enabled: true,
      syncInterval: '30',
      fullSyncInterval: '1440',
      maxVideos: 500,
      displayMode: 'first-row',
      previousDisplayMode: 'first-row',
      horizontalTopRow: false,
      scrollTopRowWithWheel: true,
      showNotifications: true,
      videoOrder: 'default',
      filterAds: false,
      filterWatched: false,
      filterWatchedThreshold: 80,
      playlistId: 'WL',
      archivePlaylistId: '',
      archivePlaylistTitle: '',
    };

    it('ignores storage changes from non-local areas', () => {
      storageListener(
        {
          settings: {
            oldValue: baseSettings,
            newValue: { ...baseSettings, playlistId: 'PL123' },
          },
        },
        'sync'
      );

      expect(storage.resetFullSyncFailureCount).not.toHaveBeenCalled();
      expect(alarms.syncAlarmsOnSettingsChange).not.toHaveBeenCalled();
    });

    it('ignores local changes that do not touch settings', () => {
      storageListener(
        {
          cachedVideos: {
            oldValue: [],
            newValue: [{ id: '1' }],
          },
        },
        'local'
      );

      expect(storage.resetFullSyncFailureCount).not.toHaveBeenCalled();
      expect(alarms.syncAlarmsOnSettingsChange).not.toHaveBeenCalled();
    });

    it('resets failure count and syncs alarms when playlistId changes', async () => {
      const oldSettings = { ...baseSettings, playlistId: 'WL' };
      const newSettings = { ...baseSettings, playlistId: 'PL_NEW' };
      vi.mocked(storage.loadSettings).mockResolvedValueOnce(newSettings);

      storageListener(
        {
          settings: {
            oldValue: oldSettings,
            newValue: newSettings,
          },
        },
        'local'
      );

      await vi.waitFor(() => {
        expect(storage.resetFullSyncFailureCount).toHaveBeenCalledTimes(1);
        expect(alarms.syncAlarmsOnSettingsChange).toHaveBeenCalledWith('account-a||', oldSettings, newSettings);
      });
    });

    it('syncs alarms without resetting failure count when playlistId is unchanged', async () => {
      const oldSettings = { ...baseSettings, syncInterval: '30' };
      const newSettings = { ...baseSettings, syncInterval: '15' };
      vi.mocked(storage.loadSettings).mockResolvedValueOnce(newSettings);

      storageListener(
        {
          settings: {
            oldValue: oldSettings,
            newValue: newSettings,
          },
        },
        'local'
      );

      await vi.waitFor(() => {
        expect(storage.resetFullSyncFailureCount).not.toHaveBeenCalled();
        expect(alarms.syncAlarmsOnSettingsChange).toHaveBeenCalledWith('account-a||', oldSettings, newSettings);
      });
    });

    it('logs error if handling settings change fails', async () => {
      const err = new Error('Alarm sync failed');
      vi.mocked(storage.loadSettings).mockResolvedValueOnce({ ...baseSettings, syncInterval: '60' });
      vi.mocked(alarms.syncAlarmsOnSettingsChange).mockRejectedValueOnce(err);

      storageListener(
        {
          settings: {
            oldValue: baseSettings,
            newValue: { ...baseSettings, syncInterval: '60' },
          },
        },
        'local'
      );

      await vi.waitFor(() => {
        expect(bgLogger.error).toHaveBeenCalledWith(
          'Alarms',
          'Failed to handle settings storage change',
          err
        );
      });
    });
  });
});
