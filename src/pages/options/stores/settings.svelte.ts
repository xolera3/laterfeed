import { setContext, getContext } from 'svelte';
import * as v from 'valibot';

import { AppSettingsSchema, DEFAULT_SETTINGS, SessionInfoSchema } from '../../../shared/schemas';
import { isSessionAnonymous } from '../../../shared/session';
import type { AppSettings, SessionInfo } from '../../../shared/schemas';
import type {
  SyncProgress, SyncMeta, SyncResult, SyncType, UserPlaylist,
} from '../../../shared/types';
import {
  accountSettingsKey, loadAccountSettings, loadSessionInfo,
  loadSyncMeta, loadSyncProgress, DEFAULT_SYNC_META,
} from '../../../shared/storage';
import { profileSyncMetaKey } from '../../../shared/storageSchemas/current';
import { logger } from '../../../shared/logger';
import { StorageAccessError, requestStorageReady, requestStorageReset, withStorageVersion } from '../../../shared/storageAccess';
import type { StorageErrorCode } from '../../../shared/storageAccess';

const SYNC_SUCCESS_RESET_DELAY_MS = 3500;
const SYNC_ERROR_RESET_DELAY_MS = 5000;
const TOAST_DISPLAY_DURATION_MS = 2200;
const ACCOUNT_TAB_TIMEOUT_MS = 500;

type AccountSessionResolution =
  | { state: 'resolved'; session: SessionInfo }
  | { state: 'loading' | 'unavailable' };

function isUserPlaylist(value: unknown): value is UserPlaylist {
  if (typeof value !== 'object' || value === null) return false;
  return 'id' in value && typeof value.id === 'string'
    && 'title' in value && typeof value.title === 'string'
    && 'kind' in value && typeof value.kind === 'string';
}

function parseFetchPlaylistsResponse(raw: unknown): { ok: true; playlists: UserPlaylist[] } | { ok: false; error?: string } | null {
  if (typeof raw !== 'object' || raw === null || !('ok' in raw)) return null;
  if (raw.ok === true && 'playlists' in raw && Array.isArray(raw.playlists)) {
    return { ok: true, playlists: raw.playlists.filter(isUserPlaylist) };
  }
  if (raw.ok === false) {
    const error = 'error' in raw && typeof raw.error === 'string' && raw.error ? raw.error : undefined;
    return { ok: false, error };
  }
  return null;
}

function storageFailureCode(error: unknown): StorageErrorCode {
  if (error instanceof StorageAccessError) return error.code;
  return v.isValiError(error) ? 'invalid-storage' : 'migration-failed';
}

