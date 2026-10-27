/** Storage access coordination shared by background and extension clients. */
import * as v from 'valibot';

export const CURRENT_STORAGE_VERSION = 1;
const STORAGE_READY_TIMEOUT_MS = 5_000;

const StorageErrorCodeSchema = v.picklist([
  'invalid-storage', 'unsupported-version', 'migration-failed', 'client-version-mismatch',
  'storage-io-failed', 'readiness-timeout',
]);
export type StorageErrorCode = v.InferOutput<typeof StorageErrorCodeSchema>;
const StorageStatusSchema = v.variant('status', [
  v.object({ status: v.literal('ready'), version: v.literal(CURRENT_STORAGE_VERSION) }),
  v.object({ status: v.literal('error'), code: StorageErrorCodeSchema, message: v.string() }),
]);
export type StorageStatus = v.InferOutput<typeof StorageStatusSchema>;

export class StorageAccessError extends Error {
  constructor(public readonly code: StorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageAccessError';
  }
}

/** Classify failures at the browser I/O boundary, before migration or validation code runs. */
export async function runStorageIO<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    throw new StorageAccessError('storage-io-failed', 'Extension storage could not be accessed. Try again.', { cause: error });
  }
}

let backgroundInitializer: (() => Promise<void>) | undefined;
let clientReadiness: Promise<void> | undefined;

/** Only the background entry point installs its private initializer. */
export function configureStorageAccess(initializer: () => Promise<void>): void {
  backgroundInitializer = initializer;
}

export function withStorageVersion<T extends { type: string }>(message: T): T & { storageSchemaVersion: number } {
  return { ...message, storageSchemaVersion: CURRENT_STORAGE_VERSION };
}

export function requestStorageReady(retry = false): Promise<void> {
  if (clientReadiness && !retry) return clientReadiness;
  const readiness = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response: unknown = await Promise.race([
        chrome.runtime.sendMessage(withStorageVersion({
          type: retry ? 'RETRY_STORAGE_INITIALIZATION' : 'GET_STORAGE_STATUS',
        })),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new StorageAccessError(
            'readiness-timeout', 'Storage is still initializing. Check again in a moment.',
          )), STORAGE_READY_TIMEOUT_MS);
        }),
      ]);
      const status = v.parse(StorageStatusSchema, response);
      if (status.status === 'error') throw new StorageAccessError(status.code, status.message);
    } finally {
      clearTimeout(timer);
    }
  })().catch((error: unknown) => {
    // Recheck status on the next read; failed initialization stays blocked after its retry budget.
    // An older failed handshake must not discard a newer in-flight Retry.
    if (clientReadiness === readiness) clientReadiness = undefined;
    throw error;
  });
  clientReadiness = readiness;
  return readiness;
}

export function ensureStorageAccess(): Promise<void> {
  return backgroundInitializer ? backgroundInitializer() : requestStorageReady();
}

/** Metadata travels with client data so delayed onChanged events cannot admit a stale read. */
export async function readLocalStorage(keys: string[]): Promise<Record<string, unknown>> {
  await ensureStorageAccess();
  const result: Record<string, unknown> = await runStorageIO(() => chrome.storage.local.get(backgroundInitializer
    ? keys : [...keys, 'storageSchemaVersion', 'storageMigration']));
  if (!backgroundInitializer && (result.storageSchemaVersion !== CURRENT_STORAGE_VERSION || result.storageMigration !== undefined)) {
    clientReadiness = undefined;
    throw new StorageAccessError('client-version-mismatch', 'Storage changed. Reload this extension page or YouTube tab.');
  }
  return result;
}

export async function requireBackgroundStorageAccess(): Promise<void> {
  if (!backgroundInitializer) throw new StorageAccessError('client-version-mismatch', 'Storage writes require the background coordinator.');
  await backgroundInitializer();
}

export async function writeLocalStorage(data: Record<string, unknown>): Promise<void> {
  await requireBackgroundStorageAccess();
  await runStorageIO(() => chrome.storage.local.set(data));
}

export async function removeLocalStorage(keys: string | string[]): Promise<void> {
  await requireBackgroundStorageAccess();
  await runStorageIO(() => chrome.storage.local.remove(keys));
}

/** Recovery diagnostics may inspect metadata while domain reads remain blocked. Never return the journal. */
export async function readStorageMetadata() {
  const raw: Record<string, unknown> = await runStorageIO(() => chrome.storage.local.get(['storageSchemaVersion', 'storageMigration']));
  const stored = raw.storageSchemaVersion;
  const journal = raw.storageMigration;
  const validVersion = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
  return {
    supportedVersion: CURRENT_STORAGE_VERSION,
    storedVersion: validVersion(stored) ? stored : null,
    pendingMigration: journal !== undefined,
    ...(typeof journal === 'object' && journal !== null ? {
      fromVersion: 'fromVersion' in journal && validVersion(journal.fromVersion) ? journal.fromVersion : undefined,
      toVersion: 'toVersion' in journal && validVersion(journal.toVersion) ? journal.toVersion : undefined,
    } : {}),
  };
}
