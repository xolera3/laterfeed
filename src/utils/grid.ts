/** Grid column calculation for YouTube's homepage layout. */
import type { YtWindow } from '../shared/types';

/**
 * YouTube's own built-in fallback values, mirroring _.Nh(flagName, default) calls
 * in kevlar_base_sync_mod_chunk.js. Used only when EXPERIMENT_FLAGS doesn't contain
 * the key — i.e., these are what YouTube itself falls back to, not our guesses.
 *
 * Runtime DOM state (CSS vars, Polymer properties) has no entry here: if those are
 * unavailable, guide compensation is skipped rather than assumed.
 */
export const GRID_DEFAULTS = {
  minItemWidth: 310,              // _.Nh("rich_grid_min_item_width", 310)
  maxItemsPerRow: 6,              // _.Nh("rich_grid_default_max_items_per_row", 6)
  persistentGuideWidthThreshold: 1312, // _.Nh("kevlar_persistent_guide_width_threshold", 1312)
  miniGuideWidthThreshold: 791,   // _.Nh("kevlar_mini_guide_width_threshold", 791)
  enableDynamicOffset: false,     // _.m("rich_grid_enable_dynamic_offset") absent → false
  dynamicOffsetAnchorWidth: 1300, // _.Nh("rich_grid_dynamic_offset_anchor_width", 1300)
  dynamicOffsetOffsetPer100: 10,  // _.Nh("rich_grid_dynamic_offset_offset_per_100", 10)
  dynamicOffsetLowerBound: -60,   // _.Nh("rich_grid_dynamic_offset_lower_bound", -60)
} as const;

/**
 * Guide compensation requires runtime DOM state that may not be available.
 * Represented as a standalone nullable object — if any required piece is missing,
 * the whole block is null and no compensation is applied.
 *
 * Partial knowledge is worse than none: an incorrect appDrawerWidth shifts every
 * user's column count by 1. Incorrect guideUserStateOpened does the same.
 */
export interface GuideState {
  persistentGuideWidthThreshold: number;
  miniGuideWidthThreshold: number;
  /** --app-drawer-width CSS var value in px. Required: no static default. */
  appDrawerWidth: number;
  /** --ytd-mini-guide-width CSS var value in px. Required: no static default. */
  miniGuideWidth: number;
  /** ytd-app.guideUserStateOpened — user's persistent open/close preference. */
  guideUserStateOpened: boolean;
  /**
   * enable_ai_companion experiment flag.
   * When true and persistentPanelVisible, adds +400px to both guide thresholds
   * (calculateGuideThreshold, kevlar_base_sync_mod_chunk.js L297475).
   */
  enableAiCompanion: boolean;
  /** ytd-app.persistentPanelVisible Polymer property. */
  persistentPanelVisible: boolean;
}

export interface GridFlags {
  minItemWidth: number;
  maxItemsPerRow: number;
  enableDynamicOffset: boolean;
  dynamicOffsetAnchorWidth: number;
  dynamicOffsetOffsetPer100: number;
  dynamicOffsetLowerBound: number;
  /**
   * null when the disable_rich_grid_guide_compensation experiment flag is set,
   * or when required runtime DOM data (CSS vars, ytd-app Polymer state) is unavailable.
   * In both cases: no guide width subtraction is applied to the grid width.
   */
  guide: GuideState | null;
}

// ---------------------------------------------------------------------------
// Guide State Reader
// ---------------------------------------------------------------------------

/**
 * Reads all required guide compensation data from the live DOM.
 * Returns null — skipping compensation — if any required piece is absent:
 *   - disable_rich_grid_guide_compensation flag is set
 *   - CSS vars not yet written (guide system not initialized)
 *   - ytd-app not mounted (guide not rendered → no compensation needed)
 *   - guideUserStateOpened not a boolean (Polymer not yet initialized)
 */
