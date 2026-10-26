/** Runtime schemas for untrusted extension boundary data. */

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
  /** Legacy global preferences are claimed by the first identified profile only. */
  unclaimedSettings: v.optional(AppSettingsSchema),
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

export const LOG_CONTEXT_MAX_LENGTH = 100;
export const LOG_MESSAGE_MAX_LENGTH = 2_000;

export const LogEntrySchema = v.object({
  timestamp: v.pipe(
    v.string(),
    v.maxLength(40),
    v.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/),
  ),
  level: v.picklist(['debug', 'info', 'warn', 'error']),
  context: v.pipe(v.string(), v.maxLength(LOG_CONTEXT_MAX_LENGTH)),
  message: v.pipe(v.string(), v.maxLength(LOG_MESSAGE_MAX_LENGTH)),
  count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1_000_000))),
});

export type LogEntry = v.InferOutput<typeof LogEntrySchema>;

export const RemoteConfigSchema = v.looseObject({
  innertube: v.looseObject({
    clientVersion: v.pipe(v.string(), v.trim(), v.minLength(1)),
  }),
});

/** Internal message contract for chrome.runtime.sendMessage. */
export const ExtensionMessageSchema = v.variant('type', [
  v.object({ type: v.literal('MANUAL_SYNC'), dataSyncId: v.optional(DataSyncIdSchema) }),
  v.object({ type: v.literal('FULL_SYNC'), dataSyncId: v.optional(DataSyncIdSchema) }),
  v.object({ type: v.literal('OPPORTUNISTIC_SYNC'), dataSyncId: v.optional(DataSyncIdSchema) }),
  v.object({ type: v.literal('REPORT_SESSION'), payload: SessionInfoSchema }),
  v.object({ type: v.literal('SAVE_ACCOUNT_SETTINGS'), dataSyncId: DataSyncIdSchema, settings: AppSettingsSchema }),
  v.object({
    type: v.literal('REMOVE_CACHED_VIDEO'),
    videoId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
    dataSyncId: DataSyncIdSchema,
    playlistId: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  }),
  v.object({ type: v.literal('APPEND_LOG'), payload: LogEntrySchema }),
]);

// -- Kevlar Payloads --
const YtContinuationActionPayloadSchema = v.looseObject({
  targetId: v.optional(v.string()),
  continuationItems: v.optional(v.array(v.unknown())),
  ytwlSyntheticFullFeed: v.optional(v.boolean()),
});

export const YtActionSchema = v.looseObject({
  appendContinuationItemsAction: v.optional(YtContinuationActionPayloadSchema),
  reloadContinuationItemsCommand: v.optional(YtContinuationActionPayloadSchema),
});

const YtRichGridSchema = v.looseObject({
  targetId: v.optional(v.string()),
  contents: v.optional(v.array(v.unknown())),
});

export const YtInitialPagePayloadSchema = v.looseObject({
  contents: v.optional(v.looseObject({
    twoColumnBrowseResultsRenderer: v.optional(v.looseObject({
      tabs: v.optional(v.array(v.looseObject({
        tabRenderer: v.optional(v.looseObject({
          content: v.optional(v.looseObject({
            richGridRenderer: v.optional(YtRichGridSchema)
          }))
        }))
      })))
    }))
  })),
  onResponseReceivedActions: v.optional(v.array(YtActionSchema))
});
