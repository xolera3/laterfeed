import * as v from 'valibot';
import { AccountSettingsSchema, AppSettingsSchema, DEFAULT_SETTINGS } from '../../../shared/schemas';
import { accountSettingsKey } from '../../../shared/storage';
import { logger } from '../../../shared/logger';
import type { SyncMeta } from '../../../shared/types';
import { resetPaidAccountSettings } from '../../../shared/plusSettings';

// Development-only state has no migration promise; production storage is untouched.
export const PREVIEW_STORAGE_KEY = 'laterfeed.plus-ui-preview.v2';
export const PREVIEW_ACCOUNTS = [
  { id: 'preview-personal', name: 'Personal' },
  { id: 'preview-work', name: 'Work' },
] as const;
const PREVIEW_PLAYLIST_ID = 'PL_PREVIEW_LIBRARY';
const PREVIEW_PAID_SYNC_LIMIT = 2000;
const PREVIEW_CACHED_COUNT = 1200;

const PendingChangeSchema = v.variant('key', [
  v.object({ key: v.literal('displayMode'), value: v.literal('full-feed'), previous: AppSettingsSchema.entries.displayMode }),
  v.object({ key: v.literal('playlistId'), value: v.string(), previous: v.string() }),
  v.object({ key: v.literal('maxVideos'), value: AppSettingsSchema.entries.maxVideos, previous: v.number() }),
]);

// Preview needs metadata for the real SyncStatusBar, never actual YouTube data.
const PreviewSyncMetaSchema = v.object({
  cachedVideoCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  syncedPlaylistId: v.string(),
  syncedPlaylistTitle: v.optional(v.string()),
}) satisfies v.GenericSchema<SyncMeta>;

const PreviewStateSchema = v.pipe(v.object({
  accountSettings: AccountSettingsSchema,
  selectedAccountId: v.picklist(PREVIEW_ACCOUNTS.map(account => account.id)),
  syncMeta: PreviewSyncMetaSchema,
  access: v.picklist(['free', 'purchased', 'trial']),
  pending: v.nullable(v.object({ accountId: v.string(), change: PendingChangeSchema })),
  feature: v.nullable(v.picklist(['displayMode', 'playlistId', 'maxVideos'])),
  phase: v.picklist(['offer', 'checkout', 'restore', 'complete', 'unavailable', 'not-found', 'ended']),
}), v.check(state => PREVIEW_ACCOUNTS.every(account =>
  Object.hasOwn(state.accountSettings.profiles, accountSettingsKey(account.id))), 'Missing preview profile'));

export type PendingPlusChange = v.InferOutput<typeof PendingChangeSchema>;
export type PlusPreviewState = v.InferOutput<typeof PreviewStateSchema>;

export function createPreviewState(access: PlusPreviewState['access'] = 'free'): PlusPreviewState {
  const settings = access === 'free' ? { ...DEFAULT_SETTINGS } : {
    ...DEFAULT_SETTINGS, displayMode: 'full-feed' as const,
    playlistId: PREVIEW_PLAYLIST_ID, maxVideos: PREVIEW_PAID_SYNC_LIMIT,
  };
  return {
    accountSettings: {
      version: 1,
      profiles: Object.fromEntries(PREVIEW_ACCOUNTS.map(account => [
        accountSettingsKey(account.id), { name: account.name, settings: { ...settings } },
      ])),
    },
    selectedAccountId: PREVIEW_ACCOUNTS[0].id,
    syncMeta: { cachedVideoCount: PREVIEW_CACHED_COUNT, syncedPlaylistId: settings.playlistId },
    access, pending: null, feature: null, phase: 'offer',
  };
}

export function downgradePreviewState(state: PlusPreviewState): PlusPreviewState {
  return {
    ...state, accountSettings: resetPaidAccountSettings(state.accountSettings),
    access: 'free', pending: null, feature: null, phase: 'ended',
  };
}

/** Preview data is isolated from extension storage and parsed as a long-lived config. */
export function readPreviewState(): PlusPreviewState {
  try {
    const raw = localStorage.getItem(PREVIEW_STORAGE_KEY);
    return raw ? v.parse(PreviewStateSchema, JSON.parse(raw)) : createPreviewState();
  } catch (error) {
    logger.error('Failed to read Plus UI preview state', error);
    return createPreviewState();
  }
}

export function writePreviewState(state: PlusPreviewState): boolean {
  try {
    localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(v.parse(PreviewStateSchema, state)));
    return true;
  } catch (error) {
    logger.error('Failed to save Plus UI preview state', error);
    return false;
  }
}
