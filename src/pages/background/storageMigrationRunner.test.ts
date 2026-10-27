import { describe, expect, it } from 'vitest';
import * as v from 'valibot';
import { StorageAccessError } from '../../shared/storageAccess';
import { AccountSettingsSchema, AppSettingsSchema } from '../../shared/storageSchemas/v1';
import { runStorageMigrations } from './storageMigrationRunner';
import type { StorageMigrationStep, StorageMigrationStore } from './storageMigrationRunner';

const PreferenceV2Schema = v.strictObject({ theme: v.picklist(['light', 'dark']), compact: v.boolean() });
const PreferenceV3Schema = v.strictObject({ theme: v.picklist(['light', 'dark']), compact: v.boolean(), density: v.picklist(['comfortable', 'dense']) });
const CacheV2Schema = v.strictObject({ entries: v.array(v.string()), generation: v.number() });

// Synthetic fixture only: this models a hypothetical historical writer defect, not a released format.
const HistoricalAppSettingsSchema = v.object({
  ...AppSettingsSchema.entries,
  enabled: v.union([v.literal(0), v.literal(1)]),
});
const HistoricalAccountSettingsSchema = v.object({
  version: v.literal(1),
  profiles: v.record(v.string(), v.object({
    settings: HistoricalAppSettingsSchema,
    name: v.optional(v.pipe(v.string(), v.maxLength(100))),
  })),
});

const repairSyntheticEnabledFlagStep: StorageMigrationStep = {
  fromVersion: 1,
  toVersion: 2,
  readKeys: ['accountSettings'],
  removeKeys: [],
  prepare: source => {
    const historical = v.parse(HistoricalAccountSettingsSchema, source.accountSettings);
    return {
      accountSettings: v.parse(AccountSettingsSchema, {
        version: historical.version,
        profiles: Object.fromEntries(Object.entries(historical.profiles).map(([accountId, profile]) => [accountId, {
          ...profile,
          settings: { ...profile.settings, enabled: profile.settings.enabled === 1 },
        }])),
      }),
    };
  },
  parse: data => v.parse(v.strictObject({ accountSettings: AccountSettingsSchema }), data),
};

const preferenceStep: StorageMigrationStep = {
  fromVersion: 1,
  toVersion: 2,
  readKeys: ['compactMode'],
  removeKeys: ['compactMode'],
  prepare: source => ({ theme: 'dark', compact: source.compactMode === true }),
  parse: data => v.parse(PreferenceV2Schema, data),
};

const densityStep: StorageMigrationStep = {
  fromVersion: 2,
  toVersion: 3,
  readKeys: ['compact', 'theme'],
  removeKeys: ['compactMode'],
  prepare: source => ({ theme: source.theme, compact: source.compact, density: 'comfortable' }),
  parse: data => v.parse(PreferenceV3Schema, data),
};

const cacheStep: StorageMigrationStep = {
  fromVersion: 1,
  toVersion: 2,
  readKeys: ['cachedFeed'],
  removeKeys: ['cachedFeed'],
  prepare: () => ({ cache: { entries: [], generation: 0 } }),
  parse: data => v.parse(v.strictObject({ cache: CacheV2Schema }), data),
};

type Journal = { journalFormatVersion: 1; fromVersion: number; toVersion: number; data: Record<string, unknown> };

class MemoryStore implements StorageMigrationStore {
  readonly calls: string[] = [];
  failureAt: number | undefined;
  failureAfter = false;
  private operation = 0;

  constructor(readonly data: Record<string, unknown>) {}

  private io<T>(name: string, action: () => T): T {
    this.calls.push(name);
    this.operation += 1;
    if (this.operation === this.failureAt && !this.failureAfter) throw new Error('simulated interrupted storage I/O');
    const result = action();
    if (this.operation === this.failureAt && this.failureAfter) throw new Error('simulated lost storage acknowledgement');
    return result;
  }

  async get(keys: readonly string[]): Promise<Record<string, unknown>> {
    return this.io('get', () => Object.fromEntries(keys.filter(key => key in this.data).map(key => [key, structuredClone(this.data[key])])));
  }

  async set(data: Record<string, unknown>): Promise<void> {
    this.io('set', () => Object.assign(this.data, structuredClone(data)));
  }

