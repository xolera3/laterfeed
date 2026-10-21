import { describe, expect, it } from 'vitest';
import { benchmarkBridgeData, readFeedBenchmark } from './feedBenchmark';
import { DEFAULT_SETTINGS, type BridgePayload } from '../../shared/types';

function bridgeData(): BridgePayload {
  return {
    videos: [],
    settings: { ...DEFAULT_SETTINGS },
    cacheStatus: 'ready',
    cacheOwnerSessionIndex: 0,
    cacheOwnerDelegatedSessionId: undefined,
  };
}

describe('opt-in feed benchmark', () => {
  it.each(['', '?enabled=false', '?ytwl-benchmark=false', '?ytwl-benchmark=off', '?ytwl-benchmark=on-quiet-extra'])(
    'does not change feed behavior for an absent or unrecognized benchmark: %s',
    (search) => {
      const data = bridgeData();
      const mode = readFeedBenchmark(search);
      expect(mode).toBeNull();
      expect(benchmarkBridgeData(data, mode)).toBe(data);
    },
  );

  it('overrides only the in-memory enabled setting, preserving cache and account ownership', () => {
    const data = bridgeData();
    data.settings.enabled = true;
    const mode = readFeedBenchmark('?ytwl-benchmark=off-quiet');
    const overridden = benchmarkBridgeData(data, mode);
    expect(mode).toMatchObject({ enabled: false, debug: false });
    expect(overridden).toEqual({ ...data, settings: { ...data.settings, enabled: false } });
    expect(overridden?.videos).toBe(data.videos);
    expect(data.settings.enabled).toBe(true);
  });

  it('can measure an enabled feed without enabling the saved persistent setting', () => {
    const data = bridgeData();
    data.settings.enabled = false;
    const mode = readFeedBenchmark('?ytwl-benchmark=on-debug');
    expect(mode).toMatchObject({ enabled: true, debug: true });
    expect(benchmarkBridgeData(data, mode)?.settings.enabled).toBe(true);
    expect(data.settings.enabled).toBe(false);
  });

  it('does not manufacture a bridge payload before the cache arrives', () => {
    expect(benchmarkBridgeData(null, readFeedBenchmark('?ytwl-benchmark=on-quiet'))).toBeNull();
  });
});
