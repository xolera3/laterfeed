/** Storage access coordination shared by background and extension clients. */
import * as v from 'valibot';

export const CURRENT_STORAGE_VERSION = 1;
const STORAGE_READY_TIMEOUT_MS = 5_000;
const METADATA_STATUS_TIMEOUT_MS = 1_000;

const StorageErrorCodeSchema = v.picklist([
  'invalid-storage', 'unsupported-version', 'migration-failed', 'client-version-mismatch',
  'storage-io-failed', 'readiness-timeout',
]);
export type StorageErrorCode = v.InferOutput<typeof StorageErrorCodeSchema>;

const StorageFailureStageSchema = v.picklist([
  'schema-version', 'migration', 'preferences', 'session-cleanup', 'io', 'reset',
]);
export type StorageFailureStage = v.InferOutput<typeof StorageFailureStageSchema>;

const StorageStatusSchema = v.variant('status', [
  v.object({ status: v.literal('ready'), version: v.literal(CURRENT_STORAGE_VERSION) }),
  v.object({
    status: v.literal('error'),
    code: StorageErrorCodeSchema,
    message: v.string(),
    stage: v.optional(StorageFailureStageSchema),
  }),
]);
export type StorageStatus = v.InferOutput<typeof StorageStatusSchema>;

export class StorageAccessError extends Error {
  readonly stage?: StorageFailureStage;
  constructor(
    public readonly code: StorageErrorCode,
    message: string,
    options?: ErrorOptions & { stage?: StorageFailureStage },
  ) {
    super(message, options);
    this.name = 'StorageAccessError';
    this.stage = options?.stage;
  }
}

/** Classify failures at the browser I/O boundary, before migration or validation code runs. */
export async function runStorageIO<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    throw new StorageAccessError('storage-io-failed', 'Extension storage could not be accessed. Try again.', {
      cause: error,
      stage: 'io',
    });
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

async function sendStorageControl(
  type: 'GET_STORAGE_STATUS' | 'RETRY_STORAGE_INITIALIZATION' | 'RESET_STORAGE_DATA',
  timeoutMs = STORAGE_READY_TIMEOUT_MS,
): Promise<StorageStatus> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response: unknown = await Promise.race([
      chrome.runtime.sendMessage(withStorageVersion({ type })),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new StorageAccessError(
          'readiness-timeout', 'Storage is still initializing. Check again in a moment.',
        )), timeoutMs);
      }),
    ]);
    return v.parse(StorageStatusSchema, response);
  } finally {
    clearTimeout(timer);
  }
}

export function requestStorageReady(retry = false): Promise<void> {
  if (clientReadiness && !retry) return clientReadiness;
  const readiness = (async () => {
    const status = await sendStorageControl(retry ? 'RETRY_STORAGE_INITIALIZATION' : 'GET_STORAGE_STATUS');
    if (status.status === 'error') throw new StorageAccessError(status.code, status.message, { stage: status.stage });
  })().catch((error: unknown) => {
    // Recheck status on the next read; failed initialization stays blocked after its retry budget.
    // An older failed handshake must not discard a newer in-flight Retry.
    if (clientReadiness === readiness) clientReadiness = undefined;
    throw error;
  });
  clientReadiness = readiness;
  return readiness;
}

/** Explicit user-initiated full storage reset from options recovery UI. */
export function requestStorageReset(): Promise<void> {
  const reset = (async () => {
    const status = await sendStorageControl('RESET_STORAGE_DATA');
    if (status.status === 'error') throw new StorageAccessError(status.code, status.message, { stage: status.stage });
  })().catch((error: unknown) => {
    if (clientReadiness === reset) clientReadiness = undefined;
    throw error;
  });
  clientReadiness = reset;
  return reset;
}

export function ensureStorageAccess(): Promise<void> {
  return backgroundInitializer ? backgroundInitializer() : requestStorageReady();
}

/**
 * Reads local storage for background or read-only extension clients.
 *
 * Clients take a zero-worker-wakeup fast path when `storageSchemaVersion` already
 * matches `CURRENT_STORAGE_VERSION`, avoiding MV3 service-worker cold-start latency
 * on YouTube `document_start`. Uninitialized or mismatched versions fall back to the
 * background readiness handshake.
 */
export async function readLocalStorage(keys: string[]): Promise<Record<string, unknown>> {
  if (backgroundInitializer) {
    await backgroundInitializer();
    return await runStorageIO(() => chrome.storage.local.get(keys));
  }

  const snapshot: Record<string, unknown> = await runStorageIO(() =>
    chrome.storage.local.get([...keys, 'storageSchemaVersion']),
  );
  if (snapshot.storageSchemaVersion === CURRENT_STORAGE_VERSION) {
    return snapshot;
  }

  clientReadiness = undefined;
  await requestStorageReady();
  const afterReady: Record<string, unknown> = await runStorageIO(() =>
    chrome.storage.local.get([...keys, 'storageSchemaVersion']),
  );
  if (afterReady.storageSchemaVersion !== CURRENT_STORAGE_VERSION) {
    clientReadiness = undefined;
    throw new StorageAccessError('client-version-mismatch', 'Storage changed. Reload this extension page or YouTube tab.');
  }
  return afterReady;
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

/** Recovery diagnostics may inspect version metadata and initialization status while domain reads remain blocked. */
export async function readStorageMetadata() {
  const raw: Record<string, unknown> = await runStorageIO(() => chrome.storage.local.get(['storageSchemaVersion']));
  const stored = raw.storageSchemaVersion;
  const validVersion = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

  let statusInfo: { status: 'ready' | 'error'; errorCode?: StorageErrorCode; errorStage?: StorageFailureStage } | undefined;
  if (!backgroundInitializer && typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function') {
    try {
      const status = await sendStorageControl('GET_STORAGE_STATUS', METADATA_STATUS_TIMEOUT_MS);
      statusInfo = status.status === 'ready'
        ? { status: 'ready' }
        : { status: 'error', errorCode: status.code, ...(status.stage ? { errorStage: status.stage } : {}) };
    } catch (error) {
      if (error instanceof StorageAccessError) {
        statusInfo = { status: 'error', errorCode: error.code, ...(error.stage ? { errorStage: error.stage } : {}) };
      }
    }
  }

  return {
    supportedVersion: CURRENT_STORAGE_VERSION,
    storedVersion: validVersion(stored) ? stored : null,
    ...statusInfo,
  };
}
