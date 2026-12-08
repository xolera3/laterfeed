import { describe, expect, it } from 'vitest';
import { BADGE_STYLE_LIVE, type CachedVideo } from '../../shared/types';
import { createRowSearch, DEFAULT_ROW_SEARCH_QUERY } from './horizontalRowSearch';

const video = (id: string, title: string, durationText?: string, authorName?: string): CachedVideo => ({
  id, title, thumbnailUrl: '', durationText, authorName,
});

describe('horizontal row search', () => {
  const first = video('duplicate', 'Café in Tokyo', '12:00', 'Travel Channel');
  const second = video('duplicate', 'Tokyo food tour', '2:30', 'Other');
  const third = { ...video('live', 'Tokyo live stream', '5:10', 'Travel Channel'), badgeStyle: BADGE_STYLE_LIVE };
  const fourth = video('unknown', 'Tokyo archive', '0:00');
  const playlist = [first, second, third, fourth];
  const search = createRowSearch(playlist, [second, first, third, fourth], [first, third, fourth]);

  it('uses reference eligibility, preserves duplicate IDs, and reports total before filters', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo food' })).toEqual({ videos: [], total: 3 });
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, includeWatched: true, text: 'tokyo food' })).toEqual({ videos: [second], total: 4 });
  });

  it('matches normalized AND words across title and channel', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'CAFÉ travel'.normalize('NFD') }).videos).toEqual([first]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo   archive' }).videos).toEqual([fourth]);
  });

  it('keeps current ordering for blank conditions and supports explicit orders', () => {
    expect(search(DEFAULT_ROW_SEARCH_QUERY).videos).toEqual([first, third, fourth]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'playlist' }).videos).toEqual([first, third, fourth]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'reverse' }).videos).toEqual([fourth, third, first]);
  });

  it('sorts known durations, leaves unknown durations last, and excludes them from duration presets', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'shortest', includeWatched: true }).videos)
      .toEqual([second, first, third, fourth]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, maxMinutes: 10, includeWatched: true }).videos).toEqual([second]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'longest', includeWatched: true }).videos)
      .toEqual([first, second, third, fourth]);
  });
});
