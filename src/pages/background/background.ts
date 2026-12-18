/** Background service worker: quick/full sync scheduling and manual triggers. */

import { setupAlarms, syncAlarmsOnSettingsChange } from './alarms';
import { FULL_SYNC_RETRY_ALARM_NAME, parseProfileSyncAlarm, QUICK_ALARM_NAME } from '../../shared/syncAlarms';
import { cancelActiveSync, cancelRequestedSync, runSingleSync, startSync } from './syncRunner';
import { fetchRemoteConfig } from './remoteConfig';
import {
  appendSyncLog,
  clearRemoteConfigState,
  loadSettings,
  loadSessionInfo,
  loadSyncMeta,
  removeCachedVideo,
  resetFullSyncFailureCount,
  saveLastDismissedAnnouncementId,
  saveSearchPanelVisibility,
} from '../../shared/storage';
import type { AppSettings, LogEntry, SyncResult, SyncType } from '../../shared/types';
import * as v from 'valibot';
import { ExtensionMessageSchema } from '../../shared/schemas';
import { isLaterFeedAccountMessage } from '../../shared/laterfeedMessages';
import { bgLogger } from './backgroundLogger';
import { logger } from '../../shared/logger';
import { handleSessionReport, saveAccountSettings } from './sessionCoordinator';
import { runAccountOperation } from './accountOperations';
import { clearInnertubeContextCache } from './innertubeCache';
import { initCommands } from './commands';
import { CURRENT_STORAGE_VERSION, StorageAccessError, configureStorageAccess, ensureStorageAccess } from '../../shared/storageAccess';
import { ensureStorageReady, getStorageStatus, isStorageReady, resetStorageData, retryStorageInitialization } from './storageMigrations';
import { handleLaterFeedAccount, handlePlusExpiryAlarm, handleSessionRenewalAlarm, initializeLaterFeedAccess, PLUS_EXPIRY_ALARM, SESSION_RENEWAL_ALARM } from './plusAccount';
import { initSupportLogging } from '../../shared/supportLogging';
import { appendSupportLog, controlSupportRecording } from './supportRecorder';
import { moveVideoToArchivePlaylist, verifyArchivePlaylist } from './playlistActions';
import { fetchUserPlaylists } from './userPlaylists';

const APPEND_LOG_WINDOW_MS = 10_000;
const APPEND_LOG_MAX_PER_TAB = 20;
const APPEND_LOG_MAX_TRACKED_TABS = 64;
const appendLogRateLimits = new Map<number, { windowStart: number; count: number }>();

configureStorageAccess(ensureStorageReady);

async function updateStorageBadge(failed: boolean): Promise<void> {
  try { await chrome.action.setBadgeText({ text: failed ? '!' : '' }); }
  catch (error) { logger.error('Could not update the storage status badge:', error); }
}

async function initializeStorageWithBadge(retry = false): Promise<void> {
  try {
    if (retry) await retryStorageInitialization();
    else await ensureStorageReady();
  } catch (error) {
    await updateStorageBadge(true);
    throw error;
  }
  await updateStorageBadge(false);
}

async function resetStorageWithBadge(): Promise<void> {
  try {
    try { await chrome.alarms?.clearAll?.(); }
    catch (error) { logger.warn('Could not clear alarms before storage reset:', error); }
    await resetStorageData();
  } catch (error) {
    await updateStorageBadge(true);
    throw error;
  }
  await updateStorageBadge(false);
}

function reconcileAlarms(options: { immediateQuick?: boolean } = {}): Promise<void> {
  return runAccountOperation(async () => {
    await ensureStorageAccess();
    if (options.immediateQuick) await resetFullSyncFailureCount((await loadSessionInfo()).dataSyncId);
    await setupAlarms(options.immediateQuick ? { immediateQuick: true } : { preserveExisting: true });
  });
}

function isAppendLogMessage(message: unknown): boolean {
  return typeof message === 'object' && message !== null && 'type' in message
    && (message.type === 'APPEND_LOG' || message.type === 'APPEND_SUPPORT_LOG');
}

