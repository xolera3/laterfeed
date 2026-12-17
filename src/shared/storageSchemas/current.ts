/**
 * Active storage contracts for the current schema version (v1).
 *
 * When a future release requires a breaking migration (e.g. 1 -> 2), freeze a
 * dedicated historical copy in `storageSchemas/v1.ts` for that migration step
 * only; never share a frozen historical file with active runtime schemas.
 */
import * as v from 'valibot';
import { logger } from '../logger';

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
      v.transform((val) => val.trim() || DEFAULT_PLAYLIST_ID),
    ),
    DEFAULT_PLAYLIST_ID,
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
      v.maxLength(256),
    ),
    '',
  ),
  archivePlaylistTitle: v.optional(
    v.pipe(
      v.string(),
      v.transform((val) => val.trim().slice(0, 200)),
    ),
    '',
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

const AccountKeySchema = v.pipe(
  v.string(),
  v.startsWith('yt:'),
  v.minLength(4),
  v.maxLength(259),
  v.check((key) => key.slice(3).trim().length > 0, 'Account key must contain an identifier'),
);

const ProfileNameSchema = v.pipe(v.string(), v.maxLength(100));

export const AccountSettingsSchema = v.object({
  version: v.literal(1),
  profiles: v.record(
    AccountKeySchema,
    v.object({ settings: AppSettingsSchema, name: v.optional(ProfileNameSchema) }),
  ),
});

export type AccountSettings = v.InferOutput<typeof AccountSettingsSchema>;

const NullishSessionIndexSchema = v.nullish(
  v.pipe(
    v.union([v.string(), v.number(), v.null()]),
    v.transform((val) => (val === null || val === '' ? null : Number(val))),
    v.check((index) => index === null || (Number.isSafeInteger(index) && index >= 0), 'Invalid account index'),
  ),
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
  accountName: v.optional(ProfileNameSchema),
});

export type SessionInfo = v.InferOutput<typeof SessionInfoSchema>;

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

/** Profile-specific cache keys (additive keys under storage schema version 1). */
const PROFILE_VIDEOS_PREFIX = 'cachedVideos:yt:';
const PROFILE_SYNC_META_PREFIX = 'syncMeta:yt:';

export type ProfileVideosKey = `${typeof PROFILE_VIDEOS_PREFIX}${string}`;
export type ProfileSyncMetaKey = `${typeof PROFILE_SYNC_META_PREFIX}${string}`;

export function profileVideosKey(dataSyncId: string): ProfileVideosKey {
  return `${PROFILE_VIDEOS_PREFIX}${dataSyncId}`;
}

export function profileSyncMetaKey(dataSyncId: string): ProfileSyncMetaKey {
  return `${PROFILE_SYNC_META_PREFIX}${dataSyncId}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const PlainRecordSchema = v.custom<Record<string, unknown>>(isPlainRecord, 'Expected a plain object');

/**
 * Normalizes a persisted settings object with per-field fallback so an unknown
 * future enum/range value (e.g. after a store rollback) degrades only that
 * field to its default instead of blocking the entire extension.
 *
 * Structural root corruption (non-object input) still fails with ValiError.
 */
export function parsePersistedAppSettings(input: unknown, warnOnFallback = true): AppSettings {
  const raw = v.parse(PlainRecordSchema, input);
  const normalized: Record<string, unknown> = {};
  const fallbackFields: string[] = [];

  for (const [key, fieldSchema] of Object.entries(AppSettingsSchema.entries)) {
    const fieldValue = raw[key];
    const parsed = v.safeParse(fieldSchema, fieldValue);
    if (parsed.success) {
      normalized[key] = parsed.output;
    } else {
      normalized[key] = DEFAULT_SETTINGS[key as keyof AppSettings];
      fallbackFields.push(key);
    }
  }

  if (warnOnFallback && fallbackFields.length > 0) {
    logger.warn(`Invalid or unsupported persisted settings fields defaulted: ${fallbackFields.join(', ')}`);
  }

  return normalized as AppSettings;
}

const AccountSettingsRootSchema = v.object({
  version: v.literal(1),
  profiles: PlainRecordSchema,
});

const PersistedProfileRootSchema = v.object({
  settings: PlainRecordSchema,
  name: v.optional(v.unknown()),
});

/**
 * Normalizes persisted per-account settings while preserving structural checks
 * on the root envelope (`version: 1`, `profiles` map, valid `yt:` keys, object
 * `settings`). Individual invalid setting fields or profile display names fall
 * back safely with a warning instead of bricking all profiles.
 */
export function parsePersistedAccountSettings(input: unknown, warnOnFallback = true): AccountSettings {
  const root = v.parse(AccountSettingsRootSchema, input);
  const profiles: AccountSettings['profiles'] = {};

  for (const [rawKey, rawProfile] of Object.entries(root.profiles)) {
    const key = v.parse(AccountKeySchema, rawKey);
    const profile = v.parse(PersistedProfileRootSchema, rawProfile);
    const settings = parsePersistedAppSettings(profile.settings, warnOnFallback);

    let name: string | undefined;
    if (profile.name !== undefined) {
      const parsedName = v.safeParse(ProfileNameSchema, profile.name);
      if (parsedName.success) {
        name = parsedName.output;
      } else if (warnOnFallback) {
        logger.warn('Invalid persisted profile display name omitted.');
      }
    }

    profiles[key] = name === undefined ? { settings } : { settings, name };
  }

  return { version: 1, profiles };
}
