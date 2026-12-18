/** Background-only, restartable storage initialization. Raw I/O intentionally bypasses the gate. */
import * as v from 'valibot';
import {
  CURRENT_STORAGE_VERSION, StorageAccessError, runStorageIO,
  type StorageStatus,
} from '../../shared/storageAccess';
import {
  DEFAULT_SETTINGS, SessionInfoSchema,
  parsePersistedAccountSettings, parsePersistedAppSettings,
} from '../../shared/schemas';
import {
  CachedVideoSchema, SyncMetaSchema, profileSyncMetaKey, profileVideosKey,
} from '../../shared/storageSchemas/current';
import { logger } from '../../shared/logger';
import { runStorageMigrations, type StorageMigrationStep, type StorageMigrationStore } from './storageMigrationRunner';

const VersionSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const VideosSchema = v.array(CachedVideoSchema);
const IO_RETRY_DELAYS_MS = [1_000, 3_000] as const;

// Production breaking-migration registry. Keep additive fields and rebuildable caches
// at the current schema version; add a step here only for a breaking user-data rewrite.
const migrations: readonly StorageMigrationStep[] = [];

const storage: StorageMigrationStore = {
  get: async keys => {
    const result: Record<string, unknown> = await runStorageIO(() => chrome.storage.local.get([...keys]));
    return result;
  },
  set: async data => { await runStorageIO(() => chrome.storage.local.set(data)); },
  remove: async keys => { await runStorageIO(() => chrome.storage.local.remove(typeof keys === 'string' ? keys : [...keys])); },
};

let initialization: Promise<void> | undefined;
let resetInFlight: Promise<void> | undefined;
let ready = false;

export function isStorageReady(): boolean {
  return ready;
}

export function ensureStorageReady(): Promise<void> {
  if (resetInFlight) return resetInFlight;
  initialization ??= initializeWithRetries();
  return initialization;
}

export async function retryStorageInitialization(): Promise<void> {
  if (resetInFlight) return resetInFlight;
  const previous = initialization;
  if (previous) {
    try { await previous; return; }
    catch (error) {
      // Invalid/future contracts need a compatible package or deliberate reset, not an I/O retry.
      if (!(error instanceof StorageAccessError) || error.code !== 'storage-io-failed') throw error;
    }
  }
  if (initialization !== previous) return ensureStorageReady();
  // No await between clearing and creating: concurrent Retry requests share the next attempt.
  initialization = undefined;
  await ensureStorageReady();
}

/**
 * Deliberate full reset triggered from the recovery UI when persisted data is
 * unreadable or comes from an incompatible future schema version.
 */
export function resetStorageData(): Promise<void> {
  if (resetInFlight) return resetInFlight;
  const run = (async () => {
    ready = false;
    initialization = undefined;
    try {
      await runStorageIO(() => chrome.storage.local.clear());
      if (typeof chrome !== 'undefined' && chrome.storage?.session?.clear) {
        await runStorageIO(() => chrome.storage.session.clear());
      }
      await initializeCurrentSchema();
      ready = true;
    } catch (error) {
      if (error instanceof StorageAccessError) throw error;
      throw new StorageAccessError('migration-failed', 'Could not reset extension storage.', {
        cause: error,
        stage: 'reset',
      });
    }
  })();
  resetInFlight = run;
  initialization = run;
  void run.finally(() => {
    if (resetInFlight === run) resetInFlight = undefined;
  });
  return run;
}

export async function getStorageStatus(): Promise<StorageStatus> {
  try {
    await ensureStorageReady();
    return { status: 'ready', version: CURRENT_STORAGE_VERSION };
  } catch (error) {
    return {
      status: 'error',
      code: error instanceof StorageAccessError ? error.code : 'migration-failed',
      message: error instanceof StorageAccessError ? error.message : 'Storage initialization failed.',
      ...(error instanceof StorageAccessError && error.stage ? { stage: error.stage } : {}),
    };
  }
}

async function initializeWithRetries(): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await initializeStorage(); return; }
    catch (error) {
      const delay = IO_RETRY_DELAYS_MS[attempt];
      if (!(error instanceof StorageAccessError) || error.code !== 'storage-io-failed' || delay === undefined) throw error;
      await new Promise<void>(resolve => { setTimeout(resolve, delay); });
    }
  }
}

