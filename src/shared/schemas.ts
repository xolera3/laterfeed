/** Runtime schemas for untrusted extension boundary data. */

import * as v from 'valibot';
import { LaterFeedAccountMessageSchema } from './laterfeedMessages';
import { AppendSupportLogSchema, SupportControlSchema } from './supportDiagnostics';
import { LogEntrySchema } from './logContracts';
import { AnnouncementIdSchema } from './announcement';
export { LogEntrySchema } from './logContracts';
export type { LogEntry } from './logContracts';

import { AppSettingsSchema, DataSyncIdSchema, SessionInfoSchema } from './storageSchemas/v1';
export {
  DEFAULT_PLAYLIST_ID, DEFAULT_SETTINGS, AppSettingsSchema, DataSyncIdSchema,
  AccountSettingsSchema, SessionInfoSchema,
} from './storageSchemas/v1';
export type { AppSettings, DisplayMode, VideoOrder, AccountSettings, SessionInfo } from './storageSchemas/v1';

export const RemoteConfigSchema = v.looseObject({
  innertube: v.looseObject({
    clientVersion: v.pipe(v.string(), v.trim(), v.minLength(1)),
  }),
});

/** Internal message contract for chrome.runtime.sendMessage. */
export const ExtensionMessageSchema = v.variant('type', [
  ...LaterFeedAccountMessageSchema.options,
  AppendSupportLogSchema,
  SupportControlSchema,
  v.object({ type: v.literal('GET_STORAGE_STATUS') }),
  v.object({ type: v.literal('RETRY_STORAGE_INITIALIZATION') }),
  v.object({ type: v.literal('DISMISS_ANNOUNCEMENT'), id: AnnouncementIdSchema }),
  v.object({ type: v.literal('MANUAL_SYNC'), dataSyncId: v.optional(DataSyncIdSchema), runId: v.optional(v.pipe(v.string(), v.uuid())) }),
  v.object({ type: v.literal('FULL_SYNC'), dataSyncId: v.optional(DataSyncIdSchema), runId: v.optional(v.pipe(v.string(), v.uuid())) }),
  v.object({ type: v.literal('CANCEL_SYNC'), dataSyncId: DataSyncIdSchema, runId: v.pipe(v.string(), v.uuid()) }),
  v.object({ type: v.literal('OPPORTUNISTIC_SYNC'), dataSyncId: v.optional(DataSyncIdSchema) }),
  v.object({ type: v.literal('REPORT_SESSION'), payload: SessionInfoSchema }),
  v.object({ type: v.literal('SAVE_ACCOUNT_SETTINGS'), dataSyncId: DataSyncIdSchema, settings: AppSettingsSchema, syncChangedPlaylist: v.optional(v.literal(true)) }),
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