  async remove(keys: string | readonly string[]): Promise<void> {
    this.io('remove', () => {
      for (const key of typeof keys === 'string' ? [keys] : keys) delete this.data[key];
    });
  }
}

function sampleSource(): Record<string, unknown> {
  return {
    storageSchemaVersion: 1,
    compactMode: true,
    accountSettings: { version: 1, profiles: { primary: { theme: 'dark' } } },
    profiles: [{ id: 'primary', settings: { playlistId: 'WL' } }],
    cachedVideos: [{ id: 'video-1' }],
    remoteConfig: { etag: 'keep' },
    sessionInfo: { sessionIndex: 2 },
  };
}

describe('generic storage migration runner', () => {
  it('leaves a store at its target version untouched', async () => {
    const store = new MemoryStore({ storageSchemaVersion: 3, unrelated: { keep: true } });
    const original = structuredClone(store.data);
    await runStorageMigrations(store, [preferenceStep, densityStep], 3, 3);
    expect(store.data).toEqual(original);
    expect(store.calls).toEqual([]);
  });

  it('changes only a small preference and preserves account, profile, cache and session data', async () => {
    const store = new MemoryStore(sampleSource());
    await runStorageMigrations(store, [preferenceStep, densityStep], 1, 2);
    expect(store.data).toMatchObject({ storageSchemaVersion: 2, compact: true });
    expect(store.data).not.toHaveProperty('compactMode');
    expect(store.data.accountSettings).toEqual(sampleSource().accountSettings);
    expect(store.data.profiles).toEqual(sampleSource().profiles);
    expect(store.data.cachedVideos).toEqual(sampleSource().cachedVideos);
    expect(store.data.remoteConfig).toEqual(sampleSource().remoteConfig);
    expect(store.data.sessionInfo).toEqual(sampleSource().sessionInfo);
    expect(store.data.storageMigration).toBeUndefined();
  });

  it('clears only the explicitly incompatible cache key and retains account data', async () => {
    const source: Record<string, unknown> = { ...sampleSource(), cachedFeed: { oldFormat: true } };
    const store = new MemoryStore(source);
    await runStorageMigrations(store, [cacheStep], 1, 2);
    expect(store.data).toMatchObject({ storageSchemaVersion: 2, cache: { entries: [], generation: 0 } });
    expect(store.data).not.toHaveProperty('cachedFeed');
    for (const key of ['accountSettings', 'profiles', 'cachedVideos', 'remoteConfig', 'sessionInfo'] as const) {
      expect(store.data[key]).toEqual(source[key]);
    }
  });

  it('repairs only the explicitly known synthetic 0/1 account flag and preserves account choices', async () => {
    const source: Record<string, unknown> = {
      storageSchemaVersion: 1,
      accountSettings: {
        version: 1,
        profiles: {
          'yt:primary-account-id': {
            name: 'Personal',
            settings: { enabled: 1, displayMode: 'mixed', playlistId: 'PL-personal', filterWatched: true },
          },
          'yt:work-account-id': {
            name: 'Work',
            settings: { enabled: 0, displayMode: 'full-feed', playlistId: 'PL-work', horizontalTopRow: true },
          },
        },
      },
      sessionInfo: { sessionIndex: 1, dataSyncId: 'work-account-id' },
      cachedVideos: [{ id: 'cached-video' }],
      innertube_context_cache: { opaque: ['leave', 'intact'] },
      remoteConfig: { etag: 'keep' },
    };
    expect(v.safeParse(AccountSettingsSchema, source.accountSettings).success).toBe(false);
    const store = new MemoryStore(source);

    await runStorageMigrations(store, [repairSyntheticEnabledFlagStep], 1, 2);

    expect(store.data.storageSchemaVersion).toBe(2);
    expect(store.data.accountSettings).toMatchObject({
      version: 1,
      profiles: {
        'yt:primary-account-id': {
          name: 'Personal',
          settings: { enabled: true, displayMode: 'mixed', playlistId: 'PL-personal', filterWatched: true },
        },
        'yt:work-account-id': {
          name: 'Work',
          settings: { enabled: false, displayMode: 'full-feed', playlistId: 'PL-work', horizontalTopRow: true },
        },
      },
    });
    const repairedAccountSettings = v.parse(AccountSettingsSchema, store.data.accountSettings);
    expect(Object.keys(repairedAccountSettings.profiles)).toEqual(['yt:primary-account-id', 'yt:work-account-id']);
    expect(store.data.sessionInfo).toEqual(source.sessionInfo);
    expect(store.data.cachedVideos).toEqual(source.cachedVideos);
    expect(store.data.innertube_context_cache).toEqual(source.innertube_context_cache);
    expect(store.data.remoteConfig).toEqual(source.remoteConfig);
    expect(store.data.storageMigration).toBeUndefined();
  });

  it('rejects unexpected corruption outside the synthetic historical schema without writes', async () => {
    const initial: Record<string, unknown> = {
      storageSchemaVersion: 1,
      accountSettings: {
        version: 1,
        profiles: { 'yt:primary-account-id': { settings: { enabled: 2, displayMode: 'mixed' } } },
      },
      cachedVideos: [{ id: 'preserve' }],
    };
    const store = new MemoryStore(initial);
    const before = structuredClone(store.data);

    await expect(runStorageMigrations(store, [repairSyntheticEnabledFlagStep], 1, 2))
      .rejects.toBeInstanceOf(StorageAccessError);

    expect(store.data).toEqual(before);
    expect(store.calls.filter(call => call !== 'get')).toEqual([]);
  });

  it('runs a contiguous two-step chain', async () => {
    const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true, theme: 'dark', keep: 7 });
    await runStorageMigrations(store, [preferenceStep, densityStep], 1, 3);
    expect(store.data).toMatchObject({ storageSchemaVersion: 3, theme: 'dark', compact: true, density: 'comfortable', keep: 7 });
    expect(store.data).not.toHaveProperty('compactMode');
    expect(store.data.storageMigration).toBeUndefined();
  });

  it.each([false, true])('replays its journal after a partial replacement write (after=%s)', async failAfter => {
    const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true, accountSettings: { preserve: true } });
    // The first operations read source and persist the journal; then fail at replacement.
    store.failureAt = 3;
    store.failureAfter = failAfter;
    await expect(runStorageMigrations(store, [preferenceStep], 1, 2)).rejects.toThrow();
    expect(store.data.storageMigration).toBeDefined();
    store.failureAt = undefined;
    await runStorageMigrations(store, [preferenceStep], 1, 2, store.data.storageMigration);
    expect(store.data).toMatchObject({ storageSchemaVersion: 2, compact: true, accountSettings: { preserve: true } });
    expect(store.data).not.toHaveProperty('compactMode');
    expect(store.data.storageMigration).toBeUndefined();
  });

  it.each([false, true])('recovers after each storage I/O boundary (failure after=%s)', async failAfter => {
    const baseline = new MemoryStore({ storageSchemaVersion: 1, compactMode: true });
    await runStorageMigrations(baseline, [preferenceStep], 1, 2);
    const total = baseline.calls.length;
    expect(total).toBeGreaterThan(4);
    for (let fault = 1; fault <= total; fault += 1) {
      const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true });
      store.failureAt = fault;
      store.failureAfter = failAfter;
      await expect(runStorageMigrations(store, [preferenceStep], 1, 2)).rejects.toThrow();
      store.failureAt = undefined;
      const pending = store.data.storageMigration;
      const version = typeof store.data.storageSchemaVersion === 'number' ? store.data.storageSchemaVersion : 1;
      await runStorageMigrations(store, [preferenceStep], version, 2, pending);
      expect(store.data.storageSchemaVersion).toBe(2);
      expect(store.data.storageMigration).toBeUndefined();
      expect(store.data.compact).toBe(true);
    }
  });

  it('verifies a committed destination and only cleans up its journal on resume', async () => {
    const journal: Journal = { journalFormatVersion: 1, fromVersion: 1, toVersion: 2, data: { theme: 'dark', compact: true } };
    const store = new MemoryStore({ storageSchemaVersion: 2, theme: 'dark', compact: true, storageMigration: journal, cache: ['must stay'] });
    await runStorageMigrations(store, [preferenceStep], 2, 2, journal);
    expect(store.calls).toEqual(['get', 'remove']);
    expect(store.data.cache).toEqual(['must stay']);
    expect(store.data.storageMigration).toBeUndefined();
  });

  it('does not reapply a migration when journal cleanup fails after the marker commit', async () => {
    const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true });
    store.failureAt = 7;
    await expect(runStorageMigrations(store, [preferenceStep], 1, 2)).rejects.toThrow();
    const applied = structuredClone(store.data);
    store.failureAt = undefined;
    const pending = store.data.storageMigration;
    await runStorageMigrations(store, [preferenceStep], 2, 2, pending);
    expect(store.data.compact).toBe(applied.compact);
    expect(store.data.storageSchemaVersion).toBe(2);
    expect(store.data.storageMigration).toBeUndefined();
  });

  it.each([
    { label: 'invalid journal shape', version: 1, pending: { journalFormatVersion: 2 } },
    { label: 'version mismatch', version: 3, pending: { journalFormatVersion: 1, fromVersion: 1, toVersion: 2, data: { theme: 'dark', compact: true } } },
    { label: 'future stored version', version: 4, pending: undefined },
  ])('blocks $label without destructive writes', async ({ version, pending }) => {
    const initial: Record<string, unknown> = { storageSchemaVersion: version, compactMode: true, accountSettings: { preserve: true } };
    if (pending !== undefined) initial.storageMigration = pending;
    const store = new MemoryStore(initial);
    const before = structuredClone(store.data);
    await expect(runStorageMigrations(store, [preferenceStep], version, 3, pending)).rejects.toBeInstanceOf(StorageAccessError);
    expect(store.data).toEqual(before);
    expect(store.calls.filter(call => call !== 'get')).toEqual([]);
  });

  it('blocks malformed steps before changing the store', async () => {
    const malformed: StorageMigrationStep = { ...preferenceStep, fromVersion: 1, toVersion: 3, readKeys: ['storageSchemaVersion'] };
    const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true });
    const before = structuredClone(store.data);
    await expect(runStorageMigrations(store, [malformed], 1, 3)).rejects.toThrow();
    expect(store.data).toEqual(before);
    expect(store.calls.filter(call => call !== 'get')).toEqual([]);
  });

  it('rejects reserved metadata keys and overlapping set/remove plans', async () => {
    const reserved: StorageMigrationStep = {
      ...preferenceStep,
      prepare: () => ({ storageSchemaVersion: 2 }),
      parse: data => v.parse(v.record(v.string(), v.unknown()), data),
    };
    const overlapping: StorageMigrationStep = { ...preferenceStep, removeKeys: ['compact'] };
    for (const step of [reserved, overlapping]) {
      const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true });
      const before = structuredClone(store.data);
      await expect(runStorageMigrations(store, [step], 1, 2)).rejects.toThrow();
      expect(store.data).toEqual(before);
      expect(store.calls.filter(call => call !== 'get')).toEqual([]);
    }
  });

  it('keeps source data intact when preparation or destination validation fails', async () => {
    const invalid: StorageMigrationStep = { ...preferenceStep, prepare: () => ({ theme: 'ultraviolet', compact: true }) };
    const store = new MemoryStore({ storageSchemaVersion: 1, compactMode: true, accountSettings: { keep: true } });
    const before = structuredClone(store.data);
    await expect(runStorageMigrations(store, [invalid], 1, 2)).rejects.toThrow();
    expect(store.data).toEqual(before);
    expect(store.calls.filter(call => call !== 'get')).toEqual([]);
  });

  it('refuses a journal whose data differs from the verified destination', async () => {
    const journal: Journal = { journalFormatVersion: 1, fromVersion: 1, toVersion: 2, data: { theme: 'dark', compact: true } };
    const store = new MemoryStore({ storageSchemaVersion: 2, theme: 'light', compact: false, storageMigration: journal });
    const before = structuredClone(store.data);
    await expect(runStorageMigrations(store, [preferenceStep], 2, 2, journal)).rejects.toThrow();
    expect(store.data).toEqual(before);
    expect(store.calls.filter(call => call !== 'get')).toEqual([]);
  });
});
