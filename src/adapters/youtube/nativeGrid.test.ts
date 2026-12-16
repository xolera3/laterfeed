import { afterEach, describe, expect, it, vi } from 'vitest';
import { readNativeGridGeometry } from './nativeGrid';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function fixture() {
  const contents = document.createElement('div');
  contents.style.cssText = '--ytd-rich-grid-item-margin:16px;--ytd-rich-grid-items-per-row:4';
  Object.defineProperty(contents, 'clientWidth', { value: 1744 });
  const ad = document.createElement('ytd-rich-item-renderer');
  ad.innerHTML = '<div id="content"><ytd-ad-slot-renderer></ytd-ad-slot-renderer></div>';
  contents.append(ad);
  const measureAd = vi.spyOn(ad, 'getBoundingClientRect');
  const measurements = Array.from({ length: 50 }, () => {
    const card = document.createElement('ytd-rich-item-renderer');
    card.innerHTML = '<div id="content"><yt-lockup-view-model><h3><a href="/watch">Video</a></h3></yt-lockup-view-model></div>';
    contents.append(card);
    return vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 336));
  });
  document.body.append(contents);
  return { contents, measureAd, measurements };
}

describe('native grid geometry boundary', () => {
  it('skips ads and measures one regular reference regardless of recommendation count', () => {
    const { contents, measureAd, measurements } = fixture();
    expect(readNativeGridGeometry(contents)).toMatchObject({ width: 420, height: 336, gap: 16, columns: 4, rowWidth: 1728 });
    expect(measureAd).not.toHaveBeenCalled();
    expect(measurements[0]).toHaveBeenCalledTimes(1);
    for (const measure of measurements.slice(1)) expect(measure).not.toHaveBeenCalled();
  });

  it('measures CoW rich-item cards with a direct yt-lockup-view-model child while still skipping ads', () => {
    const contents = document.createElement('div');
    contents.style.cssText = '--ytd-rich-grid-item-margin:16px;--ytd-rich-grid-items-per-row:3';
    Object.defineProperty(contents, 'clientWidth', { value: 1371 });
    const ad = document.createElement('ytd-rich-item-renderer');
    ad.className = 'ytdRichItemRendererHost';
    ad.innerHTML = '<ytd-ad-slot-renderer><yt-lockup-view-model><h3><a href="/watch?v=ad">Ad</a></h3></yt-lockup-view-model></ytd-ad-slot-renderer>';
    const measureAd = vi.spyOn(ad, 'getBoundingClientRect');
    const card = document.createElement('ytd-rich-item-renderer');
    card.className = 'ytdRichItemRendererHost';
    card.innerHTML = '<yt-lockup-view-model class="ytdRichItemRendererLockup"><h3><a href="/watch?v=v1">Video</a></h3></yt-lockup-view-model>';
    const measureCard = vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 441, 324));
    contents.append(ad, card);
    document.body.append(contents);

    expect(readNativeGridGeometry(contents)).toMatchObject({
      reference: card,
      width: 441,
      height: 324,
      gap: 16,
      columns: 3,
      rowWidth: 1355,
    });
    expect(measureAd).not.toHaveBeenCalled();
    expect(measureCard).toHaveBeenCalledTimes(1);
  });

  it.each(['', '0', '3.5', 'unavailable'])('does not infer missing/unsupported columns: %s', columns => {
    const { contents } = fixture();
    contents.style.setProperty('--ytd-rich-grid-items-per-row', columns);
    expect(readNativeGridGeometry(contents)).toBeNull();
  });

  it('does not invent missing card gaps', () => {
    const { contents } = fixture();
    contents.style.removeProperty('--ytd-rich-grid-item-margin');
    expect(readNativeGridGeometry(contents)).toBeNull();
  });
});
