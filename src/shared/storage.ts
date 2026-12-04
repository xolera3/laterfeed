/** Typed wrappers over chrome.storage.local for all storage operations. */

import type {
  AppSettings,
  AccountSettings,
  CachedVideo,
  SessionInfo,
  StorageSchema,
  SessionStorageSchema,
  LogEntry,
  SyncMeta,
  SyncProgress,
  RemoteConfigState,
} from './types';
import * as v from 'valibot';
import { AccountSettingsSchema, AppSettingsSchema, DataSyncIdSchema, LogEntrySchema, SessionInfoSchema, DEFAULT_PLAYLIST_ID, DEFAULT_SETTINGS } from './schemas';
import { logger } from './logger';
import { AnnouncementIdSchema } from './announcement';
import { StorageAccessError, ensureStorageAccess, readLocalStorage, writeLocalStorage, removeLocalStorage, requireBackgroundStorageAccess, runStorageIO } from './storageAccess';

type StorageResult = Partial<StorageSchema>;

async function get(keys: (keyof StorageSchema)[]): Promise<StorageResult> {
  return await readLocalStorage(keys) as StorageResult;
}

function set(data: Partial<StorageSchema>): Promise<void> {
  return writeLocalStorage(data);
}

type SessionStorageResult = Partial<SessionStorageSchema>;

async function getSession(keys: (keyof SessionStorageSchema)[]): Promise<SessionStorageResult> {
  await ensureStorageAccess();
  return runStorageIO(() => chrome.storage.session.get(keys)) as Promise<SessionStorageResult>;
}

