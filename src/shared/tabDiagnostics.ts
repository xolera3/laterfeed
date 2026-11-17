/** Contracts for the bounded, on-demand tab diagnostics relay. */

import * as v from 'valibot';
import type { CacheStatus, DisplayMode } from './types';
import type { YtPageType } from './pageRouter';

const ExperimentValueSchema = v.union([
  v.boolean(), v.pipe(v.number(), v.finite()), v.pipe(v.string(), v.maxLength(128)),
]);

/** Only flags read by src/utils/grid.ts are exposed in diagnostics. */
export const TabExperimentFlagsSchema = v.object({
  rich_grid_min_item_width: v.optional(ExperimentValueSchema),
  rich_grid_default_max_items_per_row: v.optional(ExperimentValueSchema),
  kevlar_persistent_guide_width_threshold: v.optional(ExperimentValueSchema),
  kevlar_mini_guide_width_threshold: v.optional(ExperimentValueSchema),
  rich_grid_enable_dynamic_offset: v.optional(ExperimentValueSchema),
  rich_grid_dynamic_offset_anchor_width: v.optional(ExperimentValueSchema),
  rich_grid_dynamic_offset_offset_per_100: v.optional(ExperimentValueSchema),
  rich_grid_dynamic_offset_lower_bound: v.optional(ExperimentValueSchema),
  disable_rich_grid_guide_compensation: v.optional(ExperimentValueSchema),
  enable_ai_companion: v.optional(ExperimentValueSchema),
});

export type TabExperimentFlags = v.InferOutput<typeof TabExperimentFlagsSchema>;

const CacheStatusSchema = v.nullable(v.picklist(['awaiting-session', 'pending-sync', 'synced-empty', 'ready'] satisfies CacheStatus[]));
const DisplayModeSchema = v.nullable(v.picklist(['first-row', 'mixed', 'first-row-and-mixed', 'full-feed'] satisfies DisplayMode[]));
const RowDiagnosticsSchema = v.object({
  state: v.picklist(['not-selected', 'selected', 'waiting', 'mounted-hidden', 'visible', 'paused', 'omitted']),
  attached: v.boolean(),
  cardCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
export type RowDiagnostics = v.InferOutput<typeof RowDiagnosticsSchema>;

export const PageDiagnosticsResultSchema = v.variant('status', [
  v.object({
    status: v.literal('ok'),
    // null means flags could not be read/validated; {} means a valid empty set.
    experiments: v.nullable(TabExperimentFlagsSchema),
    bridge: v.boolean(),
    videoCount: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))),
    row: RowDiagnosticsSchema,
    cacheStatus: CacheStatusSchema,
    mode: DisplayModeSchema,
    horizontal: v.nullable(v.boolean()),
    feedTargetPresent: v.boolean(),
    nativeChip: v.boolean(),
    offset: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER))),
  }),
  v.object({ status: v.literal('timeout') }),
  v.object({ status: v.literal('error') }),
  v.object({ status: v.literal('invalid_response') }),
]);

export type PageDiagnosticsResult = v.InferOutput<typeof PageDiagnosticsResultSchema>;

export const TabDiagnosticsReplySchema = v.object({
  pageType: v.picklist(['home', 'unknown'] satisfies YtPageType[]),
  viewport: v.pipe(v.string(), v.maxLength(32)),
  mainWorldReady: v.boolean(),
  hasGridRenderer: v.boolean(),
  page: PageDiagnosticsResultSchema,
});

export type TabDiagnosticsReply = v.InferOutput<typeof TabDiagnosticsReplySchema>;
