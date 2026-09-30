import { setContext, getContext } from 'svelte';
import * as v from 'valibot';

import { AppSettingsSchema, DEFAULT_SETTINGS } from '../../../shared/schemas';
import { isSessionAnonymous, isSessionUninitialized } from '../../../shared/session';
import type { AppSettings } from '../../../shared/schemas';
import type { SyncProgress, SyncMeta, SyncResult } from '../../../shared/types';
import { loadSettings, saveSettings, loadSyncMeta, loadSessionInfo, loadSyncProgress, DEFAULT_SYNC_META } from '../../../shared/storage';
import { logger } from '../../../shared/logger';

const SYNC_SUCCESS_RESET_DELAY_MS = 3500;
const SYNC_ERROR_RESET_DELAY_MS = 5000;
const TOAST_DISPLAY_DURATION_MS = 2200;

export class SettingsStore {
  settings = $state<AppSettings>({ ...DEFAULT_SETTINGS });
  syncMeta = $state<SyncMeta>({ ...DEFAULT_SYNC_META });
  syncProgress = $state<SyncProgress | null>(null);
  syncStatus = $state<'idle' | 'syncing' | 'success' | 'error'>('idle');
  syncStatusPrimary = $state('');
  syncStatusSecondary = $state('');
  isLoggedOut = $state(false);
  needsYouTubeVisit = $state(false);
  toastMessage = $state<string | null>(null);
  toastIsError = $state(false);
  isSyncing = $state(false);
  syncingType = $state<'quick' | 'full' | null>(null);

  private syncStatusResetTimeout: ReturnType<typeof setTimeout> | undefined;
  private toastTimeout: ReturnType<typeof setTimeout> | undefined;
  private storageCleanup: (() => void) | undefined;

  async loadAll(): Promise<void> {
    try {
      const [loadedSettings, loadedSyncMeta, sessionInfo, activeProgress] = await Promise.all([
        loadSettings(),
        loadSyncMeta(),
        loadSessionInfo(),
        loadSyncProgress(),
      ]);

      this.settings = loadedSettings;
      this.syncMeta = loadedSyncMeta;
      this.needsYouTubeVisit = isSessionUninitialized(sessionInfo);
      this.isLoggedOut = isSessionAnonymous(sessionInfo);
      this.syncProgress = activeProgress;
      if (activeProgress) {
        this.isSyncing = true;
        this.syncingType = activeProgress.type;
      } else {
        this.isSyncing = false;
        this.syncingType = null;
      }
    } catch (error) {
      logger.error('Failed to load settings:', error);
    }
  }

  async resetSyncStatus(): Promise<void> {
    this.syncStatus = 'idle';
    this.syncStatusPrimary = '';
    this.syncStatusSecondary = '';
    await this.loadAll();
  }

  showToast = (message: string, isError = false): void => {
    this.toastMessage = message;
    this.toastIsError = isError;
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = setTimeout(() => {
      this.toastMessage = null;
    }, TOAST_DISPLAY_DURATION_MS);
  };

  async save(): Promise<void> {
    try {
      const snap = $state.snapshot(this.settings);
      const validatedSettings = v.parse(AppSettingsSchema, snap);
      await saveSettings(validatedSettings);
      this.showToast('Settings saved');
    } catch (error) {
      logger.error('Failed to save settings:', error);
      this.showToast('Error saving settings', true);
    }
  }

  updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.settings[key] = value;
  }

  triggerSync(type: 'MANUAL_SYNC' | 'FULL_SYNC'): void {
    if (this.isSyncing) return;

    this.isSyncing = true;
    this.syncingType = type === 'FULL_SYNC' ? 'full' : 'quick';
    this.syncStatus = 'syncing';
    this.syncStatusPrimary = type === 'FULL_SYNC' ? 'Starting Full Sync…' : 'Syncing YouTube playlist…';
    this.syncStatusSecondary = type === 'FULL_SYNC' ? 'Full sync' : 'Quick sync';

    chrome.runtime?.sendMessage({ type }, (rawResult: unknown) => {
      const lastError = chrome.runtime?.lastError;
      const result = rawResult as SyncResult | undefined;
      const failed = lastError || !result || result.ok === false;

      if (failed) {
        this.syncStatus = 'error';
        this.syncStatusPrimary = 'Sync failed';
        this.syncStatusSecondary = (result && result.ok === false && result.error) || lastError?.message || 'Sync failed';
      } else if (result?.ok && result.syncType === 'quick') {
        this.syncStatus = 'success';
        this.syncStatusPrimary = 'Quick sync complete';
        this.syncStatusSecondary = `Refreshed first ${result.freshCount} videos (${result.totalCached} total in cache)`;
      } else if (result?.ok && result.syncType === 'full') {
        this.syncStatus = 'success';
        this.syncStatusPrimary = result.isTruncated ? 'Partial sync complete' : 'Full sync complete';
        this.syncStatusSecondary = result.isTruncated
          ? `${result.videoCount} videos preserved (YouTube limited output)`
          : `${result.videoCount} videos cached`;
      }

      this.isSyncing = false;
      this.syncingType = null;

      if (this.syncStatusResetTimeout) {
        clearTimeout(this.syncStatusResetTimeout);
      }
      const resetDelay = failed ? SYNC_ERROR_RESET_DELAY_MS : SYNC_SUCCESS_RESET_DELAY_MS;
      this.syncStatusResetTimeout = setTimeout(() => {
        void this.resetSyncStatus();
      }, resetDelay);
    });
  }

  setupStorageListeners(): () => void {
    const onSessionChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if ('syncProgress' in changes) {
        const progress = (changes.syncProgress.newValue as SyncProgress) ?? null;
        this.syncProgress = progress;
        if (progress) {
          this.isSyncing = true;
          this.syncingType = progress.type;
        } else {
          this.isSyncing = false;
          this.syncingType = null;
        }
      }
    };

    const onLocalChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.syncMeta?.newValue) {
        this.syncMeta = changes.syncMeta.newValue as SyncMeta;
      }
      if (changes.sessionIndex) {
        const val = changes.sessionIndex.newValue as number | null | undefined;
        this.needsYouTubeVisit = isSessionUninitialized(val);
        this.isLoggedOut = isSessionAnonymous(val);
      }
    };

    chrome.storage?.session?.onChanged?.addListener(onSessionChange);
    chrome.storage?.local?.onChanged?.addListener(onLocalChange);

    this.storageCleanup = () => {
      chrome.storage?.session?.onChanged?.removeListener(onSessionChange);
      chrome.storage?.local?.onChanged?.removeListener(onLocalChange);
    };

    return this.storageCleanup;
  }

  destroy(): void {
    if (this.syncStatusResetTimeout) {
      clearTimeout(this.syncStatusResetTimeout);
      this.syncStatusResetTimeout = undefined;
    }
    if (this.toastTimeout) {
      clearTimeout(this.toastTimeout);
      this.toastTimeout = undefined;
    }
    if (this.storageCleanup) {
      this.storageCleanup();
      this.storageCleanup = undefined;
    }
  }
}

export function createSettingsStore(): SettingsStore {
  return new SettingsStore();
}

const SETTINGS_KEY = Symbol('settings');

export function setSettingsContext(store: SettingsStore): void {
  setContext(SETTINGS_KEY, store);
}

export function getSettingsContext(): SettingsStore {
  return getContext<SettingsStore>(SETTINGS_KEY);
}