async function setSession(data: Partial<SessionStorageSchema>): Promise<void> {
  await requireBackgroundStorageAccess();
  await runStorageIO(() => chrome.storage.session.set(data));
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function accountSettingsKey(dataSyncId: string): string {
  return `yt:${v.parse(DataSyncIdSchema, dataSyncId)}`;
}

/** Validate persisted profile settings at their loading/version boundary. */
export async function loadAccountSettings(): Promise<AccountSettings> {
  const result = await get(['accountSettings']);
  return readAccountSettings(result);
}

function readAccountSettings(result: StorageResult): AccountSettings {
  if (result.accountSettings !== undefined) return v.parse(AccountSettingsSchema, result.accountSettings);
  return { version: 1, profiles: {} };
}

/** No argument reads the active projection; null represents an unresolved profile. */
export async function loadSettings(dataSyncId?: string | null): Promise<AppSettings> {
  const result = dataSyncId === null ? {} : await get(dataSyncId === undefined ? ['settings'] : ['accountSettings', 'settings']);
  return readSettings(result, dataSyncId);
}

function readSettings(result: StorageResult, dataSyncId?: string | null): AppSettings {
  if (dataSyncId === null) return { ...DEFAULT_SETTINGS, enabled: false };
  if (dataSyncId !== undefined) {
    const state = readAccountSettings(result);
    return state.profiles[accountSettingsKey(dataSyncId)]?.settings ?? { ...DEFAULT_SETTINGS };
  }
  return v.parse(AppSettingsSchema, result.settings ?? {});
}

/** Caller serializes profile writes with session transitions in the background. */
export async function saveSettings(settings: AppSettings, dataSyncId?: string): Promise<void> {
  const parsed = v.parse(AppSettingsSchema, settings);
  const session = await loadSessionInfo();
  const targetId = dataSyncId ?? session.dataSyncId;
  if (targetId === undefined) {
    await set({ settings: parsed });
    return;
  }
  const state = await loadAccountSettings();
  const key = accountSettingsKey(targetId);
  const profile = state.profiles[key];
  await set({
    accountSettings: {
      version: 1,
      profiles: { ...state.profiles, [key]: { ...profile, settings: parsed } },
    },
    ...(session.dataSyncId === targetId ? { settings: parsed } : {}),
  });
}

// ---------------------------------------------------------------------------
// Cached Videos
// ---------------------------------------------------------------------------

export async function loadCachedVideos(): Promise<CachedVideo[]> {
  const result = await get(['cachedVideos']);
  return result.cachedVideos ?? [];
}

export async function saveCachedVideos(videos: CachedVideo[]): Promise<void> {
  try {
    await set({ cachedVideos: videos });
  } catch (err) {
    // unlimitedStorage removes the normal local quota, but disk/browser writes can still fail.
    const cause = err instanceof StorageAccessError && err.code === 'storage-io-failed' ? err.cause : err;
    const message = cause instanceof Error ? cause.message : String(cause);
    if (message.includes('QUOTA_BYTES') || message.includes('quota')) {
      logger.error(`Storage quota exceeded while saving ${videos.length} videos. Consider reducing "Videos to cache" in settings.`);
    }
    throw err;
  }
}

/**
 * Atomically commits video cache and sync metadata in a single chrome.storage.local.set() call.
 *
 * WHY: saving cachedVideos and syncMeta separately fires two chrome.storage.onChanged events,
 * which causes the content script to read a "torn" intermediate state between the two writes
 * (videos present but syncMeta still stale, or vice versa). A single set() guarantees that
 * observers always see a consistent snapshot of both fields simultaneously.
 */
export async function saveSyncResult(videos: CachedVideo[], meta: SyncMeta): Promise<void> {
  try {
    await set({ cachedVideos: videos, syncMeta: meta });
    logger.withContext('Cache').event('cache-committed', { count: videos.length });
  } catch (err) {
    const cause = err instanceof StorageAccessError && err.code === 'storage-io-failed' ? err.cause : err;
    const message = cause instanceof Error ? cause.message : String(cause);
    if (message.includes('QUOTA_BYTES') || message.includes('quota')) {
      logger.error(`Storage quota exceeded while saving ${videos.length} videos. Consider reducing "Videos to cache" in settings.`);
    }
    throw err;
  }
}

/**
 * Removes a video from the cache by its ID and updates sync metadata.
 */
export async function removeCachedVideo(videoId: string): Promise<boolean> {
  const [videos, meta] = await Promise.all([loadCachedVideos(), loadSyncMeta()]);
  const filtered = videos.filter((v) => v.id !== videoId);
  if (filtered.length === videos.length) {
    return false;
  }
  const updatedMeta: SyncMeta = {
    ...meta,
    cachedVideoCount: filtered.length,
  };
  await saveSyncResult(filtered, updatedMeta);
  logger.withContext('Cache').event('video-removal-committed', { count: filtered.length });
  return true;
}

/**
 * Atomically clears the video cache and resets sync metadata.
 *
 * WHY single set(): two separate set() calls could leave storage in an
 * inconsistent state if the service worker is killed between them
 * (e.g. syncMeta reset but cachedVideos still holding stale data).
 * Used on account switch to prevent cross-account cache contamination.
 */
export async function clearAccountData(): Promise<void> {
  await set({ cachedVideos: [], syncMeta: DEFAULT_SYNC_META });
  logger.withContext('Cache').event('cache-cleared');
}

/**
 * Atomically clears video cache, resets sync metadata, and updates session identifiers.
 * Guarantees a consistent atomic state transition on account switch or logout.
 */
export async function resetAccountSession(
  session: SessionInfo,
  options: { preserveCache?: boolean } = {},
): Promise<void> {
  const parsed = v.parse(SessionInfoSchema, session);
  let state = await loadAccountSettings();
  const current = options.preserveCache ? await loadSessionInfo() : undefined;
  const preserveCache = options.preserveCache
    && typeof parsed.sessionIndex === 'number'
    && typeof current?.sessionIndex === 'number'
    && parsed.dataSyncId !== undefined
    && parsed.dataSyncId === current.dataSyncId;
  let settings = { ...DEFAULT_SETTINGS, enabled: false };
  if (typeof parsed.sessionIndex === 'number' && parsed.dataSyncId !== undefined) {
    const key = accountSettingsKey(parsed.dataSyncId);
    const profile = state.profiles[key];
    settings = profile?.settings ?? { ...DEFAULT_SETTINGS };
    state = {
      version: 1,
      profiles: {
        ...state.profiles,
        [key]: {
          settings,
          ...(profile?.name !== undefined ? { name: profile.name } : {}),
          ...(parsed.accountName !== undefined ? { name: parsed.accountName } : {}),
        },
      },
    };
  }

  await set({
    sessionInfo: parsed,
    accountSettings: state,
    settings,
    ...(!preserveCache ? {
      cachedVideos: [],
      syncMeta: { ...DEFAULT_SYNC_META, syncedPlaylistId: settings.playlistId },
    } : {}),
  });
  logger.withContext('Session').event('session-committed', {
    cachePreserved: !!preserveCache, identified: parsed.dataSyncId !== undefined,
    state: parsed.sessionIndex === undefined ? 'uninitialized' : parsed.sessionIndex === null ? 'anonymous' : 'authenticated',
  });
}

// ---------------------------------------------------------------------------
// Sync Logs
// ---------------------------------------------------------------------------

export async function loadSyncLogs(): Promise<LogEntry[]> {
  const result = await get(['syncLogs']);
  const rawLogs: unknown = result.syncLogs;
  if (!Array.isArray(rawLogs)) return [];
  return rawLogs.slice(-MAX_SYNC_LOGS).flatMap((log) => {
    const parsed = v.safeParse(LogEntrySchema, log);
    return parsed.success ? [parsed.output] : [];
  }).slice(-MAX_SYNC_LOGS);
}

const MAX_SYNC_LOGS = 50;
const MAX_PENDING_SYNC_LOG_WRITES = 50;
let appendLogQueue: Promise<void> = Promise.resolve();
let pendingSyncLogWrites = 0;

export function appendSyncLog(entry: LogEntry): Promise<void> {
  if (pendingSyncLogWrites >= MAX_PENDING_SYNC_LOG_WRITES) {
    return Promise.reject(new Error('Sync log write queue is full'));
  }
  pendingSyncLogWrites += 1;

  const next = async (): Promise<void> => {
    try {
      const logs = await loadSyncLogs();
      const lastLog = logs.length > 0 ? logs[logs.length - 1] : null;
      const normalizedEntry = entry;

      if (lastLog && lastLog.message === normalizedEntry.message && lastLog.context === normalizedEntry.context && lastLog.level === normalizedEntry.level) {
        lastLog.count = Math.min((lastLog.count || 1) + 1, 1_000_000);
        lastLog.timestamp = normalizedEntry.timestamp;
      } else {
        logs.push(normalizedEntry);
        if (logs.length > MAX_SYNC_LOGS) {
          logs.splice(0, logs.length - MAX_SYNC_LOGS);
        }
      }

      await set({ syncLogs: logs });
    } finally {
      pendingSyncLogWrites -= 1;
    }
  };

  const queued = appendLogQueue.then(next);
  // Keep later appends usable after a failed storage write; the caller owns this rejection.
  appendLogQueue = queued.catch(() => {});
  return queued;
}


export async function clearSyncLogs(): Promise<void> {
  await set({ syncLogs: [] });
}

// ---------------------------------------------------------------------------
// Session Info
// ---------------------------------------------------------------------------

/**
 * Saves session identifiers to local storage.
 *
 * Storage lifecycle semantics:
 * Missing fields inside the canonical record represent uninitialized identifiers;
 * null represents anonymous and a number represents the current account selector.
 */
export async function saveSessionInfo(
  sessionIndex?: number | string | null,
  delegatedSessionId?: string,
  dataSyncId?: string,
  accountName?: string,
): Promise<void> {
  const parsed = v.parse(SessionInfoSchema, { sessionIndex, delegatedSessionId, dataSyncId, accountName });
  await set({ sessionInfo: parsed });
}

export async function loadSessionInfo(): Promise<SessionInfo> {
  const result = await get(['sessionInfo']);
  return readSessionInfo(result);
}

function readSessionInfo(result: StorageResult): SessionInfo {
  return v.parse(SessionInfoSchema, result.sessionInfo === undefined ? {} : result.sessionInfo);
}

// ---------------------------------------------------------------------------
// Sync Metadata (persistent — survives browser restart)
// ---------------------------------------------------------------------------

export const DEFAULT_SYNC_META: SyncMeta = { cachedVideoCount: 0, syncedPlaylistId: DEFAULT_PLAYLIST_ID };

/** Read cache, its owner and profile preferences without a torn account transition. */
export async function loadAccountSnapshot(
  dataSyncId?: string | null,
  options: { includeVideos?: boolean } = {},
): Promise<{
  settings: AppSettings;
  sessionInfo: SessionInfo;
  syncMeta: SyncMeta;
  videos: CachedVideo[];
}> {
  const keys: (keyof StorageSchema)[] = ['sessionInfo', 'syncMeta'];
  if (dataSyncId === undefined) keys.push('settings');
  else if (dataSyncId !== null) keys.push('accountSettings', 'settings');
  // The options UI refreshes progress frequently and only needs ownership/metadata.
  if (options.includeVideos !== false) keys.push('cachedVideos');
  const result = await get(keys);
  return {
    settings: readSettings(result, dataSyncId),
    sessionInfo: readSessionInfo(result),
    syncMeta: { ...DEFAULT_SYNC_META, ...(result.syncMeta ?? {}) },
    videos: result.cachedVideos ?? [],
  };
}

export async function loadSyncMeta(): Promise<SyncMeta> {
  const result = await get(['syncMeta']);
  return { ...DEFAULT_SYNC_META, ...(result.syncMeta || {}) };
}

export async function saveSyncMeta(meta: SyncMeta): Promise<void> {
  await set({ syncMeta: meta });
}

/** Resets fullSyncFailureCount to 0 if greater than 0, leaving other fields intact. */
export async function resetFullSyncFailureCount(): Promise<void> {
  const meta = await loadSyncMeta();
  if ((meta.fullSyncFailureCount ?? 0) > 0) {
    await saveSyncMeta({ ...meta, fullSyncFailureCount: 0 });
  }
}

// ---------------------------------------------------------------------------
// Sync Progress (volatile — chrome.storage.session, cleared on browser close)
// WHY session storage: progress is ephemeral UI state. Using session avoids
// polluting local storage and auto-clears when the browser closes.
// ---------------------------------------------------------------------------

export async function saveSyncProgress(progress: SyncProgress): Promise<void> {
  await setSession({ syncProgress: progress });
}

export async function clearSyncProgress(): Promise<void> {
  await requireBackgroundStorageAccess();
  await runStorageIO(() => chrome.storage.session.remove('syncProgress'));
}

export async function loadSyncProgress(): Promise<SyncProgress | null> {
  const result = await getSession(['syncProgress']);
  return result.syncProgress ?? null;
}

// ---------------------------------------------------------------------------
// Opportunistic Attempt Timestamp (volatile — chrome.storage.session, cooldown guard)
// ---------------------------------------------------------------------------

export async function loadLastOpportunisticAttemptTime(): Promise<number | null> {
  const result = await getSession(['lastOpportunisticAttemptTime']);
  return typeof result.lastOpportunisticAttemptTime === 'number' ? result.lastOpportunisticAttemptTime : null;
}

export async function saveLastOpportunisticAttemptTime(timestamp: number): Promise<void> {
  await setSession({ lastOpportunisticAttemptTime: timestamp });
}

// ---------------------------------------------------------------------------
// Remote Config (persistent — survives browser restart)
// ---------------------------------------------------------------------------

export async function loadRemoteConfigState(): Promise<RemoteConfigState | null> {
  const result = await get(['remoteConfig']);
  return result.remoteConfig ?? null;
}

export async function saveRemoteConfigState(state: RemoteConfigState): Promise<void> {
  await set({ remoteConfig: state });
}

export async function clearRemoteConfigState(): Promise<void> {
  await removeLocalStorage('remoteConfig');
}

export async function loadLastDismissedAnnouncementId(): Promise<string | null> {
  const { lastDismissedAnnouncementId } = await get(['lastDismissedAnnouncementId']);
  const parsed = v.safeParse(AnnouncementIdSchema, lastDismissedAnnouncementId);
  return parsed.success ? parsed.output : null;
}

export function saveLastDismissedAnnouncementId(id: string): Promise<void> {
  return set({ lastDismissedAnnouncementId: id });
}