async function initializeStorage(): Promise<void> {
  try {
    const source = await storage.get(['storageSchemaVersion']);
    if (source.storageSchemaVersion === undefined) {
      await initializeCurrentSchema();
    } else {
      const parsed = v.safeParse(VersionSchema, source.storageSchemaVersion);
      if (!parsed.success) {
        throw new StorageAccessError('invalid-storage', 'The stored schema version is invalid.', { stage: 'schema-version' });
      }
      await runStorageMigrations(storage, migrations, parsed.output, CURRENT_STORAGE_VERSION);
      await validateCurrentPreferences();
      await migrateLegacyGlobalCache();
    }
    // Progress belongs to the interrupted worker; preferences and persistent caches are untouched.
    await runStorageIO(() => chrome.storage.session.remove('syncProgress'));
    ready = true;
  } catch (error) {
    if (error instanceof StorageAccessError) throw error;
    throw new StorageAccessError('migration-failed', 'Storage initialization failed.', {
      cause: error,
      stage: 'migration',
    });
  }
}

async function initializeCurrentSchema(): Promise<void> {
  const defaults = {
    settings: { ...DEFAULT_SETTINGS, enabled: false },
    accountSettings: { version: 1, profiles: {} },
    sessionInfo: {},
    syncLogs: [],
  };
  const current = await storage.get(Object.keys(defaults));
  // Fill only absent keys so interruption/retry cannot overwrite an existing account or cache.
  const missing = Object.fromEntries(Object.entries(defaults).filter(([key]) => current[key] === undefined));
  if (Object.keys(missing).length > 0) await storage.set(missing);
  await validateCurrentPreferences();
  // Commit last: interruption before this point simply resumes missing-key initialization.
  await storage.set({ storageSchemaVersion: CURRENT_STORAGE_VERSION });
}

async function validateCurrentPreferences(): Promise<void> {
  const current = await storage.get(['settings', 'accountSettings', 'sessionInfo']);
  try {
    parsePersistedAppSettings(current.settings);
    parsePersistedAccountSettings(current.accountSettings);
    v.parse(SessionInfoSchema, current.sessionInfo);
  } catch {
    throw new StorageAccessError('invalid-storage', 'Stored account preferences or session state are invalid.', {
      stage: 'preferences',
    });
  }
}

/**
 * Best-effort idempotent transition for v1.0.x global cache keys (`cachedVideos`, `syncMeta`)
 * into profile-scoped keys (`cachedVideos:yt:<id>`, `syncMeta:yt:<id>`) without bumping
 * `storageSchemaVersion`. Rebuildable cache issues are logged and cleaned up, never fatal.
 */
async function migrateLegacyGlobalCache(): Promise<void> {
  const legacy = await storage.get(['cachedVideos', 'syncMeta', 'sessionInfo']);
  if (legacy.cachedVideos === undefined && legacy.syncMeta === undefined) return;

  const session = v.safeParse(SessionInfoSchema, legacy.sessionInfo ?? {});
  const dataSyncId = session.success && typeof session.output.sessionIndex === 'number'
    ? session.output.dataSyncId
    : undefined;

  if (dataSyncId) {
    const videosKey = profileVideosKey(dataSyncId);
    const metaKey = profileSyncMetaKey(dataSyncId);
    const existing = await storage.get([videosKey, metaKey]);
    if (existing[videosKey] === undefined && existing[metaKey] === undefined) {
      const parsedVideos = v.safeParse(VideosSchema, legacy.cachedVideos);
      const parsedMeta = v.safeParse(SyncMetaSchema, legacy.syncMeta);
      if (parsedVideos.success && parsedMeta.success) {
        await storage.set({
          [videosKey]: parsedVideos.output,
          [metaKey]: parsedMeta.output,
        });
      } else {
        logger.warn('Discarded malformed legacy global video cache; next sync will rebuild it.');
      }
    }
  } else {
    const hasLegacyVideos = Array.isArray(legacy.cachedVideos) && legacy.cachedVideos.length > 0;
    if (hasLegacyVideos) {
      logger.warn('Discarded unowned legacy global video cache; next sync will rebuild it.');
    }
  }

  await storage.remove(['cachedVideos', 'syncMeta']);
}