function readGuideState(
  win: YtWindow,
  getFlag: <T>(name: string, def: T) => T,
): GuideState | null {
  if (Boolean(getFlag('disable_rich_grid_guide_compensation', false))) return null;
  if (!win.document) return null;

  // CSS vars are written by YT when the guide system initializes.
  // Absence means the guide isn't ready — no compensation needed.
  const rootStyle = win.getComputedStyle(win.document.documentElement);
  const appDrawerWidth = parseFloat(rootStyle.getPropertyValue('--app-drawer-width'));
  const miniGuideWidth = parseFloat(rootStyle.getPropertyValue('--ytd-mini-guide-width'));
  if (!Number.isFinite(appDrawerWidth) || !Number.isFinite(miniGuideWidth)) return null;

  // ytd-app Polymer instance is the authoritative source for guide user state.
  // Unlike probing localStorage bitfields, this is a real Polymer-defined property.
  // If ytd-app is not mounted, the guide is not rendered — no compensation needed.
  const ytdApp = win.document.querySelector('ytd-app') as (Element & {
    guideUserStateOpened?: unknown;
    persistentPanelVisible?: unknown;
  }) | null;
  if (!ytdApp) return null;

  // guideUserStateOpened is initialized in the ytd-app constructor — if it's not
  // a boolean yet, Polymer hasn't fully initialized this behavior mixin.
  const guideUserStateOpened = ytdApp.guideUserStateOpened;
  if (typeof guideUserStateOpened !== 'boolean') return null;

  return {
    persistentGuideWidthThreshold: Number(
      getFlag('kevlar_persistent_guide_width_threshold', GRID_DEFAULTS.persistentGuideWidthThreshold),
    ),
    miniGuideWidthThreshold: Number(
      getFlag('kevlar_mini_guide_width_threshold', GRID_DEFAULTS.miniGuideWidthThreshold),
    ),
    appDrawerWidth,
    miniGuideWidth,
    guideUserStateOpened,
    enableAiCompanion: Boolean(getFlag('enable_ai_companion', false)),
    // persistentPanelVisible defaults safely to false: panel can't be open if not initialized.
    persistentPanelVisible: Boolean(ytdApp.persistentPanelVisible),
  };
}

// ---------------------------------------------------------------------------
// Window Reader
// ---------------------------------------------------------------------------

/**
 * Reads experiment flags from YouTube's window config.
 * Isolated here so all other functions are pure and testable.
 */
function readGridFlagsFromWindow(win: YtWindow): GridFlags {
  const getFlag = <T>(name: string, defaultValue: T): T => {
    if (win.ytcfg && typeof win.ytcfg.get === 'function') {
      const flags = win.ytcfg.get('EXPERIMENT_FLAGS') as Record<string, unknown> | undefined;
      if (flags && flags[name] !== undefined) return flags[name] as T;
    }
    if (win.yt?.config_?.EXPERIMENT_FLAGS) {
      const flags = win.yt.config_.EXPERIMENT_FLAGS;
      if (flags[name] !== undefined) return flags[name] as T;
    }
    return defaultValue;
  };

  return {
    minItemWidth: Number(getFlag('rich_grid_min_item_width', GRID_DEFAULTS.minItemWidth)),
    maxItemsPerRow: Number(getFlag('rich_grid_default_max_items_per_row', GRID_DEFAULTS.maxItemsPerRow)),
    enableDynamicOffset: Boolean(getFlag('rich_grid_enable_dynamic_offset', GRID_DEFAULTS.enableDynamicOffset)),
    dynamicOffsetAnchorWidth: Number(getFlag('rich_grid_dynamic_offset_anchor_width', GRID_DEFAULTS.dynamicOffsetAnchorWidth)),
    dynamicOffsetOffsetPer100: Number(getFlag('rich_grid_dynamic_offset_offset_per_100', GRID_DEFAULTS.dynamicOffsetOffsetPer100)),
    dynamicOffsetLowerBound: Number(getFlag('rich_grid_dynamic_offset_lower_bound', GRID_DEFAULTS.dynamicOffsetLowerBound)),
    guide: readGuideState(win, getFlag),
  };
}

// ---------------------------------------------------------------------------
// Data Helpers
// ---------------------------------------------------------------------------

/**
 * Extracts minItemWidth from the page data payload when available.
 * Optional chaining never throws, so no try/catch is needed.
 */
