import * as v from 'valibot';
import { AppSettingsSchema, DEFAULT_SETTINGS } from '../../../shared/schemas';
import type { AppSettings } from '../../../shared/schemas';
import type { SyncProgress, SyncMeta, SyncResult } from '../../../shared/types';
import { loadSettings, saveSettings, loadSyncMeta, loadSessionInfo, loadSyncProgress } from '../../../shared/storage';
import { logger } from '../../../shared/logger';

const SYNC_SUCCESS_RESET_DELAY_MS = 3500;
const TOAST_DISPLAY_DURATION_MS = 2200;

export function createSettingsStore() {
  // --- reactive state ---
  let settings = $state<AppSettings>({ ...DEFAULT_SETTINGS });
  let syncMeta = $state<SyncMeta>({ cachedVideoCount: 0 });
  let syncProgress = $state<SyncProgress | null>(null);
  let syncStatus = $state<'idle' | 'syncing' | 'success' | 'error'>('idle');
  let syncStatusPrimary = $state('');
  let syncStatusSecondary = $state('');
  let isLoggedOut = $state(false);
  let toastMessage = $state<string | null>(null);
  let toastIsError = $state(false);
  let isSyncing = $state(false);
  let syncingType = $state<'quick' | 'full' | null>(null);

  // --- internal timers (not reactive) ---
  let syncStatusResetTimeout: ReturnType<typeof setTimeout> | undefined;
  let toastTimeout: ReturnType<typeof setTimeout> | undefined;

  async function loadAll(): Promise<void> {
    const [loadedSettings, loadedSyncMeta, sessionInfo, activeProgress] = await Promise.all([
      loadSettings(),
      loadSyncMeta(),
      loadSessionInfo(),
      loadSyncProgress(),
    ]);

    settings = loadedSettings;
    syncMeta = loadedSyncMeta;
    isLoggedOut = sessionInfo.sessionIndex === undefined;
    syncProgress = activeProgress;
    if (activeProgress) {
      isSyncing = true;
      syncingType = activeProgress.type;
    } else {
      isSyncing = false;
      syncingType = null;
    }
  }

  async function resetSyncStatus(): Promise<void> {
    syncStatus = 'idle';
    syncStatusPrimary = '';
    syncStatusSecondary = '';
    await loadAll();
  }

  function showToast(message: string, isError = false): void {
    toastMessage = message;
    toastIsError = isError;
    if (toastTimeout) {
      clearTimeout(toastTimeout);
    }
    toastTimeout = setTimeout(() => {
      toastMessage = null;
    }, TOAST_DISPLAY_DURATION_MS);
  }

  async function save(): Promise<void> {
    try {
      const validatedSettings = v.parse(AppSettingsSchema, settings);
      await saveSettings(validatedSettings);
      showToast('Settings saved');
    } catch (error) {
      logger.error('Failed to save settings:', error);
      showToast('Error saving settings', true);
    }
  }

  function triggerSync(type: 'MANUAL_SYNC' | 'FULL_SYNC'): void {
    isSyncing = true;
    syncingType = type === 'FULL_SYNC' ? 'full' : 'quick';
    syncStatus = 'syncing';
    syncStatusPrimary = type === 'FULL_SYNC' ? 'Starting Full Sync…' : 'Syncing YouTube playlist…';
    syncStatusSecondary = type === 'FULL_SYNC' ? 'Full sync' : 'Quick sync';

    chrome.runtime.sendMessage({ type }, (result?: SyncResult) => {
      const failed = chrome.runtime.lastError || !result || result.ok === false;

      if (failed) {
        syncStatus = 'error';
        syncStatusPrimary = 'Sync failed';
        syncStatusSecondary = result && result.ok === false ? result.error : 'Sync failed';
      } else if (result.syncType === 'quick') {
        syncStatus = 'success';
        syncStatusPrimary = 'Quick sync complete';
        syncStatusSecondary = `Refreshed first ${result.freshCount} videos (${result.totalCached} total in cache)`;
      } else {
        syncStatus = 'success';
        syncStatusPrimary = 'Full sync complete';
        syncStatusSecondary = `${result.videoCount} videos cached`;
      }

      isSyncing = false;
      syncingType = null;

      if (syncStatusResetTimeout) {
        clearTimeout(syncStatusResetTimeout);
      }
      syncStatusResetTimeout = setTimeout(() => {
        resetSyncStatus();
      }, SYNC_SUCCESS_RESET_DELAY_MS);
    });
  }

  function setupStorageListeners(): () => void {
    const onSessionChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if ('syncProgress' in changes) {
        const progress = (changes.syncProgress.newValue as SyncProgress) ?? null;
        syncProgress = progress;
        if (progress) {
          isSyncing = true;
          syncingType = progress.type;
        } else {
          isSyncing = false;
          syncingType = null;
        }
      }
    };

    const onLocalChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.syncMeta?.newValue) {
        syncMeta = changes.syncMeta.newValue;
      }
      if (changes.sessionIndex || changes.delegatedSessionId) {
        isLoggedOut = changes.sessionIndex?.newValue === undefined;
      }
    };

    chrome.storage.session?.onChanged.addListener(onSessionChange);
    chrome.storage.local?.onChanged.addListener(onLocalChange);

    return () => {
      chrome.storage.session?.onChanged.removeListener(onSessionChange);
      chrome.storage.local?.onChanged.removeListener(onLocalChange);
    };
  }

  return {
    get settings() { return settings; },
    get syncMeta() { return syncMeta; },
    get syncProgress() { return syncProgress; },
    get syncStatus() { return syncStatus; },
    get syncStatusPrimary() { return syncStatusPrimary; },
    get syncStatusSecondary() { return syncStatusSecondary; },
    get isLoggedOut() { return isLoggedOut; },
    get toastMessage() { return toastMessage; },
    get toastIsError() { return toastIsError; },
    get isSyncing() { return isSyncing; },
    get syncingType() { return syncingType; },
    loadAll,
    save,
    triggerSync,
    showToast,
    setupStorageListeners,
    updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) { settings[key] = value; },
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;
