import { setContext, getContext } from 'svelte';
import * as v from 'valibot';

import { AppSettingsSchema, DEFAULT_SETTINGS, SessionInfoSchema } from '../../../shared/schemas';
import { isSessionAnonymous, isSessionUninitialized } from '../../../shared/session';
import type { AppSettings, SessionInfo } from '../../../shared/schemas';
import type { SyncProgress, SyncMeta, SyncResult } from '../../../shared/types';
import {
  accountSettingsKey, loadAccountSettings, loadAccountSnapshot,
  loadSyncProgress, DEFAULT_SYNC_META,
} from '../../../shared/storage';
import { logger } from '../../../shared/logger';
import { StorageAccessError, requestStorageReady, withStorageVersion } from '../../../shared/storageAccess';
import type { StorageErrorCode } from '../../../shared/storageAccess';

const SYNC_SUCCESS_RESET_DELAY_MS = 3500;
const SYNC_ERROR_RESET_DELAY_MS = 5000;
const TOAST_DISPLAY_DURATION_MS = 2200;
const ACCOUNT_TAB_TIMEOUT_MS = 500;

function storageFailureCode(error: unknown): StorageErrorCode {
  if (error instanceof StorageAccessError) return error.code;
  return v.isValiError(error) ? 'invalid-storage' : 'migration-failed';
}

