/** Background-only, restartable storage initialization. Raw I/O intentionally bypasses the gate. */
import * as v from 'valibot';
import {
  CURRENT_STORAGE_VERSION, StorageAccessError, runStorageIO,
  type StorageStatus,
} from '../../shared/storageAccess';
import { AccountSettingsSchema, AppSettingsSchema, SessionInfoSchema, DEFAULT_SETTINGS, DEFAULT_PLAYLIST_ID } from '../../shared/schemas';
import { runStorageMigrations, type StorageMigrationStep, type StorageMigrationStore } from './storageMigrationRunner';

const VersionSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const IO_RETRY_DELAYS_MS = [1_000, 3_000] as const;
// No released formats precede version 1. Add the first real transition here when needed.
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
let ready = false;

export function isStorageReady(): boolean {
  return ready;
}

export function ensureStorageReady(): Promise<void> {
  initialization ??= initializeWithRetries();
  return initialization;
}

export async function retryStorageInitialization(): Promise<void> {
  const previous = initialization;
  if (previous) {
    try { await previous; return; }
    catch (error) {
      // Invalid/future contracts need a compatible package or deliberate recovery, not a rewrite.
      if (!(error instanceof StorageAccessError) || error.code !== 'storage-io-failed') throw error;
    }
  }
  if (initialization !== previous) return ensureStorageReady();
  // No await between clearing and creating: concurrent Retry requests share the next attempt.
  initialization = undefined;
  await ensureStorageReady();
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
    const source = await storage.get(['storageSchemaVersion', 'storageMigration']);
    if (source.storageSchemaVersion === undefined) {
      if (source.storageMigration !== undefined) {
        throw new StorageAccessError('invalid-storage', 'The pending migration has no storage version.');
      }
      await initializeCurrentSchema();
    } else {
      const parsed = v.safeParse(VersionSchema, source.storageSchemaVersion);
      if (!parsed.success) throw new StorageAccessError('invalid-storage', 'The stored schema version is invalid.');
      await runStorageMigrations(storage, migrations, parsed.output, CURRENT_STORAGE_VERSION, source.storageMigration);
      await validateCurrentPreferences();
    }
    // Progress belongs to the interrupted worker; preferences and persistent caches are untouched.
    await runStorageIO(() => chrome.storage.session.remove('syncProgress'));
    ready = true;
  } catch (error) {
    if (error instanceof StorageAccessError) throw error;
    throw new StorageAccessError('migration-failed', 'Storage initialization failed.', { cause: error });
  }
}

async function initializeCurrentSchema(): Promise<void> {
  const defaults = {
    settings: { ...DEFAULT_SETTINGS, enabled: false },
    accountSettings: { version: 1, profiles: {} },
    sessionInfo: {},
    cachedVideos: [],
    syncMeta: { cachedVideoCount: 0, syncedPlaylistId: DEFAULT_PLAYLIST_ID },
    syncLogs: [],
  };
  const current = await storage.get(Object.keys(defaults));
  // This is idempotent installation, not a conversion of old development builds.
  // Fill only absent keys so interruption/retry cannot overwrite an existing account or cache.
  const missing = Object.fromEntries(Object.entries(defaults).filter(([key]) => current[key] === undefined));
  if (Object.keys(missing).length > 0) await storage.set(missing);
  await validateCurrentPreferences();
  // Commit last: interruption before this point simply resumes missing-key initialization.
  await storage.set({ storageSchemaVersion: CURRENT_STORAGE_VERSION });
}

async function validateCurrentPreferences(): Promise<void> {
  const current = await storage.get(['settings', 'accountSettings', 'sessionInfo']);
  if (!v.safeParse(AppSettingsSchema, current.settings).success
    || !v.safeParse(AccountSettingsSchema, current.accountSettings).success
    || !v.safeParse(SessionInfoSchema, current.sessionInfo).success) {
    throw new StorageAccessError('invalid-storage', 'Stored account preferences or session state are invalid.');
  }
}
