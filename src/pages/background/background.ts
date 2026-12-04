/** Background service worker: quick/full sync scheduling and manual triggers. */

import {
  FULL_ALARM_NAME,
  FULL_SYNC_RETRY_ALARM_NAME,
  QUICK_ALARM_NAME,
  setupAlarms,
  syncAlarmsOnSettingsChange,
} from './alarms';
import { cancelActiveSync, cancelRequestedSync, runSingleSync } from './syncRunner';
import { fetchRemoteConfig } from './remoteConfig';
import {
  appendSyncLog,
  clearRemoteConfigState,
  loadLastOpportunisticAttemptTime,
  loadSettings,
  loadSessionInfo,
  loadSyncMeta,
  removeCachedVideo,
  resetFullSyncFailureCount,
  saveLastDismissedAnnouncementId,
  saveLastOpportunisticAttemptTime,
} from '../../shared/storage';
import type { AppSettings, LogEntry, SyncResult, SyncType } from '../../shared/types';
import * as v from 'valibot';
import { ExtensionMessageSchema } from '../../shared/schemas';
import { isLaterFeedAccountMessage } from '../../shared/laterfeedMessages';
import { bgLogger } from './backgroundLogger';
import { logger } from '../../shared/logger';
import { handleSessionReport, saveAccountSettings, SESSION_CHANGE_FULL_SYNC_ALARM_NAME } from './sessionCoordinator';
import { runAccountOperation } from './accountOperations';
import { clearInnertubeContextCache } from './innertubeCache';
import { initCommands } from './commands';
import { CURRENT_STORAGE_VERSION, StorageAccessError, configureStorageAccess, ensureStorageAccess } from '../../shared/storageAccess';
import { ensureStorageReady, getStorageStatus, isStorageReady, retryStorageInitialization } from './storageMigrations';
import { handleLaterFeedAccount, handlePlusExpiryAlarm, handleSessionRenewalAlarm, initializeLaterFeedAccess, PLUS_EXPIRY_ALARM, SESSION_RENEWAL_ALARM } from './plusAccount';
import { initSupportLogging } from '../../shared/supportLogging';
import { appendSupportLog, controlSupportRecording } from './supportRecorder';

/**
 * Cooldown period between opportunistic sync attempts triggered by tab visibility changes.
 * Prevents spamming InnerTube when users rapidly switch tabs or during consecutive failures.
 */
const OPPORTUNISTIC_COOLDOWN_MS = 5 * 60_000;
const APPEND_LOG_WINDOW_MS = 10_000;
const APPEND_LOG_MAX_PER_TAB = 20;
const APPEND_LOG_MAX_TRACKED_TABS = 64;
const appendLogRateLimits = new Map<number, { windowStart: number; count: number }>();
let alarmReconciliationQueue: Promise<void> = Promise.resolve();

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

