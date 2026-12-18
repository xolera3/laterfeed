/** Runtime schemas for untrusted extension boundary data. */

import * as v from 'valibot';
import { LaterFeedAccountMessageSchema } from './laterfeedMessages';
import { AppendSupportLogSchema, SupportControlSchema } from './supportDiagnostics';
import { LogEntrySchema } from './logContracts';
import { AnnouncementIdSchema } from './announcement';
export { LogEntrySchema } from './logContracts';
export type { LogEntry } from './logContracts';

import { AppSettingsSchema, DataSyncIdSchema, DEFAULT_PLAYLIST_ID, SessionInfoSchema } from './storageSchemas/current';
export {
  DEFAULT_PLAYLIST_ID, DEFAULT_SETTINGS, AppSettingsSchema, DataSyncIdSchema,
  AccountSettingsSchema, SessionInfoSchema,
  parsePersistedAppSettings, parsePersistedAccountSettings,
} from './storageSchemas/current';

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

const VideoIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const PlaylistIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(256));
export type { AppSettings, DisplayMode, VideoOrder, AccountSettings, SessionInfo } from './storageSchemas/current';

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

export const RemoteConfigSchema = v.object({
  innertube: v.object({
    clientVersion: v.nullable(v.pipe(
      v.string(),
      v.trim(),
      v.minLength(1),
      v.maxLength(64),
      v.check(value => !hasControlChar(value), 'Control characters are not allowed'),
    )),
  }),
});

export const SearchPanelVisibilitySchema = v.object({ visible: v.boolean() });

/** Internal message contract for chrome.runtime.sendMessage. */
export const ExtensionMessageSchema = v.variant('type', [
  ...LaterFeedAccountMessageSchema.options,
  AppendSupportLogSchema,
  SupportControlSchema,
  v.object({ type: v.literal('GET_STORAGE_STATUS') }),
  v.object({ type: v.literal('RETRY_STORAGE_INITIALIZATION') }),
  v.object({ type: v.literal('RESET_STORAGE_DATA') }),
  v.object({ type: v.literal('DISMISS_ANNOUNCEMENT'), id: AnnouncementIdSchema }),
  v.object({ type: v.literal('SET_SEARCH_PANEL_VISIBILITY'), payload: SearchPanelVisibilitySchema }),
  v.object({ type: v.literal('MANUAL_SYNC'), dataSyncId: v.optional(DataSyncIdSchema), runId: v.optional(v.pipe(v.string(), v.uuid())) }),
  v.object({ type: v.literal('FULL_SYNC'), dataSyncId: v.optional(DataSyncIdSchema), runId: v.optional(v.pipe(v.string(), v.uuid())) }),
  v.object({ type: v.literal('CANCEL_SYNC'), dataSyncId: DataSyncIdSchema, runId: v.pipe(v.string(), v.uuid()) }),
  v.object({ type: v.literal('OPPORTUNISTIC_SYNC'), dataSyncId: v.optional(DataSyncIdSchema) }),
  v.object({ type: v.literal('REPORT_SESSION'), payload: SessionInfoSchema }),
  v.object({ type: v.literal('SAVE_ACCOUNT_SETTINGS'), dataSyncId: DataSyncIdSchema, settings: AppSettingsSchema, syncChangedPlaylist: v.optional(v.literal(true)) }),
  v.object({
    type: v.literal('REMOVE_CACHED_VIDEO'),
    videoId: VideoIdSchema,
    dataSyncId: DataSyncIdSchema,
    playlistId: PlaylistIdSchema,
  }),
  v.object({
    type: v.literal('MOVE_PLAYLIST_VIDEO'),
    videoId: VideoIdSchema,
    dataSyncId: DataSyncIdSchema,
    playlistId: PlaylistIdSchema,
  }),
  v.object({
    type: v.literal('VERIFY_ARCHIVE_PLAYLIST'),
    dataSyncId: DataSyncIdSchema,
    playlistId: PlaylistIdSchema,
  }),
  v.object({
    type: v.literal('FETCH_USER_PLAYLISTS'),
    dataSyncId: DataSyncIdSchema,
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
