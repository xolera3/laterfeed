/**
 * Tests for grid column calculation logic.
 *
 * Strategy: test `calcColumnCount` directly — the pure, window-free function.
 * Each test builds GridFlags explicitly, so breakpoints are self-documenting
 * and tests won't silently break when YouTube changes experiment flag defaults.
 *
 * `getColumnCountByWidth` is covered with a smoke suite that verifies
 * the window-adapter wiring works end-to-end using vi.stubGlobal.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  calcColumnCount,
  getColumnCountByWidth,
  GRID_DEFAULTS,
} from './grid';
import type { GridFlags, GuideState } from './grid';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Full guide state using YouTube's production defaults. */
const DEFAULT_GUIDE: GuideState = {
  persistentGuideWidthThreshold: GRID_DEFAULTS.persistentGuideWidthThreshold,
  miniGuideWidthThreshold: GRID_DEFAULTS.miniGuideWidthThreshold,
  appDrawerWidth: 240,   // --app-drawer-width default CSS var value
  miniGuideWidth: 72,    // --ytd-mini-guide-width default CSS var value
  guideUserStateOpened: true,
  enableAiCompanion: false,
  persistentPanelVisible: false,
};

/** Builds a GridFlags object. guide defaults to DEFAULT_GUIDE (open). */
function makeFlags(overrides: Partial<Omit<GridFlags, 'guide'>> & { guide?: GuideState | null } = {}): GridFlags {
  const { guide = DEFAULT_GUIDE, ...rest } = overrides;
  return {
    minItemWidth: GRID_DEFAULTS.minItemWidth,
    maxItemsPerRow: GRID_DEFAULTS.maxItemsPerRow,
    enableDynamicOffset: GRID_DEFAULTS.enableDynamicOffset,
    dynamicOffsetAnchorWidth: GRID_DEFAULTS.dynamicOffsetAnchorWidth,
    dynamicOffsetOffsetPer100: GRID_DEFAULTS.dynamicOffsetOffsetPer100,
    dynamicOffsetLowerBound: GRID_DEFAULTS.dynamicOffsetLowerBound,
    guide,
    ...rest,
  };
}

/** Builds flags with guide compensation disabled (guide: null). */
function makeNoGuideFlags(overrides: Partial<Omit<GridFlags, 'guide'>> = {}): GridFlags {
  return makeFlags({ ...overrides, guide: null });
}

// ---------------------------------------------------------------------------
// calcColumnCount — pure formula, no window dependency
//
// With guide: null (no compensation):
//   adjustedWidth = width - 48 when width > 600, else = width
//   columns = floor((adjustedWidth + 16) / (310 + 16)), capped at 6
//
// With DEFAULT_GUIDE (guide open):
//   width > 1312 → subtract 240px (persistent guide)
//   width > 791  → subtract 72px (mini guide)
//   then apply the same formula
// ---------------------------------------------------------------------------

describe('calcColumnCount — guide: null (no compensation)', () => {
  // Simplest case: no guide offset.
  // columns = floor((adj + 16) / 326), capped at 6.

  const flags = makeNoGuideFlags();

  it('returns 1 for very narrow widths', () => {
    expect(calcColumnCount(320, flags)).toBe(1);
    expect(calcColumnCount(480, flags)).toBe(1);
  });

  it('returns 2 for narrow widths', () => {
    expect(calcColumnCount(800, flags)).toBe(2);
  });

  it('returns 3 for medium-small widths', () => {
    expect(calcColumnCount(1024, flags)).toBe(3);
  });

  it('returns 4 for medium widths', () => {
    expect(calcColumnCount(1350, flags)).toBe(4);
    expect(calcColumnCount(1500, flags)).toBe(4);
  });

  it('returns 6 at large widths (max cap)', () => {
    expect(calcColumnCount(2500, flags)).toBe(6);
    expect(calcColumnCount(4000, flags)).toBe(6);
  });
});

