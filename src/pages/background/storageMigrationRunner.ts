/**
 * Ordered atomic transitions between breaking storage schema versions.
 *
 * Each step validates its complete destination before writing, then commits the
 * replacement keys together with the target `storageSchemaVersion` in a single
 * `chrome.storage.local.set()` batch before cleaning up obsolete keys.
 */
import * as v from 'valibot';
import { StorageAccessError } from '../../shared/storageAccess';

export interface StorageMigrationStore {
  get(keys: readonly string[]): Promise<Record<string, unknown>>;
  set(data: Record<string, unknown>): Promise<void>;
  remove(keys: string | readonly string[]): Promise<void>;
}

export interface StorageMigrationStep {
  fromVersion: number;
  toVersion: number;
  readKeys: readonly string[];
  removeKeys: readonly string[];
  prepare(source: Record<string, unknown>): Record<string, unknown>;
  parse(data: unknown): Record<string, unknown>;
}

const VersionSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const RESERVED_KEYS = new Set(['storageSchemaVersion']);

export async function runStorageMigrations(
  store: StorageMigrationStore,
  steps: readonly StorageMigrationStep[],
  version: number,
  targetVersion: number,
): Promise<void> {
  if (!v.safeParse(VersionSchema, version).success || !v.safeParse(VersionSchema, targetVersion).success) {
    throw new StorageAccessError('invalid-storage', 'The stored schema version is invalid.', { stage: 'schema-version' });
  }
  if (version > targetVersion) {
    throw new StorageAccessError('unsupported-version', 'This storage requires a newer extension version.', { stage: 'schema-version' });
  }

  const registered = new Map<number, StorageMigrationStep>();
  for (const step of steps) {
    if (!Number.isSafeInteger(step.fromVersion) || step.fromVersion < 1 || step.toVersion !== step.fromVersion + 1
      || registered.has(step.fromVersion) || step.removeKeys.some(key => RESERVED_KEYS.has(key))) {
      throw new Error('Invalid storage migration registry');
    }
    registered.set(step.fromVersion, step);
  }

  while (version < targetVersion) {
    const step = registered.get(version);
    if (!step) {
      throw new StorageAccessError('unsupported-version', 'No migration supports this storage version.', { stage: 'migration' });
    }
    const input = await store.get(step.readKeys);
    let data: Record<string, unknown>;
    try {
      data = parseDestination(step, step.prepare(input));
    } catch (error) {
      if (v.isValiError(error)) {
        throw new StorageAccessError('invalid-storage', 'The stored data cannot be converted by this migration.', { stage: 'migration' });
      }
      throw error;
    }
    await store.set({ ...data, storageSchemaVersion: step.toVersion });
    if (step.removeKeys.length > 0) {
      await store.remove(step.removeKeys);
    }
    version = step.toVersion;
  }
}

function parseDestination(step: StorageMigrationStep, input: unknown): Record<string, unknown> {
  let data: Record<string, unknown>;
  try {
    data = step.parse(input);
  } catch (error) {
    if (v.isValiError(error)) {
      throw new StorageAccessError('invalid-storage', 'The migration destination is invalid.', { stage: 'migration' });
    }
    throw error;
  }
  if (Object.keys(data).some(key => RESERVED_KEYS.has(key) || step.removeKeys.includes(key))) {
    throw new StorageAccessError('invalid-storage', 'The migration must not overwrite metadata or remove replacement keys.', { stage: 'migration' });
  }
  return data;
}
