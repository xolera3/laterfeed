/** Background service worker: quick/full sync scheduling and manual triggers. */

import {
  FULL_ALARM_NAME,
  FULL_SYNC_RETRY_ALARM_NAME,
  QUICK_ALARM_NAME,
  setupAlarms,
  syncAlarmsOnSettingsChange,
} from './alarms';
import { runSingleSync } from './syncRunner';
import { fetchRemoteConfig } from './remoteConfig';
import {
  appendSyncLog,
  loadLastOpportunisticAttemptTime,
  loadSettings,
  loadSyncMeta,
  resetFullSyncFailureCount,
  saveLastOpportunisticAttemptTime,
} from '../../shared/storage';
import type { AppSettings, LogEntry, SyncResult, SyncType } from '../../shared/types';
import { ExtensionMessageSchema, isSchemaValid } from '../../shared/schemas';
import { bgLogger } from './backgroundLogger';
import { handleSessionReport, SESSION_CHANGE_FULL_SYNC_ALARM_NAME } from './sessionCoordinator';
import { clearInnertubeContextCache } from './innertubeCache';
import { initCommands } from './commands';

/**
 * Cooldown period between opportunistic sync attempts triggered by tab visibility changes.
 * Prevents spamming InnerTube when users rapidly switch tabs or during consecutive failures.
 */
const OPPORTUNISTIC_COOLDOWN_MS = 5 * 60_000;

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

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isSchemaValid(ExtensionMessageSchema, message, (errors) => bgLogger.error('Alarms', 'Invalid extension message', errors))) {
    return false;
  }

  if (message.type === 'REPORT_SESSION') {
    handleSessionReport(message.payload)
      .then((result) => sendResponse(result))
      .catch((error) => {
        bgLogger.error('Session', 'Failed to handle session report', error);
        sendResponse({ status: 'unchanged' });
      });
    return true;
  }

  if (message.type === 'MANUAL_SYNC' || message.type === 'FULL_SYNC') {
    const syncType: SyncType = message.type === 'FULL_SYNC' ? 'full' : 'quick';
    runSingleSync(syncType, 'manual')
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
  if (message.type === 'OPPORTUNISTIC_SYNC') {
    (async () => {
      const lastAttempt = await loadLastOpportunisticAttemptTime();
      if (lastAttempt && Date.now() - lastAttempt < OPPORTUNISTIC_COOLDOWN_MS) {
        return;
      }

      const settings = await loadSettings();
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
        runSingleSync('quick', 'tab-activation')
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

  if (message.type === 'APPEND_LOG') {
    // Passthrough for remote logs from mainWorld — internal contract, no external validation needed.
    const entry = message.payload as LogEntry;
    if (entry.level === 'warn' || entry.level === 'error') {
      void appendSyncLog(entry);
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes.settings) {
    return;
  }

  const oldSettings = changes.settings.oldValue as AppSettings | undefined;
  const newSettings = changes.settings.newValue as AppSettings | undefined;

  (async () => {
    if (oldSettings?.playlistId !== newSettings?.playlistId) {
      await resetFullSyncFailureCount();
    }
    await syncAlarmsOnSettingsChange(oldSettings, newSettings);
  })().catch((error) => {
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