function isAppendLogRateLimited(tabId: number): boolean {
  const now = Date.now();
  let state = appendLogRateLimits.get(tabId);
  if (!state) {
    if (appendLogRateLimits.size >= APPEND_LOG_MAX_TRACKED_TABS) {
      const oldestTabId = appendLogRateLimits.keys().next().value;
      if (oldestTabId !== undefined) appendLogRateLimits.delete(oldestTabId);
    }
    state = { windowStart: now, count: 0 };
    appendLogRateLimits.set(tabId, state);
  } else if (now - state.windowStart >= APPEND_LOG_WINDOW_MS) {
    state.windowStart = now;
    state.count = 0;
    // Refresh insertion order so the map evicts least recently active tabs.
    appendLogRateLimits.delete(tabId);
    appendLogRateLimits.set(tabId, state);
  }

  state.count += 1;
  return state.count > APPEND_LOG_MAX_PER_TAB;
}

async function handleInstalled(details: chrome.runtime.InstalledDetails): Promise<void> {
  if (details.reason === 'update') {
    await clearInnertubeContextCache();
    await clearRemoteConfigState();
  }
  await runAccountOperation(async () => resetFullSyncFailureCount((await loadSessionInfo()).dataSyncId));
  fetchRemoteConfig({ revalidate: true }).catch((err) => {
    bgLogger.error('Install', 'Remote config refresh on install failed', err);
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  ensureStorageAccess().then(async () => {
    if (alarm.name === PLUS_EXPIRY_ALARM || alarm.name === SESSION_RENEWAL_ALARM) {
      const check = alarm.name === SESSION_RENEWAL_ALARM ? handleSessionRenewalAlarm() : handlePlusExpiryAlarm();
      await check.catch(() => logger.error('LaterFeed scheduled check failed'));
      return;
    }

    const target = parseProfileSyncAlarm(alarm.name);
    if (!target) return;
    const type = target.label === QUICK_ALARM_NAME ? 'quick' : 'full';
    const trigger = type === 'quick' ? 'alarm-quick' : target.label === FULL_SYNC_RETRY_ALARM_NAME ? 'retry' : 'alarm-full';
    await runSingleSync(type, trigger, target.dataSyncId).catch(error => {
      bgLogger.error('Alarms', type === 'quick' ? 'Quick alarm sync failed unexpectedly' : 'Full alarm sync failed unexpectedly', error);
    });
  }).catch((error: unknown) => {
    logger.error('Alarm readiness handler failed:', error);
  });
});

chrome.runtime.onMessage.addListener((message: unknown, sender, rawSendResponse) => {
  const sendResponse = (value?: unknown): void => {
    try { rawSendResponse(value); }
    catch (error) {
      if (isStorageReady()) bgLogger.warn('Messages', 'Could not deliver extension message response', error);
      else logger.warn('Could not deliver extension message response:', error);
    }
  };
  const rawVersion = typeof message === 'object' && message !== null && 'storageSchemaVersion' in message
    ? message.storageSchemaVersion
    : undefined;
  if (rawVersion !== CURRENT_STORAGE_VERSION) {
    sendResponse({ ok: false, error: 'Reload the extension page to use the current storage format.', status: 'error', code: 'client-version-mismatch', message: 'Reload the extension page to use the current storage format.' });
    return false;
  }
  const parsedMessage = v.safeParse(ExtensionMessageSchema, message);
  if (!parsedMessage.success) {
    if (!isAppendLogMessage(message)) {
      logger.error('Invalid extension message:', v.flatten(parsedMessage.issues));
    }
    return false;
  }
  const validMessage = parsedMessage.output;

  if (validMessage.type === 'GET_STORAGE_STATUS') {
    getStorageStatus().then(sendResponse).catch((error: unknown) => {
      logger.error('Could not read storage status:', error);
      sendResponse({ status: 'error', code: 'migration-failed', message: 'Storage initialization failed.' });
    });
    return true;
  }

  if (validMessage.type === 'RETRY_STORAGE_INITIALIZATION') {
    void (async () => {
      try {
        await initializeStorageWithBadge(true);
        await reconcileAlarms();
      } catch (error) { logger.error('Storage retry failed:', error); }
      sendResponse(await getStorageStatus());
    })().catch((error: unknown) => { logger.error('Could not report storage retry outcome:', error); });
    return true;
  }

  if (validMessage.type === 'RESET_STORAGE_DATA') {
    if (!isOptionsSender(sender)) {
      sendResponse({ status: 'error', code: 'client-version-mismatch', message: 'Storage reset is only available from extension settings.' });
      return false;
    }
    void (async () => {
      try {
        await resetStorageWithBadge();
        await reconcileAlarms();
      } catch (error) { logger.error('Storage reset failed:', error); }
      sendResponse(await getStorageStatus());
    })().catch((error: unknown) => { logger.error('Could not report storage reset outcome:', error); });
    return true;
  }

  // Register listeners synchronously above; defer every domain handler until
  // the storage migration has reached its verified commit point.
  ensureStorageAccess().then(() => {
    dispatchDomainMessage(validMessage, sender, sendResponse);
  }).catch((error: unknown) => {
    logger.error('Storage unavailable; rejecting extension request:', error);
    const code = error instanceof StorageAccessError ? error.code : 'migration-failed';
    const message = error instanceof StorageAccessError ? error.message : 'Storage initialization failed.';
    sendResponse({ ok: false, error: message, status: 'error', code, message });
  });
  return true;
});

function isOptionsSender(sender: chrome.runtime.MessageSender): boolean {
  // Content scripts share our extension ID; these controls belong to the popup/options page.
  const optionsUrl = chrome.runtime.getURL('src/pages/options/index.html');
  const senderUrl = sender.url?.split(/[?#]/, 1)[0];
  return sender.id === chrome.runtime.id && senderUrl === optionsUrl;
}

function isYouTubeTopFrame(sender: chrome.runtime.MessageSender): boolean {
  return sender.frameId === 0 && !!sender.url?.startsWith('https://www.youtube.com/');
}

function dispatchDomainMessage(
  validMessage: v.InferOutput<typeof ExtensionMessageSchema>,
  sender: chrome.runtime.MessageSender,
  sendResponse: (value?: unknown) => void,
): void {

  if (validMessage.type === 'DISMISS_ANNOUNCEMENT') {
    if (!isOptionsSender(sender)) { sendResponse({ ok: false, error: 'forbidden' }); return; }
    void saveLastDismissedAnnouncementId(validMessage.id).then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        bgLogger.error('Announcements', 'Failed to save announcement dismissal', error);
        sendResponse({ ok: false });
      });
    return;
  }

  if (validMessage.type === 'SET_SEARCH_PANEL_VISIBILITY') {
    if (!isYouTubeTopFrame(sender)) { sendResponse({ ok: false }); return; }
    void saveSearchPanelVisibility(validMessage.payload.visible).then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        logger.error('Failed to save search panel visibility:', error);
        sendResponse({ ok: false });
      });
    return;
  }

  if (validMessage.type === 'CONTROL_SUPPORT_RECORDING') {
    if (!isOptionsSender(sender)) { sendResponse({ ok: false, error: 'forbidden' }); return; }
    void controlSupportRecording(validMessage.action).then(capture => sendResponse({ ok: true, capture }))
      .catch((error: unknown) => {
        console.warn('[WL:Diagnostics] Support control failed', error);
        sendResponse({ ok: false, error: 'Support recording could not be updated.' });
      });
    return;
  }

  if (validMessage.type === 'APPEND_SUPPORT_LOG') {
    const permitted = validMessage.source === 'options' ? isOptionsSender(sender)
      : !!sender.tab && (validMessage.source === 'page' || validMessage.source === 'isolated');
    if (!permitted) { sendResponse({ ok: false, error: 'forbidden' }); return; }
    void appendSupportLog(validMessage, sender.tab?.id).then(ok => sendResponse({ ok }))
      .catch((error: unknown) => {
        // Console-only: persisting this error would recursively enter the failed recorder.
        console.warn('[WL:Diagnostics] Support write failed', error);
        sendResponse({ ok: false, error: 'Support log could not be saved.' });
      });
    return;
  }

  if (isLaterFeedAccountMessage(validMessage)) {
    if (!isOptionsSender(sender)) {
      sendResponse({ ok: false, error: 'forbidden' });
      return;
    }
    const openFullView = 'openFullView' in validMessage && validMessage.openFullView === true;
    void handleLaterFeedAccount(validMessage.type, openFullView).then(sendResponse).catch(() => {
      logger.error('LaterFeed identity request failed');
      sendResponse({ ok: false, error: 'unavailable' });
    });
    return;
  }

  if (validMessage.type === 'SAVE_ACCOUNT_SETTINGS') {
    // Settings are extension-owned controls, not a page-origin privileged action.
    if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) {
      sendResponse({ ok: false, error: 'Settings can only be changed from extension controls' });
      return;
    }
    saveAccountSettings(validMessage.dataSyncId, validMessage.settings, validMessage.syncChangedPlaylist)
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        bgLogger.error('Settings', 'Failed to save account settings', error);
        sendResponse({ ok: false, error: 'Could not save account settings' });
      });
    return;
  }

  if (validMessage.type === 'REMOVE_CACHED_VIDEO') {
    // The isolated content script binds the removal to its document's YouTube profile.
    if (!isYouTubeTopFrame(sender)) {
      sendResponse({ ok: false });
      return;
    }
    runAccountOperation(async () => {
      const { dataSyncId, playlistId, videoId } = validMessage;
      const settings = await loadSettings(dataSyncId);
      if (!settings.enabled || settings.playlistId !== playlistId) return { ok: false };
      const meta = await loadSyncMeta(dataSyncId, playlistId);
      if (meta.syncedPlaylistId !== playlistId) return { ok: false };
      await cancelActiveSync(dataSyncId);
      return { ok: await removeCachedVideo(videoId, dataSyncId) };
    }).then(sendResponse).catch((error: unknown) => {
      bgLogger.error('Cache', 'Failed to remove cached video', error);
      sendResponse({ ok: false });
    });
    return;
  }

  if (validMessage.type === 'MOVE_PLAYLIST_VIDEO') {
    if (!isYouTubeTopFrame(sender)) {
      sendResponse({ ok: false, error: 'Move requests must originate from YouTube' });
      return;
    }
    moveVideoToArchivePlaylist(validMessage)
      .then(sendResponse)
      .catch((error: unknown) => {
        bgLogger.error('Archive', 'Failed to move video to destination playlist', error);
        sendResponse({ ok: false, error: 'Could not move video to playlist' });
      });
    return;
  }

  if (validMessage.type === 'VERIFY_ARCHIVE_PLAYLIST') {
    if (!isOptionsSender(sender)) {
      sendResponse({ status: 'skipped' });
      return;
    }
    verifyArchivePlaylist(validMessage.dataSyncId, validMessage.playlistId)
      .then(sendResponse)
      .catch((error: unknown) => {
        bgLogger.warn('Archive', 'Could not verify archive playlist', error);
        sendResponse({ status: 'skipped' });
      });
    return;
  }

  if (validMessage.type === 'FETCH_USER_PLAYLISTS') {
    if (!isOptionsSender(sender)) {
      sendResponse({ ok: false, reason: 'unavailable', error: 'forbidden' });
      return;
    }
    fetchUserPlaylists(validMessage.dataSyncId)
      .then(sendResponse)
      .catch((error: unknown) => {
        bgLogger.warn('Playlists', 'Could not load user playlists', error);
        sendResponse({ ok: false, reason: 'unavailable', error: 'Could not load playlists from YouTube.' });
      });
    return;
  }

  if (validMessage.type === 'REPORT_SESSION') {
    handleSessionReport(validMessage.payload)
      .then((result) => sendResponse(result))
      .catch((error) => {
        bgLogger.error('Session', 'Failed to handle session report', error);
        sendResponse({ status: 'unchanged' });
      });
    return;
  }

  if (validMessage.type === 'MANUAL_SYNC' || validMessage.type === 'FULL_SYNC') {
    const syncType: SyncType = validMessage.type === 'FULL_SYNC' ? 'full' : 'quick';
    runSingleSync(syncType, 'manual', validMessage.dataSyncId, validMessage.runId)
      .then((result) => sendResponse(result))
      .catch((error) => {
        bgLogger.error('Sync', 'Manual sync failed unexpectedly', error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        sendResponse({ ok: false, syncType, error: errorMessage } satisfies SyncResult);
      });
    return;
  }

  if (validMessage.type === 'CANCEL_SYNC') {
    if (!isOptionsSender(sender)) { sendResponse({ ok: false }); return; }
    cancelRequestedSync(validMessage.dataSyncId, validMessage.runId)
      .then(cancelled => sendResponse({ ok: true, cancelled }))
      .catch((error: unknown) => {
        bgLogger.error('Sync', 'Could not cancel sync', error);
        sendResponse({ ok: false });
      });
    return;
  }

  if (validMessage.type === 'OPPORTUNISTIC_SYNC') {
    const dataSyncId = validMessage.dataSyncId;
    if (!dataSyncId) {
      sendResponse({ ok: true, started: false });
      return;
    }
    runAccountOperation(() => startSync('quick', 'tab-activation', dataSyncId)).then(async ({ result, started }) => {
      sendResponse({ ok: true, started: started === true });
      await result.catch(error => bgLogger.error('Sync', 'Opportunistic sync failed', error));
    }).catch(error => {
      bgLogger.error('Sync', 'Could not start opportunistic sync', error);
      sendResponse({ ok: false });
    });
    return;
  }

  if (validMessage.type === 'APPEND_LOG') {
    const tabId = sender.tab?.id ?? -1;
    if (isAppendLogRateLimited(tabId)) {
      sendResponse({ ok: false, reason: 'rate_limited' });
      return;
    }

    const entry: LogEntry = validMessage.payload;
    if (entry.level === 'warn' || entry.level === 'error') {
      void appendSyncLog(entry)
        .then(() => sendResponse({ ok: true }))
        .catch((error: unknown) => {
          logger.error('Failed to persist or acknowledge page log entry', error);
          sendResponse({ ok: false });
        })
        .catch((error: unknown) => {
          logger.error('Failed to acknowledge page log entry', error);
        });
      return;
    }
    sendResponse({ ok: true });
    return;
  }

}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !isStorageReady()) return;
  if (changes.storageSchemaVersion) return;
  // Account commits already schedule alarms under their serialized operation.
  if (!changes.settings || changes.sessionInfo || changes.accountSettings) {
    return;
  }

  const oldSettings = changes.settings.oldValue as AppSettings | undefined;
  const newSettings = changes.settings.newValue as AppSettings | undefined;

  runAccountOperation(async () => {
    const currentSettings = await loadSettings();
    if (JSON.stringify(currentSettings) !== JSON.stringify(newSettings)) return;
    const { dataSyncId } = await loadSessionInfo();
    if (!dataSyncId) return;
    if (oldSettings?.playlistId !== newSettings?.playlistId) {
      await resetFullSyncFailureCount(dataSyncId);
    }
    await syncAlarmsOnSettingsChange(dataSyncId, oldSettings, newSettings);
  }).catch((error) => {
    bgLogger.error('Alarms', 'Failed to handle settings storage change', error);
  });
});

