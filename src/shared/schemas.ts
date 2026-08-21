/** Runtime schemas for untrusted extension boundary data. */

import * as v from 'valibot';

export const AppSettingsSchema = v.object({
  enabled: v.optional(v.boolean(), true),
  syncInterval: v.optional(v.pipe(v.string(), v.regex(/^\d+$/)), '30'),
  fullSyncInterval: v.optional(v.pipe(v.string(), v.regex(/^\d+$/)), '1440'),
  maxVideos: v.optional(v.pipe(v.number(), v.minValue(20), v.maxValue(5000)), 500),
  displayMode: v.optional(v.picklist(['first-row', 'mixed', 'first-row-and-mixed', 'full-feed']), 'first-row'),
  videoOrder: v.optional(v.picklist(['default', 'shuffle']), 'default'),
  filterAds: v.optional(v.boolean(), false),
  filterWatched: v.optional(v.boolean(), false),
  filterWatchedThreshold: v.optional(v.pipe(v.number(), v.minValue(1), v.maxValue(100)), 80),
  playlistId: v.optional(v.string(), 'WL'),
});

export type AppSettings = v.InferOutput<typeof AppSettingsSchema>;
export type DisplayMode = AppSettings['displayMode'];
export type VideoOrder = AppSettings['videoOrder'];

export const DEFAULT_SETTINGS: AppSettings = v.parse(AppSettingsSchema, {});

const OptionalSessionIndexSchema = v.optional(
  v.pipe(
    v.union([v.string(), v.number()]),
    v.transform((val) => (val === '' ? undefined : Number(val)))
  )
);

export const SessionInfoSchema = v.object({
  sessionIndex: OptionalSessionIndexSchema,
  delegatedSessionId: v.optional(v.string()),
});

export type SessionInfo = v.InferOutput<typeof SessionInfoSchema>;

export const SyncProgressSchema = v.object({
  type: v.picklist(['quick', 'full']),
  phase: v.picklist(['fetching', 'saving']),
  fetched: v.number(),
  total: v.number(),
  page: v.number(),
  startedAt: v.number(),
});

export const SyncMetaSchema = v.object({
  lastQuickSyncTime: v.optional(v.number()),
  lastFullSyncTime: v.optional(v.number()),
  cachedVideoCount: v.number(),
  fullSyncFailureCount: v.optional(v.number()),
});

export const SyncResultSchema = v.union([
  v.object({ ok: v.literal(true), syncType: v.literal('quick'), freshCount: v.number(), totalCached: v.number() }),
  v.object({ ok: v.literal(true), syncType: v.literal('full'), videoCount: v.number() }),
  v.object({ ok: v.literal(false), syncType: v.picklist(['quick', 'full']), error: v.string() })
]);

const _LogEntrySchema = v.object({
  timestamp: v.string(),
  level: v.picklist(['debug', 'info', 'warn', 'error']),
  context: v.string(),
  message: v.string(),
  count: v.optional(v.number()),
  data: v.optional(v.unknown()),
});

export type LogEntry = v.InferOutput<typeof _LogEntrySchema>;

/** Internal message contract for chrome.runtime.sendMessage. */
export const ExtensionMessageSchema = v.variant('type', [
  v.object({ type: v.literal('MANUAL_SYNC') }),
  v.object({ type: v.literal('FULL_SYNC') }),
  v.object({ type: v.literal('OPPORTUNISTIC_SYNC') }),
  v.object({ type: v.literal('REPORT_SESSION'), payload: SessionInfoSchema }),
  v.object({ type: v.literal('APPEND_LOG'), payload: _LogEntrySchema }),
]);

/**
 * Compares two session objects for semantic equality with strict normalization.
 * Handles numeric vs string session indices and trimmed brand account IDs.
 */
export function isSameSession(
  a: SessionInfo | null | undefined,
  b: SessionInfo | null | undefined,
): boolean {
  const aParsed = a ? v.safeParse(SessionInfoSchema, a) : null;
  const bParsed = b ? v.safeParse(SessionInfoSchema, b) : null;
  const aData = aParsed?.success ? aParsed.output : undefined;
  const bData = bParsed?.success ? bParsed.output : undefined;

  const aIndex = aData?.sessionIndex;
  const bIndex = bData?.sessionIndex;
  const aDelegated = aData?.delegatedSessionId?.trim() || undefined;
  const bDelegated = bData?.delegatedSessionId?.trim() || undefined;

  return aIndex === bIndex && aDelegated === bDelegated;
}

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
