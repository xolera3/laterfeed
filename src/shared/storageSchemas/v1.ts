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
  archivePlaylistId: v.optional(
    v.pipe(
      v.string(),
      v.transform((val) => {
        const trimmed = val.trim();
        if (!trimmed) return '';
        const upper = trimmed.toUpperCase();
        if (upper === 'LL' || upper === 'LM') return '';
        return upper === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_ID : trimmed;
      }),
      v.maxLength(256)
    ),
    ''
  ),
  archivePlaylistTitle: v.optional(
    v.pipe(
      v.string(),
      v.transform((val) => val.trim().slice(0, 200))
    ),
    ''
  ),
});

export function isSystemLikedPlaylist(playlistId: string): boolean {
  const upper = playlistId.trim().toUpperCase();
  return upper === 'LL' || upper === 'LM';
}

export function canMoveBetweenPlaylists(sourcePlaylistId: string, archivePlaylistId: string): boolean {
  const source = sourcePlaylistId.trim();
  const target = archivePlaylistId.trim();
  if (!source || !target) return false;
  if (isSystemLikedPlaylist(source) || isSystemLikedPlaylist(target)) return false;
  if (source.toUpperCase() === DEFAULT_PLAYLIST_ID && target.toUpperCase() === DEFAULT_PLAYLIST_ID) return false;
  return source !== target;
}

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

/** Global video snapshot written by the released version-1 storage contract. */
export const CachedVideoSchema = v.looseObject({
  id: v.string(),
  title: v.string(),
  thumbnailUrl: v.string(),
  thumbnailWidth: v.optional(v.number()),
  thumbnailHeight: v.optional(v.number()),
  durationText: v.optional(v.string()),
  authorName: v.optional(v.string()),
  authorUrl: v.optional(v.string()),
  authorId: v.optional(v.string()),
  viewCountText: v.optional(v.string()),
  publishedTimeText: v.optional(v.string()),
  percentDurationWatched: v.optional(v.number()),
  setVideoId: v.optional(v.string()),
  badgeStyle: v.optional(v.string()),
});

export const SyncMetaSchema = v.looseObject({
  lastQuickSyncTime: v.optional(v.number()),
  lastFullSyncTime: v.optional(v.number()),
  cachedVideoCount: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  fullSyncFailureCount: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  syncedPlaylistId: v.pipe(v.string(), v.minLength(1)),
  syncedPlaylistTitle: v.optional(v.string()),
  syncedPlaylistEditable: v.optional(v.boolean()),
});