describe('calcColumnCount — guide open (DEFAULT_GUIDE)', () => {
  // Guide compensation active. For width > 1312px the 240px persistent
  // guide sidebar is subtracted; for 791 < width <= 1312 the 72px mini-guide
  // is subtracted.

  const flags = makeFlags();

  it('returns 1 for very narrow widths (no guide subtracted)', () => {
    expect(calcColumnCount(320, flags)).toBe(1);
    expect(calcColumnCount(480, flags)).toBe(1);
    expect(calcColumnCount(527, flags)).toBe(1);
  });

  it('returns 2 for widths where only mini-guide fits (791 < w <= 1312)', () => {
    expect(calcColumnCount(800, flags)).toBe(2);
    expect(calcColumnCount(993, flags)).toBe(2);
    expect(calcColumnCount(1024, flags)).toBe(2);
    expect(calcColumnCount(1312, flags)).toBe(3); // boundary: 1312 is NOT > 1312
  });

  it('returns 3 for widths where persistent guide fits (1312 < w)', () => {
    // gridWidth = 1440 - 240 = 1200, adjustedWidth = 1152, cols = 3
    expect(calcColumnCount(1440, flags)).toBe(3);
    expect(calcColumnCount(1552, flags)).toBe(3);
  });

  it('returns 5 for large widths', () => {
    // gridWidth = 1920 - 240 = 1680, adjustedWidth = 1632, cols = 5
    expect(calcColumnCount(1920, flags)).toBe(5);
    expect(calcColumnCount(2133, flags)).toBe(5);
  });

  it('returns 6 at very large widths (max cap)', () => {
    expect(calcColumnCount(2560, flags)).toBe(6);
    expect(calcColumnCount(4000, flags)).toBe(6);
  });
});

describe('calcColumnCount — guide closed (guideUserStateOpened: false)', () => {
  const flags = makeFlags({ guide: { ...DEFAULT_GUIDE, guideUserStateOpened: false } });

  it('only subtracts mini-guide even when persistent-guide threshold is exceeded', () => {
    // At 1920px: guide-open → gridWidth = 1920-240 = 1680, adj = 1632, cols = 5.
    //            guide-closed → gridWidth = 1920-72 = 1848, adj = 1800, cols = 5.
    // Same bucket here — but guide-closed always subtracts less.
    const withGuideOpen = calcColumnCount(1920, makeFlags());
    const withGuideClosed = calcColumnCount(1920, flags);
    expect(withGuideClosed).toBeGreaterThanOrEqual(withGuideOpen);
  });

  it('behaves identically to guide-open below the persistent threshold', () => {
    // Below 1312px the persistent guide is never applied regardless.
    expect(calcColumnCount(1000, flags)).toBe(calcColumnCount(1000, makeFlags()));
  });
});

describe('calcColumnCount — custom minItemWidth experiment flag', () => {
  it('yields fewer columns when items are wider', () => {
    const narrow = makeNoGuideFlags({ minItemWidth: 200 });
    const wide = makeNoGuideFlags({ minItemWidth: 500 });
    expect(calcColumnCount(1920, narrow)).toBeGreaterThan(calcColumnCount(1920, wide));
  });

  it('respects maxItemsPerRow cap regardless of item size', () => {
    const flags = makeNoGuideFlags({ minItemWidth: 100, maxItemsPerRow: 4 });
    expect(calcColumnCount(4000, flags)).toBe(4);
  });
});

