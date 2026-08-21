import { describe, it, expect } from 'vitest';
import {
  SYNC_INTERVAL_PRESETS,
  MAX_VIDEOS_PRESETS,
  FULL_SYNC_INTERVAL_PRESETS,
  DISPLAY_MODE_CARDS,
} from './constants';

describe('options constants', () => {
  it('defines valid SYNC_INTERVAL_PRESETS', () => {
    expect(SYNC_INTERVAL_PRESETS.length).toBeGreaterThan(0);
    expect(SYNC_INTERVAL_PRESETS.some((p) => p.value === '30')).toBe(true);
  });

  it('defines valid MAX_VIDEOS_PRESETS', () => {
    expect(MAX_VIDEOS_PRESETS.length).toBeGreaterThan(0);
    expect(MAX_VIDEOS_PRESETS.some((p) => p.value === 500)).toBe(true);
  });

  it('defines valid FULL_SYNC_INTERVAL_PRESETS', () => {
    expect(FULL_SYNC_INTERVAL_PRESETS.length).toBeGreaterThan(0);
    expect(FULL_SYNC_INTERVAL_PRESETS.some((p) => p.value === '1440')).toBe(true);
  });

  it('defines all 4 DISPLAY_MODE_CARDS', () => {
    expect(DISPLAY_MODE_CARDS).toHaveLength(4);
    const modes = DISPLAY_MODE_CARDS.map((c) => c.mode);
    expect(modes).toEqual(['first-row', 'mixed', 'first-row-and-mixed', 'full-feed']);
  });
});
