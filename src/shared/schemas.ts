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

const NullishSessionIndexSchema = v.nullish(
  v.pipe(
    v.union([v.string(), v.number(), v.null()]),
    v.transform((val) => (val === null || val === '' ? null : Number(val)))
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
});

export type SessionInfo = v.InferOutput<typeof SessionInfoSchema>;

const _LogEntrySchema = v.object({
  timestamp: v.string(),
  level: v.picklist(['debug', 'info', 'warn', 'error']),
  context: v.string(),
  message: v.string(),
  count: v.optional(v.number()),
  data: v.optional(v.unknown()),
});

export type LogEntry = v.InferOutput<typeof _LogEntrySchema>;

export const RemoteConfigSchema = v.looseObject({
  innertube: v.looseObject({
    clientVersion: v.pipe(v.string(), v.trim(), v.minLength(1)),
  }),
});

/** Internal message contract for chrome.runtime.sendMessage. */
export const ExtensionMessageSchema = v.variant('type', [
  v.object({ type: v.literal('MANUAL_SYNC') }),
  v.object({ type: v.literal('FULL_SYNC') }),
  v.object({ type: v.literal('OPPORTUNISTIC_SYNC') }),
  v.object({ type: v.literal('REPORT_SESSION'), payload: SessionInfoSchema }),
  v.object({ type: v.literal('APPEND_LOG'), payload: _LogEntrySchema }),
]);

/**
 * Validates data against a Valibot schema (Fast Path).
 * If validation fails and an `onInvalid` callback is provided, 
 * it safely parses and flattens the errors (Slow Path).
 * Acts as a TypeScript type guard to preserve narrowing.
 */
export function isSchemaValid<T extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  schema: T,
  data: unknown,
  onInvalid?: (errors: ReturnType<typeof v.flatten>) => void
): data is v.InferOutput<T> {
  if (v.is(schema, data)) return true;
  
  if (onInvalid) {
    const result = v.safeParse(schema, data);
    if (result.issues) {
      onInvalid(v.flatten(result.issues));
    }
  }
  return false;
}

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
  reflowOptions: v.optional(v.pipe(
    v.unknown(),
    v.check((value) => !Array.isArray(value)),
    v.looseObject({ minimumRowsOfVideosAtStart: v.optional(v.number()) }),
  )),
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