function getMinItemWidthFromData(data: unknown): number | null {
  if (!data) return null;
  const d = data as Record<string, unknown>;
  const contents = (d.contents as Record<string, unknown> | undefined);
  const renderer = (contents?.twoColumnBrowseResultsRenderer ?? contents?.singleColumnBrowseResultsRenderer) as Record<string, unknown> | undefined;
  const tabs = renderer?.tabs;
  const richGrid = (Array.isArray(tabs) ? tabs[0] : undefined)
    ?.tabRenderer?.content?.richGridRenderer as Record<string, unknown> | undefined;
  const w = richGrid?.minItemWidth;
  return typeof w === 'number' ? w : null;
}

/**
 * Reads the current column count directly from YouTube's CSS variable.
 * Returns null if the element or variable is not available.
 */
function getColumnCountFromDOM(): number | null {
  if (typeof document === 'undefined') return null;
  const grid = document.querySelector('ytd-rich-grid-renderer');
  if (!grid) return null;

  const value = getComputedStyle(grid).getPropertyValue('--ytd-rich-grid-items-per-row').trim();
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Pure calculation of column count from width and explicit grid flags.
 * All YouTube config dependencies must be resolved before calling this.
 * Always returns at least 1.
 * @param width Must be document.documentElement.clientWidth to exclude scrollbar width.
 */
export function calcColumnCount(width: number, flags: GridFlags, data?: unknown): number {
  // 1. Grid Width: subtract guide width when the guide is open and fits.
  //    Mirrors adjustRichGridWidth (L280506) + canFitPersistentGuide/canFitMiniGuide (L297470).
  //    guide === null means compensation is either disabled or data is unavailable — skip.
  let gridWidth = width;
  if (flags.guide !== null) {
    const { guide } = flags;
    // calculateGuideThreshold (L297475): AI Companion panel adds +400px to both thresholds.
    const aiOffset = guide.enableAiCompanion && guide.persistentPanelVisible ? 400 : 0;
    const canFitPersistent = guide.persistentGuideWidthThreshold !== -1
      && width > guide.persistentGuideWidthThreshold + aiOffset;
    const canFitMini = guide.miniGuideWidthThreshold !== -1
      && width > guide.miniGuideWidthThreshold + aiOffset;

    if (canFitPersistent && guide.guideUserStateOpened) {
      gridWidth -= guide.appDrawerWidth;
    } else if (canFitMini) {
      gridWidth -= guide.miniGuideWidth;
    }
  }

  // 2. Adjusted Width: subtracts the 48px grid padding when wide enough.
  let adjustedWidth = gridWidth;
  if (adjustedWidth > 600) {
    adjustedWidth -= 48;
  }

  let minItemWidth = getMinItemWidthFromData(data) ?? flags.minItemWidth;

  // 3. Dynamic Offset: stretches items to fill space.
  //    YT's _.fgT receives gridWidth (before -48px), matching getRichItemMinWidth (L280499)
  //    and htq (L41656) in kevlar_base_sync_mod_chunk.js.
  if (flags.enableDynamicOffset && gridWidth > 0) {
    const fgT = Math.max(
      ((gridWidth - flags.dynamicOffsetAnchorWidth) / 100) * flags.dynamicOffsetOffsetPer100,
      flags.dynamicOffsetLowerBound,
    );
    minItemWidth += fgT;
  }

  // 4. Items per row: both item and container are padded by gap (16px).
  const gap = 16;
  const rawElementsPerRow = Math.floor((adjustedWidth + gap) / (minItemWidth + gap)) || 1;
  return Math.min(rawElementsPerRow, flags.maxItemsPerRow);
}

/**
 * Fallback: resolves column count from container width using YouTube's exact grid formula.
 * Reads flags from the live window object. Always runs in a browser MAIN world context.
 * @param width Must be document.documentElement.clientWidth to exclude scrollbar width.
 */
export function getColumnCountByWidth(width: number, data?: unknown): number {
  const flags = readGridFlagsFromWindow(window as unknown as YtWindow);
  return calcColumnCount(width, flags, data);
}

/**
 * Resolves the column count using the best available strategy:
 * 1. CSS variable from DOM (most accurate — reads YT's own result, immune to algorithm drift).
 * 2. Width-based fallback (best-effort pre-render estimate using YT's formula).
 */
export function getColumnCount(width: number, data?: unknown, skipDOM = false): number {
  if (!skipDOM) {
    const fromDOM = getColumnCountFromDOM();
    if (fromDOM !== null) return fromDOM;
  }

  return getColumnCountByWidth(width, data);
}
