import { afterEach, describe, expect, it, vi } from 'vitest';
import { BADGE_STYLE_LIVE, DEFAULT_SETTINGS, type CachedVideo } from '../../shared/types';
import {
  createRowSearch,
  DEFAULT_ROW_SEARCH_QUERY,
  filterEligibleVideos,
  pickPanelFeedSettings,
  resolvePanelPresentation,
} from './horizontalRowSearch';

const video = (id: string, title: string, durationText?: string, authorName?: string): CachedVideo => ({
  id, title, thumbnailUrl: '', durationText, authorName,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('horizontal row search', () => {
  const first = video('duplicate', 'Café in Tokyo', '12:00', 'Travel Channel');
  const second = video('duplicate', 'Tokyo food tour', '2:30', 'Other');
  const third = { ...video('live', 'Tokyo live stream', '5:10', 'Travel Channel'), badgeStyle: BADGE_STYLE_LIVE };
  const fourth = video('unknown', 'Tokyo archive', '0:00');
  const playlist = [first, second, third, fourth];
  const search = createRowSearch([first, third, fourth]);

  it('searches the supplied video list and reports total before filters', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo food' })).toEqual({ videos: [], total: 3 });
    expect(createRowSearch(playlist)({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo food' })).toEqual({
      videos: [second],
      total: 4,
    });
  });

  it('matches normalized AND words across title and channel', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'CAFÉ travel'.normalize('NFD') }).videos).toEqual([first]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo   archive' }).videos).toEqual([fourth]);
  });

  it('keeps current ordering for blank conditions', () => {
    expect(search(DEFAULT_ROW_SEARCH_QUERY).videos).toEqual([first, third, fourth]);
  });

  it('sorts known durations, leaves unknown durations last, and excludes them from duration presets', () => {
    expect(createRowSearch(playlist)({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'shortest' }).videos)
      .toEqual([second, first, third, fourth]);
    expect(createRowSearch(playlist)({ ...DEFAULT_ROW_SEARCH_QUERY, maxMinutes: 10 }).videos).toEqual([second]);
    expect(createRowSearch(playlist)({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'longest' }).videos)
      .toEqual([first, second, third, fourth]);
  });

  it('resolves shuffled and default presentation cleanly', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const watched = { ...video('watched', 'Watched', '4:00'), percentDurationWatched: 95 };
    const list = [first, watched, fourth];

    expect(filterEligibleVideos(list, { filterWatched: true, filterWatchedThreshold: 80 })).toEqual([first, fourth]);

    const shuffled = resolvePanelPresentation(list, { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'shuffle' });
    expect(shuffled.currentOrder).toEqual([watched, fourth, first]);

    const preserved = resolvePanelPresentation(list, { videoOrder: 'shuffle' }, {
      currentOrder: shuffled.currentOrder,
      videoOrder: 'shuffle',
    });
    expect(preserved.currentOrder).toBe(shuffled.currentOrder);

    const restored = resolvePanelPresentation(list, { videoOrder: 'default' }, {
      currentOrder: shuffled.currentOrder,
      videoOrder: 'shuffle',
    });
    expect(restored.currentOrder).toBe(list);
  });
});
