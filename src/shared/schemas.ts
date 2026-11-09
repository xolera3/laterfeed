/** Runtime schemas for untrusted extension boundary data. */

import * as v from 'valibot';

import { AppSettingsSchema, DataSyncIdSchema, SessionInfoSchema } from './storageSchemas/v1';
export {
  DEFAULT_PLAYLIST_ID, DEFAULT_SETTINGS, AppSettingsSchema, DataSyncIdSchema,
  AccountSettingsSchema, SessionInfoSchema,
} from './storageSchemas/v1';
export type { AppSettings, DisplayMode, VideoOrder, AccountSettings, SessionInfo } from './storageSchemas/v1';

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
  v.object({ type: v.literal('LATERFEED_AUTH_STATE') }),
  v.object({ type: v.literal('LATERFEED_SIGN_IN') }),
  v.object({ type: v.literal('LATERFEED_SIGN_OUT') }),
  v.object({ type: v.literal('LATERFEED_PLUS_REFRESH') }),
  v.object({ type: v.literal('LATERFEED_CHECKOUT') }),
  v.object({ type: v.literal('GET_STORAGE_STATUS') }),
  v.object({ type: v.literal('RETRY_STORAGE_INITIALIZATION') }),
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
