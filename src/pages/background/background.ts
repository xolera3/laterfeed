/** Background service worker: quick/full sync scheduling and manual triggers. */

import {
  FULL_ALARM_NAME,
  FULL_SYNC_RETRY_ALARM_NAME,
  QUICK_ALARM_NAME,
  setupAlarms,
  syncAlarmsOnSettingsChange,
} from './alarms';
import { cancelActiveSync, runSingleSync } from './syncRunner';
import { fetchRemoteConfig } from './remoteConfig';
import {
  appendSyncLog,
  loadLastOpportunisticAttemptTime,
  loadSettings,
  loadSessionInfo,
  loadSyncMeta,
  removeCachedVideo,
  resetFullSyncFailureCount,
  saveLastOpportunisticAttemptTime,
} from '../../shared/storage';
import type { AppSettings, LogEntry, SyncResult, SyncType } from '../../shared/types';
import * as v from 'valibot';
import { ExtensionMessageSchema } from '../../shared/schemas';
import { bgLogger } from './backgroundLogger';
import { logger } from '../../shared/logger';
import { handleSessionReport, saveAccountSettings, SESSION_CHANGE_FULL_SYNC_ALARM_NAME } from './sessionCoordinator';
import { runAccountOperation } from './accountOperations';
import { clearInnertubeContextCache } from './innertubeCache';
import { initCommands } from './commands';

/**
 * Cooldown period between opportunistic sync attempts triggered by tab visibility changes.
 * Prevents spamming InnerTube when users rapidly switch tabs or during consecutive failures.
 */
const OPPORTUNISTIC_COOLDOWN_MS = 5 * 60_000;
const APPEND_LOG_WINDOW_MS = 10_000;
const APPEND_LOG_MAX_PER_TAB = 20;
const APPEND_LOG_MAX_TRACKED_TABS = 64;
const appendLogRateLimits = new Map<number, { windowStart: number; count: number }>();

function isAppendLogMessage(message: unknown): boolean {
  return typeof message === 'object' && message !== null && 'type' in message && message.type === 'APPEND_LOG';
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
  }
  await resetFullSyncFailureCount();
  await setupAlarms();
  fetchRemoteConfig().catch((err) => {
    bgLogger.error('Install', 'Remote config refresh on install failed', err);
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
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
});

chrome.runtime.onMessage.addListener((message: unknown, sender, rawSendResponse) => {
  const sendResponse = (value?: unknown): void => {
    try { rawSendResponse(value); }
    catch (error) { bgLogger.warn('Messages', 'Could not deliver extension message response', error); }
  };
  const parsedMessage = v.safeParse(ExtensionMessageSchema, message);
  if (!parsedMessage.success) {
    if (!isAppendLogMessage(message)) {
      bgLogger.error('Alarms', 'Invalid extension message', v.flatten(parsedMessage.issues));
    }
    return false;
  }
  const validMessage = parsedMessage.output;

  if (validMessage.type === 'SAVE_ACCOUNT_SETTINGS') {
    // Settings are extension-owned controls, not a page-origin privileged action.
    if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) {
      sendResponse({ ok: false, error: 'Settings can only be changed from extension controls' });
      return false;
    }
    saveAccountSettings(validMessage.dataSyncId, validMessage.settings)
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        bgLogger.error('Settings', 'Failed to save account settings', error);
        sendResponse({ ok: false, error: 'Could not save account settings' });
      });
    return true;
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
    return true;
  }

  if (validMessage.type === 'REPORT_SESSION') {
    handleSessionReport(validMessage.payload)
      .then((result) => sendResponse(result))
      .catch((error) => {
        bgLogger.error('Session', 'Failed to handle session report', error);
        sendResponse({ status: 'unchanged' });
      });
    return true;
  }

  if (validMessage.type === 'MANUAL_SYNC' || validMessage.type === 'FULL_SYNC') {
    const syncType: SyncType = validMessage.type === 'FULL_SYNC' ? 'full' : 'quick';
    runSingleSync(syncType, 'manual', validMessage.dataSyncId)
      .then((result) => sendResponse(result))
      .catch((error) => {
        bgLogger.error('Sync', 'Manual sync failed unexpectedly', error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        sendResponse({ ok: false, syncType, error: errorMessage } satisfies SyncResult);
      });
    return true;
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
    return false;
  }

  if (validMessage.type === 'APPEND_LOG') {
    const tabId = sender.tab?.id ?? -1;
    if (isAppendLogRateLimited(tabId)) {
      sendResponse({ ok: false, reason: 'rate_limited' });
      return false;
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
      return true;
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  // Account commits already schedule alarms under their serialized operation.
  if (areaName !== 'local' || !changes.settings || changes.sessionInfo || changes.accountSettings) {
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
  handleInstalled(details).catch((error) => {
    bgLogger.error('Install', 'Install handler failed', error);
  });
});

chrome.runtime.onStartup.addListener(() => {
  (async () => {
    await resetFullSyncFailureCount();
    await setupAlarms({ immediateQuick: true });
  })().catch((error) => {
    bgLogger.error('Alarms', 'Startup alarm setup failed', error);
  });
});

initCommands();
