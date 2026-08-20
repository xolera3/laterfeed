import { describe, it, expect } from 'vitest';
import { filterAds } from './adFilter';

describe('filterAds', () => {
  it('returns a new array and does not mutate the input', () => {
    const input = [
      { richItemRenderer: { content: { videoRenderer: { videoId: '1' } } } },
    ];
    const output = filterAds(input);
    expect(output).not.toBe(input);
    expect(output).toEqual(input);
  });

  it('filters out adSlotRenderer items', () => {
    const input = [
      { richItemRenderer: { content: { videoRenderer: { videoId: '1' } } } },
      { richItemRenderer: { content: { adSlotRenderer: { slotId: 'ad1' } } } },
      { richItemRenderer: { content: { lockupViewModel: { contentId: '2' } } } },
    ];
    const output = filterAds(input);
    expect(output).toHaveLength(2);
    expect(output[0]).toEqual(input[0]);
    expect(output[1]).toEqual(input[2]);
  });

  it('filters out promoted video and sparkles renderers', () => {
    const input = [
      { richItemRenderer: { content: { promotedVideoRenderer: { id: 'promo1' } } } },
      { richItemRenderer: { content: { promotedSparklesWebRenderer: { id: 'promo2' } } } },
      { richItemRenderer: { content: { videoRenderer: { videoId: '3' } } } },
    ];
    const output = filterAds(input);
    expect(output).toHaveLength(1);
    expect(output[0]).toEqual(input[2]);
  });

  it('does NOT filter unknown keys even if they look ad-related (whitelist only)', () => {
    const input = [
      { richItemRenderer: { content: { adSomethingRenderer: {} } } },
      { richItemRenderer: { content: { promotedSomethingRenderer: {} } } },
      { richItemRenderer: { content: { videoRenderer: {} } } },
    ];
    const output = filterAds(input);
    expect(output).toHaveLength(3);
  });

  it('handles empty, invalid, and null-like structures safely', () => {
    expect(filterAds([])).toEqual([]);
    expect(filterAds(null as any)).toEqual([]);
    expect(filterAds(undefined as any)).toEqual([]);

    const badInput = [
      null,
      undefined,
      {},
      { richItemRenderer: null },
      { richItemRenderer: { content: null } },
      { richItemRenderer: { content: {} } }, // Not an ad
    ];
    const output = filterAds(badInput as any);
    expect(output).toHaveLength(6);
  });
});