/** A YouTube tab with no readable identity must never fall back to another tab's account. */
async function resolveInitialSession(storedSession: SessionInfo): Promise<SessionInfo> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return storedSession;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const readTab = async (): Promise<SessionInfo> => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url || new URL(tab.url).hostname !== 'www.youtube.com') return storedSession;
      if (tab.id === undefined || tab.discarded || tab.frozen) return {};
      const raw: unknown = await chrome.tabs.sendMessage(tab.id, { type: 'GET_ACCOUNT_SESSION' });
      const parsed = v.safeParse(SessionInfoSchema, raw);
      return parsed.success ? parsed.output : {};
    };
    return await Promise.race([
      readTab(),
      new Promise<SessionInfo>(resolve => {
        timer = setTimeout(() => resolve({}), ACCOUNT_TAB_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    logger.debug('Could not read the active YouTube account', error);
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export class SettingsStore {
  settings = $state<AppSettings>({ ...DEFAULT_SETTINGS });
  selectedAccountId = $state<string | null>(null);
  activeAccountId = $state<string | null>(null);
  loaded = $state(false);
  storageError = $state<StorageErrorCode | null>(null);
  isRetryingStorage = $state(false);
  canEdit = $derived(this.loaded && this.selectedAccountId !== null);
  selectedAccountIsActive = $derived(this.selectedAccountId !== null && this.selectedAccountId === this.activeAccountId);
  canSync = $derived(this.canEdit && this.selectedAccountIsActive && this.settings.enabled);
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

  private boundAccount = false;
  private loadRevision = 0;
  private editRevision = 0;
  private pendingSaves: Record<string, number> = {};
  private destroyed = false;
  private syncStatusResetTimeout: ReturnType<typeof setTimeout> | undefined;
  private toastTimeout: ReturnType<typeof setTimeout> | undefined;
  private storageCleanup: (() => void) | undefined;

  async loadAll(): Promise<void> {
    const revision = ++this.loadRevision;
    const editRevision = this.editRevision;
    try {
      const [accountSettings, snapshot, progress] = await Promise.all([
        loadAccountSettings(), loadAccountSnapshot(undefined, { includeVideos: false }), loadSyncProgress(),
      ]);
      const { sessionInfo: session, syncMeta } = snapshot;
      const initialSession = this.boundAccount ? null : await resolveInitialSession(session);
      if (revision !== this.loadRevision || this.destroyed) return;

      this.activeAccountId = session.dataSyncId ?? null;
      if (initialSession) {
        this.selectedAccountId = initialSession.dataSyncId ?? null;
        this.boundAccount = this.selectedAccountId !== null;
        this.needsYouTubeVisit = isSessionUninitialized(initialSession)
          || (!initialSession.dataSyncId && !isSessionAnonymous(initialSession));
        this.isLoggedOut = isSessionAnonymous(initialSession);
      }

      const profile = this.selectedAccountId
        ? accountSettings.profiles[accountSettingsKey(this.selectedAccountId)] : undefined;

      // A storage event can arrive while the user is editing. Never replace a newer draft.
      if (editRevision === this.editRevision && (!this.selectedAccountId || !this.pendingSaves[accountSettingsKey(this.selectedAccountId)])) {
        this.settings = { ...(profile?.settings ?? DEFAULT_SETTINGS) };
      }
      this.syncMeta = this.selectedAccountIsActive ? syncMeta : { ...DEFAULT_SYNC_META };
      this.applyProgress(this.selectedAccountIsActive && progress?.dataSyncId === this.selectedAccountId ? progress : null);
      this.loaded = true;
      this.storageError = null;
    } catch (error) {
      if (revision !== this.loadRevision || this.destroyed) return;
      logger.error('Failed to load account settings:', error);
      this.loaded = false;
      this.storageError = storageFailureCode(error);
    }
  }

  async recoverStorage(): Promise<void> {
    if (this.isRetryingStorage || this.destroyed) return;
    const code = this.storageError;
    if (code !== 'storage-io-failed' && code !== 'readiness-timeout') return;
    this.isRetryingStorage = true;
    try {
      await requestStorageReady(code === 'storage-io-failed');
      await this.loadAll();
    } catch (error) {
      if (this.destroyed) return;
      logger.error('Could not retry settings storage:', error);
      this.loaded = false;
      this.storageError = storageFailureCode(error);
    } finally {
      if (!this.destroyed) this.isRetryingStorage = false;
    }
  }

  private applyProgress(progress: SyncProgress | null): void {
    this.syncProgress = progress;
    this.isSyncing = progress !== null;
    this.syncingType = progress?.type ?? null;
  }

  private clearSyncStatus(): void {
    clearTimeout(this.syncStatusResetTimeout);
    this.syncStatus = 'idle';
    this.syncStatusPrimary = '';
    this.syncStatusSecondary = '';
  }

  async resetSyncStatus(): Promise<void> {
    this.clearSyncStatus();
    await this.loadAll();
  }

  showToast = (message: string, isError = false): void => {
    this.toastMessage = message;
    this.toastIsError = isError;
    clearTimeout(this.toastTimeout);
    this.toastTimeout = setTimeout(() => { this.toastMessage = null; }, TOAST_DISPLAY_DURATION_MS);
  };

  async save(): Promise<void> {
    const dataSyncId = this.selectedAccountId;
    if (!this.canEdit || !dataSyncId) return;
    const key = accountSettingsKey(dataSyncId);
    this.pendingSaves[key] = (this.pendingSaves[key] ?? 0) + 1;
    try {
      const settings = v.parse(AppSettingsSchema, $state.snapshot(this.settings));
      const result: unknown = await chrome.runtime.sendMessage(withStorageVersion({ type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId, settings }));
      if (typeof result !== 'object' || result === null || !('ok' in result) || result.ok !== true) {
        throw new Error('Account settings were not saved');
      }
      if (this.selectedAccountId === dataSyncId && !this.destroyed) this.showToast('Settings saved for this account');
    } catch (error) {
      logger.error('Failed to save account settings:', error);
      if (this.selectedAccountId === dataSyncId && !this.destroyed) this.showToast('Error saving settings', true);
    } finally {
      const remaining = (this.pendingSaves[key] ?? 1) - 1;
      if (remaining === 0) delete this.pendingSaves[key];
      else this.pendingSaves[key] = remaining;
    }
  }

  updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    if (!this.canEdit) return;
    this.editRevision += 1;
    this.settings[key] = value;
  }

  triggerSync(type: 'MANUAL_SYNC' | 'FULL_SYNC'): void {
    const dataSyncId = this.selectedAccountId;
    if (this.isSyncing || !this.canSync || !dataSyncId) return;

    this.isSyncing = true;
    this.syncingType = type === 'FULL_SYNC' ? 'full' : 'quick';
    this.syncStatus = 'syncing';
    this.syncStatusPrimary = type === 'FULL_SYNC' ? 'Starting Full Sync…' : 'Syncing YouTube playlist…';
    this.syncStatusSecondary = type === 'FULL_SYNC' ? 'Full sync' : 'Quick sync';

    chrome.runtime.sendMessage(withStorageVersion({ type, dataSyncId }), (rawResult: unknown) => {
      const lastError = chrome.runtime.lastError;
      if (this.selectedAccountId !== dataSyncId || this.destroyed) return;
      const result = rawResult as SyncResult | undefined;
      const failed = lastError || result?.ok !== true;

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
          ? `${result.videoCount} videos preserved (YouTube limited output)` : `${result.videoCount} videos cached`;
      }

      this.isSyncing = false;
      this.syncingType = null;
      clearTimeout(this.syncStatusResetTimeout);
      this.syncStatusResetTimeout = setTimeout(() => { void this.resetSyncStatus(); },
        failed ? SYNC_ERROR_RESET_DELAY_MS : SYNC_SUCCESS_RESET_DELAY_MS);
    });
  }

  setupStorageListeners(): () => void {
    const onSessionChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if ('syncProgress' in changes) {
        // Read the owner and progress together instead of trusting a late progress event after a switch.
        void this.loadAll();
      }
    };
    const onLocalChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.storageSchemaVersion || changes.storageMigration) {
        this.loaded = false;
        void this.loadAll();
      } else if (changes.accountSettings || changes.sessionInfo || changes.syncMeta) void this.loadAll();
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
    this.destroyed = true;
    this.loadRevision += 1;
    clearTimeout(this.syncStatusResetTimeout);
    clearTimeout(this.toastTimeout);
    this.storageCleanup?.();
    this.storageCleanup = undefined;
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
