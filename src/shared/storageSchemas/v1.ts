/** Frozen storage version 1 contracts. Future incompatible changes get a new module. */
import * as v from 'valibot';

export const DEFAULT_PLAYLIST_ID = 'WL';

export const AppSettingsSchema = v.object({
  enabled: v.optional(v.boolean(), true),
  syncInterval: v.optional(v.pipe(v.string(), v.regex(/^\d+$/)), '30'),
  fullSyncInterval: v.optional(v.pipe(v.string(), v.regex(/^\d+$/)), '1440'),
  maxVideos: v.optional(v.pipe(v.number(), v.minValue(20), v.maxValue(5000)), 500),
  displayMode: v.optional(v.picklist(['first-row', 'mixed', 'first-row-and-mixed', 'full-feed']), 'first-row'),
  previousDisplayMode: v.optional(v.picklist(['first-row', 'mixed', 'first-row-and-mixed']), 'first-row'),
  horizontalTopRow: v.optional(v.boolean(), false),
  scrollTopRowWithWheel: v.optional(v.boolean(), true),
  showNotifications: v.optional(v.boolean(), true),
  videoOrder: v.optional(v.picklist(['default', 'shuffle']), 'default'),
  filterAds: v.optional(v.boolean(), false),
  filterWatched: v.optional(v.boolean(), false),
  filterWatchedThreshold: v.optional(v.pipe(v.number(), v.minValue(1), v.maxValue(100)), 80),
  playlistId: v.optional(
    v.pipe(
      v.string(),
      v.transform((val) => val.trim() || DEFAULT_PLAYLIST_ID)
    ),
    DEFAULT_PLAYLIST_ID
  ),
});

export type AppSettings = v.InferOutput<typeof AppSettingsSchema>;
export type DisplayMode = AppSettings['displayMode'];
export type VideoOrder = AppSettings['videoOrder'];

export const DEFAULT_SETTINGS: AppSettings = v.parse(AppSettingsSchema, {});

/** Opaque YouTube storage namespace; the delimiter is not part of our contract. */
export const DataSyncIdSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(256),
  v.check((value) => value.trim().length > 0, 'Account identifier must not be blank'),
);

export const AccountSettingsSchema = v.object({
  version: v.literal(1),
  profiles: v.record(
    v.pipe(
      v.string(),
      v.startsWith('yt:'),
      v.minLength(4),
      v.maxLength(259),
      v.check((key) => key.slice(3).trim().length > 0, 'Account key must contain an identifier'),
    ),
    v.object({ settings: AppSettingsSchema, name: v.optional(v.pipe(v.string(), v.maxLength(100))) }),
  ),
});

export type AccountSettings = v.InferOutput<typeof AccountSettingsSchema>;

const NullishSessionIndexSchema = v.nullish(
  v.pipe(
    v.union([v.string(), v.number(), v.null()]),
    v.transform((val) => (val === null || val === '' ? null : Number(val))),
    v.check((index) => index === null || (Number.isSafeInteger(index) && index >= 0), 'Invalid account index'),
  )
);

export const SessionInfoSchema = v.object({
  /**
   * Represents the YouTube authentication and onboarding state:
   * - `undefined`: Uninitialized (extension installed, YouTube tab not yet opened/refreshed).
   * - `null`: Evaluated anonymous (YouTube page visited, but user is logged out / guest).
   * - `number`: Authenticated account index (e.g. 0, 1).
   */
  sessionIndex: NullishSessionIndexSchema,
  delegatedSessionId: v.optional(v.string()),
  dataSyncId: v.optional(DataSyncIdSchema),
  accountName: v.optional(v.pipe(v.string(), v.maxLength(100))),
});

export type SessionInfo = v.InferOutput<typeof SessionInfoSchema>;

