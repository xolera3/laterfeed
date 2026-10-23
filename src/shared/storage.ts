/** Typed wrappers over chrome.storage.local for all storage operations. */

import type {
  AppSettings,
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
import { AppSettingsSchema, LogEntrySchema, SessionInfoSchema, DEFAULT_PLAYLIST_ID } from './schemas';
import { logger } from './logger';

type StorageResult = Partial<StorageSchema>;

function get(keys: (keyof StorageSchema)[]): Promise<StorageResult> {
  return chrome.storage.local.get(keys) as Promise<StorageResult>;
}

function set(data: Partial<StorageSchema>): Promise<void> {
  return chrome.storage.local.set(data);
}

type SessionStorageResult = Partial<SessionStorageSchema>;

function getSession(keys: (keyof SessionStorageSchema)[]): Promise<SessionStorageResult> {
  return chrome.storage.session.get(keys) as Promise<SessionStorageResult>;
}

function setSession(data: Partial<SessionStorageSchema>): Promise<void> {
  return chrome.storage.session.set(data);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function loadSettings(): Promise<AppSettings> {
  const result = await get(['settings']);
  return v.parse(AppSettingsSchema, result.settings ?? {});
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await set({ settings });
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
    // WHY explicit quota handling: chrome.storage.local has a 10 MB default limit.
    // but we guard against edge cases (large titles, long URLs) and other data in storage.
    const message = err instanceof Error ? err.message : String(err);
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
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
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
}

/**
 * Atomically clears video cache, resets sync metadata, and updates session identifiers.
 * Guarantees a consistent atomic state transition on account switch or logout.
 */
export async function resetAccountSession(session: SessionInfo): Promise<void> {
  const parsed = v.parse(SessionInfoSchema, session);
  const toRemove: (keyof StorageSchema)[] = [];
  if (parsed.sessionIndex === undefined) toRemove.push('sessionIndex');
  if (parsed.delegatedSessionId === undefined) toRemove.push('delegatedSessionId');

  if (toRemove.length > 0) {
    await chrome.storage.local.remove(toRemove);
  }

  await set({
    cachedVideos: [],
    syncMeta: DEFAULT_SYNC_META,
    ...(parsed.sessionIndex !== undefined ? { sessionIndex: parsed.sessionIndex } : {}),
    ...(parsed.delegatedSessionId !== undefined ? { delegatedSessionId: parsed.delegatedSessionId } : {}),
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
 * - `undefined`: removes the key from storage (uninitialized state on install or full reset).
 * - `null`: explicitly persists `{ sessionIndex: null }` (evaluated anonymous / guest state).
 * - `number`: explicitly persists active account index.
 */
export async function saveSessionInfo(
  sessionIndex?: number | string | null,
  delegatedSessionId?: string,
): Promise<void> {
  const parsed = v.parse(SessionInfoSchema, { sessionIndex, delegatedSessionId });

  const toRemove: (keyof StorageSchema)[] = [];
  if (parsed.sessionIndex === undefined) toRemove.push('sessionIndex');
  if (parsed.delegatedSessionId === undefined) toRemove.push('delegatedSessionId');

  if (toRemove.length > 0) {
    await chrome.storage.local.remove(toRemove);
  }

  const toSet: Partial<StorageSchema> = {};
  if (parsed.sessionIndex !== undefined) toSet.sessionIndex = parsed.sessionIndex;
  if (parsed.delegatedSessionId !== undefined) toSet.delegatedSessionId = parsed.delegatedSessionId;

  if (Object.keys(toSet).length > 0) {
    await set(toSet);
  }
}

export async function loadSessionInfo(): Promise<SessionInfo> {
  const result = await get(['sessionIndex', 'delegatedSessionId']);
  
  return {
    sessionIndex: result.sessionIndex,
    delegatedSessionId: result.delegatedSessionId,
  };
}

// ---------------------------------------------------------------------------
// Sync Metadata (persistent — survives browser restart)
// ---------------------------------------------------------------------------

export const DEFAULT_SYNC_META: SyncMeta = { cachedVideoCount: 0, syncedPlaylistId: DEFAULT_PLAYLIST_ID };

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
  await chrome.storage.session.remove('syncProgress');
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