/** A YouTube tab with no readable identity must never fall back to another tab's account. */
async function resolveInitialSession(storedSession: SessionInfo): Promise<AccountSessionResolution> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return { state: 'resolved', session: storedSession };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unresolvedState: 'loading' | 'unavailable' = 'unavailable';
  try {
    const readTab = async (): Promise<AccountSessionResolution> => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabUrl = tab?.pendingUrl ?? tab?.url;
      if (!tabUrl || new URL(tabUrl).hostname !== 'www.youtube.com') return { state: 'resolved', session: storedSession };
      // Before commit, a receiver still belongs to the outgoing document.
      if (tab.pendingUrl) return { state: 'loading' };
      unresolvedState = tab.status === 'loading' ? 'loading' : 'unavailable';
      if (tab.id === undefined || tab.id < 0 || tab.discarded || tab.frozen) return { state: 'unavailable' };
      const raw: unknown = await chrome.tabs.sendMessage(tab.id, { type: 'GET_ACCOUNT_SESSION' });
      const parsed = v.safeParse(SessionInfoSchema, raw);
      return parsed.success && (parsed.output.dataSyncId || isSessionAnonymous(parsed.output))
        ? { state: 'resolved', session: parsed.output } : { state: unresolvedState };
    };
    return await Promise.race([
      readTab(),
      new Promise<AccountSessionResolution>(resolve => {
        timer = setTimeout(() => resolve({ state: unresolvedState }), ACCOUNT_TAB_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    logger.debug('Could not read the active YouTube account', error);
    return { state: unresolvedState };
  } finally {
    clearTimeout(timer);
  }
}

export class SettingsStore {
  settings = $state<AppSettings>({ ...DEFAULT_SETTINGS });
  displayedAccountId = $state<string | null>(null);
  selectedAccountId = $state<string | null>(null);
  activeAccountId = $state<string | null>(null);
  loaded = $state(false);
  storageError = $state<StorageErrorCode | null>(null);
  isRetryingStorage = $state(false);
  isResettingStorage = $state(false);
  hasSettings = $derived(this.displayedAccountId !== null);
  canEdit = $derived(this.loaded && this.selectedAccountId !== null);
  selectedAccountIsActive = $derived(this.selectedAccountId !== null && this.selectedAccountId === this.activeAccountId);
  canSync = $derived(this.canEdit && this.selectedAccountIsActive && this.settings.enabled);
  syncMeta = $state<SyncMeta>({ ...DEFAULT_SYNC_META });
  syncProgress = $state<SyncProgress | null>(null);
  syncStatus = $state<'idle' | 'syncing' | 'success' | 'error' | 'cancelled'>('idle');
  syncStatusPrimary = $state('');
  syncStatusSecondary = $state('');
  accountNotice = $state<'visit-needed' | 'unavailable' | 'signed-out' | null>(null);
  toastMessage = $state<string | null>(null);
  toastIsError = $state(false);
  userPlaylists = $state<UserPlaylist[]>([]);
  userPlaylistsStatus = $state<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  userPlaylistsError = $state<string | null>(null);
  private requestedSync = $state<{ id: string; type: SyncType } | null>(null);
  private displayedSync = $derived(this.syncProgress
    ? { id: this.syncProgress.runId, type: this.syncProgress.type, phase: this.syncProgress.phase }
    : this.requestedSync ? { ...this.requestedSync, phase: 'fetching' } : null);
  private cancellingRunId = $state<string | null>(null);
  syncingType = $derived(this.displayedSync?.type ?? null);
  isSyncing = $derived(this.displayedSync !== null);
  isCancellingSync = $derived(this.cancellingRunId !== null);
  canCancelSync = $derived(!!this.displayedSync?.id && this.displayedSync.phase === 'fetching'
    && this.selectedAccountIsActive && !this.isCancellingSync);

  private boundAccount = false;
  private loadRevision = 0;
  private editRevision = 0;
  private pendingSaves: Record<string, number> = {};
  private destroyed = false;
  private syncStatusResetTimeout: ReturnType<typeof setTimeout> | undefined;
  private toastTimeout: ReturnType<typeof setTimeout> | undefined;
  private listenersCleanup: (() => void) | undefined;
  private userPlaylistsAccountId: string | null = null;
  private userPlaylistsRequestId = 0;
  private userPlaylistsPromise: Promise<void> | null = null;

  async loadAll(): Promise<void> {
    const revision = ++this.loadRevision;
    const editRevision = this.editRevision;
    try {
      const [accountSettings, session, progress] = await Promise.all([
        loadAccountSettings(), loadSessionInfo(), loadSyncProgress(),
      ]);
      if (revision !== this.loadRevision || this.destroyed) return;

      // Preview the last saved profile before waiting for this document's identity.
      // Keep its display owner stable across retries; it never becomes a save target.
      if (!this.boundAccount && this.displayedAccountId === null && session.dataSyncId) {
        const savedProfile = accountSettings.profiles[accountSettingsKey(session.dataSyncId)];
        if (savedProfile) {
          this.displayedAccountId = session.dataSyncId;
          this.settings = { ...savedProfile.settings };
        }
      }
      const initialSession = this.boundAccount ? null : await resolveInitialSession(session);
      const selectedId = initialSession?.state === 'resolved' ? initialSession.session.dataSyncId : this.selectedAccountId ?? undefined;
      const selectedSettings = selectedId ? accountSettings.profiles[accountSettingsKey(selectedId)]?.settings : undefined;
      const syncMeta = selectedId ? await loadSyncMeta(selectedId, selectedSettings?.playlistId) : { ...DEFAULT_SYNC_META };
      if (revision !== this.loadRevision || this.destroyed) return;

      this.activeAccountId = session.dataSyncId ?? null;
      if (initialSession) {
        if (initialSession.state === 'resolved') {
          this.selectedAccountId = initialSession.session.dataSyncId ?? null;
          this.boundAccount = this.selectedAccountId !== null;
          this.displayedAccountId = this.selectedAccountId;
          this.accountNotice = isSessionAnonymous(initialSession.session)
            ? 'signed-out'
            : this.boundAccount ? null : 'visit-needed';
        } else {
          this.accountNotice = initialSession.state === 'unavailable' ? 'unavailable' : null;
        }
      }

      const profile = this.displayedAccountId
        ? accountSettings.profiles[accountSettingsKey(this.displayedAccountId)] : undefined;

      // A storage event can arrive while the user is editing. Never replace a newer draft.
      if (editRevision === this.editRevision && (!this.selectedAccountId || !this.pendingSaves[accountSettingsKey(this.selectedAccountId)])) {
        this.settings = { ...(profile?.settings ?? DEFAULT_SETTINGS) };
      }
      this.syncMeta = syncMeta;
      this.syncProgress = this.selectedAccountIsActive && progress?.dataSyncId === this.selectedAccountId ? progress : null;
      if (this.userPlaylistsAccountId !== null && this.userPlaylistsAccountId !== this.selectedAccountId) {
        this.resetUserPlaylistsCache();
      }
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
    if (this.isRetryingStorage || this.isResettingStorage || this.destroyed) return;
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

  async resetStorage(): Promise<boolean> {
    if (this.isResettingStorage || this.isRetryingStorage || this.destroyed) return false;
    this.isResettingStorage = true;
    try {
      await requestStorageReset();
      this.boundAccount = false;
      this.displayedAccountId = null;
      this.selectedAccountId = null;
      this.activeAccountId = null;
      this.resetUserPlaylistsCache();
      await this.loadAll();
      if (!this.destroyed && this.storageError === null) {
        this.showToast('Extension data reset');
        return true;
      }
      return false;
    } catch (error) {
      if (this.destroyed) return false;
      logger.error('Could not reset extension storage:', error);
      this.loaded = false;
      this.storageError = storageFailureCode(error);
      return false;
    } finally {
      if (!this.destroyed) this.isResettingStorage = false;
    }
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

  async save(syncChangedPlaylist?: true): Promise<void> {
    const dataSyncId = this.selectedAccountId;
    if (!this.canEdit || !dataSyncId) return;
    const key = accountSettingsKey(dataSyncId);
    this.pendingSaves[key] = (this.pendingSaves[key] ?? 0) + 1;
    try {
      const settings = v.parse(AppSettingsSchema, $state.snapshot(this.settings));
      const result: unknown = await chrome.runtime.sendMessage(withStorageVersion({
        type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId, settings, ...(syncChangedPlaylist ? { syncChangedPlaylist } : {}),
      }));
      if (typeof result !== 'object' || result === null || !('ok' in result) || result.ok !== true) {
        if (typeof result === 'object' && result !== null && 'code' in result && result.code === 'client-version-mismatch') {
          if (!this.destroyed) {
            this.loaded = false;
            this.storageError = 'client-version-mismatch';
          }
          return;
        }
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

  async savePlaylistId(playlistId: string): Promise<void> {
    this.updateSetting('playlistId', playlistId);
    await this.save(true);
    await this.loadAll();
  }

  async saveArchivePlaylistId(archivePlaylistId: string): Promise<void> {
    if (!archivePlaylistId) {
      this.updateSetting('archivePlaylistId', '');
      this.updateSetting('archivePlaylistTitle', '');
      await this.save();
      return;
    }

    const knownTitle = this.getKnownPlaylistTitle(archivePlaylistId);
    let archivePlaylistTitle = knownTitle
      ?? (archivePlaylistId === this.settings.archivePlaylistId ? this.settings.archivePlaylistTitle : '');
    const dataSyncId = this.selectedAccountId;
    if (
      this.selectedAccountIsActive
      && dataSyncId
      && typeof chrome !== 'undefined'
      && chrome.runtime?.sendMessage
    ) {
      try {
        const result: unknown = await chrome.runtime.sendMessage(withStorageVersion({
          type: 'VERIFY_ARCHIVE_PLAYLIST',
          dataSyncId,
          playlistId: archivePlaylistId,
        }));
        if (typeof result === 'object' && result !== null && 'status' in result) {
          if (result.status === 'invalid') {
            const error = 'error' in result && typeof result.error === 'string' && result.error
              ? result.error
              : 'Playlist cannot be used as a destination';
            if (this.selectedAccountId === dataSyncId && !this.destroyed) this.showToast(error, true);
            return;
          }
          if (result.status === 'verified' && 'title' in result && typeof result.title === 'string') {
            const verifiedTitle = result.title.trim();
            if (verifiedTitle) {
              archivePlaylistTitle = verifiedTitle;
            }
          }
        }
      } catch (error) {
        logger.debug('Could not verify archive playlist:', error);
      }
    }

    if (this.selectedAccountId !== dataSyncId || this.destroyed) return;
    this.updateSetting('archivePlaylistId', archivePlaylistId);
    this.updateSetting('archivePlaylistTitle', archivePlaylistTitle);
    await this.save();
  }

  protected resetUserPlaylistsCache(): void {
    this.userPlaylistsRequestId += 1;
    this.userPlaylistsPromise = null;
    this.userPlaylistsAccountId = null;
    this.userPlaylists = [];
    this.userPlaylistsStatus = 'idle';
    this.userPlaylistsError = null;
  }

  getKnownPlaylistTitle(playlistId: string): string | undefined {
    if (!playlistId) return undefined;
    return this.userPlaylists.find(playlist => playlist.id === playlistId)?.title;
  }

  async loadUserPlaylists(options?: { force?: boolean }): Promise<void> {
    const accountId = this.selectedAccountId;
    if (!accountId || !this.selectedAccountIsActive) {
      this.resetUserPlaylistsCache();
      this.userPlaylistsStatus = 'error';
      this.userPlaylistsError = 'Open this account on YouTube to load playlists.';
      return;
    }

    if (!options?.force) {
      if (this.userPlaylistsStatus === 'loaded' && this.userPlaylistsAccountId === accountId) return;
      if (this.userPlaylistsPromise && this.userPlaylistsAccountId === accountId) {
        return this.userPlaylistsPromise;
      }
    }

    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      this.userPlaylistsStatus = 'error';
      this.userPlaylistsError = 'Could not load playlists from YouTube.';
      return;
    }

    const requestId = ++this.userPlaylistsRequestId;
    this.userPlaylistsAccountId = accountId;
    this.userPlaylistsStatus = 'loading';
    this.userPlaylistsError = null;

    const request = (async () => {
      try {
        const raw: unknown = await chrome.runtime.sendMessage(withStorageVersion({
          type: 'FETCH_USER_PLAYLISTS',
          dataSyncId: accountId,
        }));
        if (requestId !== this.userPlaylistsRequestId || this.destroyed || this.selectedAccountId !== accountId) return;

        const parsed = parseFetchPlaylistsResponse(raw);
        if (parsed?.ok) {
          this.userPlaylists = parsed.playlists;
          this.userPlaylistsStatus = 'loaded';
          this.userPlaylistsError = null;
          return;
        }

        const errorMessage = parsed && !parsed.ok && parsed.error
          ? parsed.error
          : 'Could not load playlists from YouTube.';
        this.userPlaylistsStatus = 'error';
        this.userPlaylistsError = errorMessage;
      } catch (error) {
        if (requestId !== this.userPlaylistsRequestId || this.destroyed || this.selectedAccountId !== accountId) return;
        logger.debug('Could not load user playlists:', error);
        this.userPlaylistsStatus = 'error';
        this.userPlaylistsError = 'Could not load playlists from YouTube.';
      }
    })().finally(() => {
      if (this.userPlaylistsPromise === request) {
        this.userPlaylistsPromise = null;
      }
    });

    this.userPlaylistsPromise = request;
    return request;
  }

  updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    if (!this.canEdit) return;
    this.editRevision += 1;
    this.settings[key] = value;
  }

  triggerSync(type: 'MANUAL_SYNC' | 'FULL_SYNC'): void {
    const dataSyncId = this.selectedAccountId;
    if (this.isSyncing || !this.canSync || !dataSyncId) return;

    const runId = crypto.randomUUID();
    this.requestedSync = { id: runId, type: type === 'FULL_SYNC' ? 'full' : 'quick' };
    this.clearSyncStatus();
    this.syncStatus = 'syncing';
    this.syncStatusPrimary = type === 'FULL_SYNC' ? 'Starting Full Sync…' : 'Syncing YouTube playlist…';
    this.syncStatusSecondary = type === 'FULL_SYNC' ? 'Full sync' : 'Quick sync';

    const finishSync = (result: SyncResult | undefined, transportError?: chrome.runtime.LastError | null): void => {
      if (this.selectedAccountId !== dataSyncId || this.destroyed || this.requestedSync?.id !== runId) return;
      this.requestedSync = null;
      if (this.syncProgress?.runId === runId) this.syncProgress = null;
      const failed = Boolean(transportError) || result?.ok !== true;

      if (!transportError && result?.ok === false && result.cancelled) {
        this.showSyncCancelled();
        return;
      } else if (failed) {
        const errorMessage = (result?.ok === false && result.error) || transportError?.message;
        if (errorMessage) logger.error(errorMessage);
        this.syncStatus = 'error';
        this.syncStatusPrimary = 'Sync failed';
        this.syncStatusSecondary = errorMessage ?? '';
      } else if (result?.ok && result.syncType === 'quick') {
        this.syncStatus = 'success';
        this.syncStatusPrimary = 'Quick sync complete';
        this.syncStatusSecondary = `Refreshed first ${result.freshCount} videos (${result.totalCached} total in cache)`;
      } else if (result?.ok && result.syncType === 'full') {
        this.syncStatus = 'success';
        this.syncStatusPrimary = 'Full sync complete';
        this.syncStatusSecondary = `${result.videoCount} videos cached`;
      }

      this.scheduleSyncStatusReset(failed ? SYNC_ERROR_RESET_DELAY_MS : SYNC_SUCCESS_RESET_DELAY_MS);
    };

    const message = withStorageVersion({ type, dataSyncId, runId });
    try {
      chrome.runtime.sendMessage(message, (result: SyncResult | undefined) => {
        finishSync(result, chrome.runtime.lastError);
      });
    } catch (error) {
      finishSync(undefined, { message: error instanceof Error ? error.message : String(error) });
    }
  }

  async cancelSync(): Promise<void> {
    const dataSyncId = this.selectedAccountId;
    const runId = this.displayedSync?.id;
    if (!this.canCancelSync || !dataSyncId || !runId) return;
    this.cancellingRunId = runId;
    try {
      const response: unknown = await chrome.runtime.sendMessage(withStorageVersion({ type: 'CANCEL_SYNC', dataSyncId, runId }));
      if (this.destroyed) return;
      if (typeof response !== 'object' || response === null || !('ok' in response) || response.ok !== true) {
        throw new Error('Worker could not cancel sync');
      }
      await this.loadAll();
      if ('cancelled' in response && response.cancelled === true && !this.isSyncing && !this.destroyed) {
        this.showSyncCancelled();
      }
    } catch (error) {
      logger.error('Could not cancel sync:', error);
      if (!this.destroyed) this.showToast('Could not cancel sync', true);
    } finally {
      this.cancellingRunId = null;
    }
  }

  protected showSyncCancelled(): void {
    this.syncStatus = 'cancelled';
    this.syncStatusPrimary = 'Sync cancelled';
    this.syncStatusSecondary = '';
    this.scheduleSyncStatusReset(SYNC_SUCCESS_RESET_DELAY_MS);
  }

  private scheduleSyncStatusReset(delay: number): void {
    clearTimeout(this.syncStatusResetTimeout);
    this.syncStatusResetTimeout = setTimeout(() => { void this.resetSyncStatus(); }, delay);
  }

  setupListeners(): () => void {
    const refreshUnboundAccount = () => {
      if (!this.boundAccount && !this.destroyed) void this.loadAll();
    };
    const onTabUpdated = (_tabId: number, changes: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (tab.active && (changes.status || changes.url)) refreshUnboundAccount();
    };
    const onMessage = (message: unknown, sender: chrome.runtime.MessageSender) => {
      if (typeof message === 'object' && message !== null && 'type' in message
        && message.type === 'REPORT_SESSION' && sender.tab?.id !== undefined) {
        // A document can become ready without changing the persisted account. Use the
        // report only as a wake-up signal; resolve and validate the active tab again.
        refreshUnboundAccount();
      }
      // The background coordinator owns the report response and privileged transition.
      return false;
    };
    const onSessionChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if ('syncProgress' in changes) {
        // Read the owner and progress together instead of trusting a late progress event after a switch.
        void this.loadAll();
      }
    };
    const onLocalChange = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.storageSchemaVersion) {
        this.loaded = false;
        void this.loadAll();
      } else if (changes.accountSettings || changes.sessionInfo
        || (this.selectedAccountId && changes[profileSyncMetaKey(this.selectedAccountId)])) void this.loadAll();
    };

    chrome.storage?.session?.onChanged?.addListener(onSessionChange);
    chrome.storage?.local?.onChanged?.addListener(onLocalChange);
    chrome.tabs?.onActivated?.addListener(refreshUnboundAccount);
    chrome.tabs?.onUpdated?.addListener(onTabUpdated);
    chrome.runtime.onMessage?.addListener(onMessage);
    this.listenersCleanup = () => {
      chrome.storage?.session?.onChanged?.removeListener(onSessionChange);
      chrome.storage?.local?.onChanged?.removeListener(onLocalChange);
      chrome.tabs?.onActivated?.removeListener(refreshUnboundAccount);
      chrome.tabs?.onUpdated?.removeListener(onTabUpdated);
      chrome.runtime.onMessage?.removeListener(onMessage);
    };
    return this.listenersCleanup;
  }

  destroy(): void {
    this.destroyed = true;
    this.loadRevision += 1;
    this.userPlaylistsRequestId += 1;
    this.userPlaylistsPromise = null;
    clearTimeout(this.syncStatusResetTimeout);
    clearTimeout(this.toastTimeout);
    this.listenersCleanup?.();
    this.listenersCleanup = undefined;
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
