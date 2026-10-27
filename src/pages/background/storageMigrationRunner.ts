/** Journaled transitions between released storage contracts; initial installation is separate. */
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
const JournalSchema = v.strictObject({
  journalFormatVersion: v.literal(1),
  fromVersion: VersionSchema,
  toVersion: VersionSchema,
  data: v.record(v.string(), v.unknown()),
});
const RESERVED_KEYS = new Set(['storageSchemaVersion', 'storageMigration']);

export async function runStorageMigrations(
  store: StorageMigrationStore,
  steps: readonly StorageMigrationStep[],
  version: number,
  targetVersion: number,
  pendingJournal?: unknown,
): Promise<void> {
  if (!v.safeParse(VersionSchema, version).success || !v.safeParse(VersionSchema, targetVersion).success) {
    throw new StorageAccessError('invalid-storage', 'The stored schema version is invalid.');
  }
  if (version > targetVersion) throw new StorageAccessError('unsupported-version', 'This storage requires a newer extension version.');
  const registered = new Map<number, StorageMigrationStep>();
  for (const step of steps) {
    if (!Number.isSafeInteger(step.fromVersion) || step.fromVersion < 1 || step.toVersion !== step.fromVersion + 1
      || registered.has(step.fromVersion) || step.removeKeys.some(key => RESERVED_KEYS.has(key))) {
      throw new Error('Invalid storage migration registry');
    }
    registered.set(step.fromVersion, step);
  }

  if (pendingJournal !== undefined) {
    const parsed = v.safeParse(JournalSchema, pendingJournal);
    if (!parsed.success) throw new StorageAccessError('invalid-storage', 'The pending storage migration is not supported.');
    const journal = parsed.output;
    const step = registered.get(journal.fromVersion);
    if (!step || step.toVersion !== journal.toVersion || step.toVersion > targetVersion) {
      throw new StorageAccessError('invalid-storage', 'The pending storage migration is not supported.');
    }
    const data = parseDestination(step, journal.data);
    if (version === step.fromVersion) {
      await apply(store, step, data);
      version = step.toVersion;
    } else if (version === step.toVersion) {
      await verify(store, step, data);
    } else {
      throw new StorageAccessError('invalid-storage', 'The storage version does not match the pending migration.');
    }
    await store.remove('storageMigration');
  }

  while (version < targetVersion) {
    const step = registered.get(version);
    if (!step) throw new StorageAccessError('unsupported-version', 'No migration supports this storage version.');
    const input = await store.get(step.readKeys);
    let data: Record<string, unknown>;
    try { data = parseDestination(step, step.prepare(input)); }
    catch (error) {
      if (v.isValiError(error)) throw new StorageAccessError('invalid-storage', 'The stored data cannot be converted by this migration.');
      throw error;
    }
    await store.set({ storageMigration: {
      journalFormatVersion: 1, fromVersion: step.fromVersion, toVersion: step.toVersion, data,
    } });
    await apply(store, step, data);
    await store.remove('storageMigration');
    version = step.toVersion;
  }
}

function parseDestination(step: StorageMigrationStep, input: unknown): Record<string, unknown> {
  let data: Record<string, unknown>;
  try { data = step.parse(input); }
  catch (error) {
    if (v.isValiError(error)) throw new StorageAccessError('invalid-storage', 'The migration destination is invalid.');
    throw error;
  }
  if (Object.keys(data).some(key => RESERVED_KEYS.has(key) || step.removeKeys.includes(key))) {
    throw new StorageAccessError('invalid-storage', 'The migration must not overwrite metadata or remove replacement keys.');
  }
  return data;
}

async function apply(store: StorageMigrationStore, step: StorageMigrationStep, data: Record<string, unknown>): Promise<void> {
  if (Object.keys(data).length > 0) await store.set(data);
  if (step.removeKeys.length > 0) await store.remove(step.removeKeys);
  await verify(store, step, data);
  await store.set({ storageSchemaVersion: step.toVersion });
}

async function verify(store: StorageMigrationStore, step: StorageMigrationStep, expected: Record<string, unknown>): Promise<void> {
  const result = await store.get([...Object.keys(expected), ...step.removeKeys]);
  let actual: Record<string, unknown>;
  try { actual = step.parse(Object.fromEntries(Object.keys(expected).map(key => [key, result[key]]))); }
  catch (error) {
    if (!v.isValiError(error)) throw error;
    throw new StorageAccessError('migration-failed', 'The storage migration could not be verified.');
  }
  if (!equalValues(actual, expected) || step.removeKeys.some(key => result[key] !== undefined)) {
    throw new StorageAccessError('migration-failed', 'The storage migration could not be verified.');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function equalValues(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value: unknown, index) => equalValues(value, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && equalValues(left[key], right[key]));
}