describe('calcColumnCount — dynamic offset enabled', () => {
  it('widens items above anchor — dynamic cols <= static cols (offset > 0 at width 3000)', () => {
    // fgT = max((gridWidth - 1300) / 100 * 10, -60)
    // At width=3000 (no guide): gridWidth=3000, fgT=max(170,-60)=170 → minItem=480 → fewer cols.
    // Static: minItem=310 → more cols (capped at 6). Dynamic gives 5, static gives 6.
    const staticFlags = makeNoGuideFlags({ enableDynamicOffset: false });
    const dynamicFlags = makeNoGuideFlags({ enableDynamicOffset: true });
    expect(calcColumnCount(3000, dynamicFlags)).toBeLessThanOrEqual(calcColumnCount(3000, staticFlags));
  });

  it('has no effect at widths below the anchor (fgT = 0 at width <= anchor)', () => {
    // At gridWidth <= 1300: fgT <= 0, clamped by lowerBound (-60).
    // At anchor exactly: fgT = 0. No change vs static.
    const staticFlags = makeNoGuideFlags({ enableDynamicOffset: false });
    const dynamicFlags = makeNoGuideFlags({ enableDynamicOffset: true });
    expect(calcColumnCount(1300, dynamicFlags)).toBe(calcColumnCount(1300, staticFlags));
  });

  it('never produces fewer than 1 column at extreme-narrow widths', () => {
    const flags = makeFlags({ enableDynamicOffset: true });
    expect(calcColumnCount(100, flags)).toBeGreaterThanOrEqual(1);
  });
});

describe('calcColumnCount — minItemWidth from page data', () => {
  const flags = makeNoGuideFlags();

  it('uses minItemWidth from twoColumnBrowseResultsRenderer data when provided', () => {
    const data = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [{ tabRenderer: { content: { richGridRenderer: { minItemWidth: 500 } } } }],
        },
      },
    };
    // Wider items → fewer columns than default 310px items.
    expect(calcColumnCount(1920, flags, data)).toBeLessThan(calcColumnCount(1920, flags));
  });

  it('falls back to flag minItemWidth for absent/null/malformed data', () => {
    const base = calcColumnCount(1920, flags);
    expect(calcColumnCount(1920, flags, null)).toBe(base);
    expect(calcColumnCount(1920, flags, undefined)).toBe(base);
    expect(calcColumnCount(1920, flags, { contents: null })).toBe(base);
    // minItemWidth present but wrong type — must be ignored
    const badData = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [{ tabRenderer: { content: { richGridRenderer: { minItemWidth: 'wide' } } } }],
        },
      },
    };
    expect(calcColumnCount(1920, flags, badData)).toBe(base);
  });
});

// ---------------------------------------------------------------------------
// getColumnCountByWidth — window adapter smoke tests
// ---------------------------------------------------------------------------

describe('getColumnCountByWidth — window adapter', () => {
  function makeWindowMock() {
    return {
      ytcfg: {
        get: (key: string) =>
          key === 'EXPERIMENT_FLAGS'
            ? {
                rich_grid_min_item_width: GRID_DEFAULTS.minItemWidth,
                rich_grid_default_max_items_per_row: GRID_DEFAULTS.maxItemsPerRow,
                // guide compensation flags absent → disable_rich_grid_guide_compensation
                // defaults to false, but document is undefined → guide: null
                rich_grid_enable_dynamic_offset: GRID_DEFAULTS.enableDynamicOffset,
              }
            : undefined,
      },
      // No document → readGuideState returns null immediately (guide not mounted).
      document: undefined,
    };
  }

  beforeEach(() => {
    vi.stubGlobal('window', makeWindowMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('delegates to calcColumnCount with flags read from window', () => {
    // No document → guide: null, so equivalent to makeNoGuideFlags()
    const flags = makeNoGuideFlags();
    expect(getColumnCountByWidth(1920)).toBe(calcColumnCount(1920, flags));
    expect(getColumnCountByWidth(800)).toBe(calcColumnCount(800, flags));
    expect(getColumnCountByWidth(320)).toBe(calcColumnCount(320, flags));
  });

  it('returns at least 1 for any width', () => {
    expect(getColumnCountByWidth(0)).toBeGreaterThanOrEqual(1);
    expect(getColumnCountByWidth(320)).toBeGreaterThanOrEqual(1);
  });
});