function reconcileAlarms(options: { immediateQuick?: boolean } = {}): Promise<void> {
  const next = alarmReconciliationQueue.then(async () => {
    await ensureStorageAccess();
    await setupAlarms(options.immediateQuick ? { immediateQuick: true } : { preserveExisting: true });
  });
  // A failed reconciliation must not poison later startup or explicit retry work.
  alarmReconciliationQueue = next.catch(() => {});
  return next;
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
  await resetFullSyncFailureCount();
  fetchRemoteConfig({ revalidate: true }).catch((err) => {
    bgLogger.error('Install', 'Remote config refresh on install failed', err);
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  ensureStorageAccess().then(() => {
  if (alarm.name === PLUS_EXPIRY_ALARM || alarm.name === SESSION_RENEWAL_ALARM) {
    const check = alarm.name === SESSION_RENEWAL_ALARM
      ? handleSessionRenewalAlarm()
      : handlePlusExpiryAlarm();
    return check.catch(() => logger.error('LaterFeed scheduled check failed'));
  }
  if (alarm.name === QUICK_ALARM_NAME) {
    runSingleSync('quick', 'alarm-quick').catch((err) => {
      bgLogger.error('Alarms', 'Quick alarm sync failed unexpectedly', err);
    });
    return;
  }

  if (
    alarm.name === FULL_ALARM_NAME ||
    alarm.name === FULL_SYNC_RETRY_ALARM_NAME ||
    alarm.name === SESSION_CHANGE_FULL_SYNC_ALARM_NAME
  ) {
    const trigger =
      alarm.name === FULL_SYNC_RETRY_ALARM_NAME
        ? 'retry'
        : alarm.name === SESSION_CHANGE_FULL_SYNC_ALARM_NAME
          ? 'session-change'
          : 'alarm-full';
    runSingleSync('full', trigger).catch((err) => {
      bgLogger.error('Alarms', 'Full alarm sync failed unexpectedly', err);
    });
  }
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
    runAccountOperation(async () => {
      const [session, settings, meta] = await Promise.all([loadSessionInfo(), loadSettings(), loadSyncMeta()]);
      if (session.dataSyncId !== validMessage.dataSyncId || !settings.enabled
        || settings.playlistId !== validMessage.playlistId || meta.syncedPlaylistId !== validMessage.playlistId) {
        return { ok: false };
      }
      await cancelActiveSync();
      return { ok: await removeCachedVideo(validMessage.videoId) };
    }).then(sendResponse).catch((error: unknown) => {
      bgLogger.error('Cache', 'Failed to remove cached video', error);
      sendResponse({ ok: false });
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

  // Opportunistic Sync: Triggered by content script when a tab becomes visible.
  // We strictly gate this by the user's configured syncInterval and an attempt cooldown
  // to prevent spamming the API during frequent tab-switching (alt-tabbing) or consecutive failures.
  if (validMessage.type === 'OPPORTUNISTIC_SYNC') {
    (async () => {
      const session = await loadSessionInfo();
      if (!validMessage.dataSyncId || validMessage.dataSyncId !== session.dataSyncId) return;
      const lastAttempt = await loadLastOpportunisticAttemptTime();
      if (lastAttempt && Date.now() - lastAttempt < OPPORTUNISTIC_COOLDOWN_MS) {
        return;
      }

      const settings = await loadSettings();
      if (!settings.enabled) return;
      const meta = await loadSyncMeta();
      const staleThresholdMs = parseInt(settings.syncInterval, 10) * 60_000;
      const lastSuccessfulSyncTime = Math.max(
        meta.lastQuickSyncTime ?? 0,
        meta.lastFullSyncTime ?? 0,
      );
      const staleFor = Date.now() - lastSuccessfulSyncTime;

      if (staleFor >= staleThresholdMs) {
        await saveLastOpportunisticAttemptTime(Date.now());
        bgLogger.info('Sync', `Opportunistic sync triggered (stale for ${Math.round(staleFor / 1000)}s >= ${staleThresholdMs / 1000}s)`);
        runSingleSync('quick', 'tab-activation', validMessage.dataSyncId)
          .then((result) => {
            if (!result.ok) {
              bgLogger.info('Sync', `Opportunistic sync skipped: ${result.error}`);
            }
          })
          .catch((err) => {
            bgLogger.error('Sync', 'Opportunistic sync failed', err);
          });
      }
    })().catch((err) => {
      bgLogger.error('Sync', 'Opportunistic sync check failed', err);
    });
    sendResponse({ ok: true });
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
  if (changes.storageSchemaVersion || changes.storageMigration) return;
  // Account commits already schedule alarms under their serialized operation.
  if (!changes.settings || changes.sessionInfo || changes.accountSettings) {
    return;
  }

  const oldSettings = changes.settings.oldValue as AppSettings | undefined;
  const newSettings = changes.settings.newValue as AppSettings | undefined;

  runAccountOperation(async () => {
    const currentSettings = await loadSettings();
    if (JSON.stringify(currentSettings) !== JSON.stringify(newSettings)) return;
    if (oldSettings?.playlistId !== newSettings?.playlistId) {
      await resetFullSyncFailureCount();
    }
    await syncAlarmsOnSettingsChange(oldSettings, newSettings);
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
    await resetFullSyncFailureCount();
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