chrome.runtime.onInstalled.addListener((details) => {
  ensureStorageAccess().then(() => handleInstalled(details)).catch((error) => {
    if (isStorageReady()) bgLogger.error('Install', 'Install handler failed', error);
    else logger.error('Install handler blocked by storage initialization:', error);
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureStorageAccess().then(async () => {
    await reconcileAlarms({ immediateQuick: true });
    fetchRemoteConfig().catch((err) => {
      bgLogger.error('Startup', 'Remote config refresh on startup failed', err);
    });
  }).catch((error) => {
    if (isStorageReady()) bgLogger.error('Alarms', 'Startup alarm setup failed', error);
    else logger.error('Startup work blocked by storage initialization:', error);
  });
});

initCommands();
initSupportLogging('worker', message => {
  void appendSupportLog(message).catch((error: unknown) => {
    console.warn('[WL:Diagnostics] Support write failed', error);
  });
});

// Listener registration is complete before asynchronous initialization starts.
// Reconcile persisted alarms from the final migrated settings snapshot once.
void initializeStorageWithBadge().then(async () => {
  await Promise.all([reconcileAlarms(), initializeLaterFeedAccess()]);
}).catch((error: unknown) => {
  if (isStorageReady()) bgLogger.error('Alarms', 'Initial alarm reconciliation failed', error);
  // Storage failures stay console-only: bgLogger persists through the path that failed.
  else logger.error('Storage initialization failed:', error);
});
