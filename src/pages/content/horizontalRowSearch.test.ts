import { afterEach, describe, expect, it, vi } from 'vitest';
import { BADGE_STYLE_LIVE, DEFAULT_SETTINGS, type CachedVideo } from '../../shared/types';
import {
  createRowSearch,
  collectChannelOptions,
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
  const fifth = video('long', 'Deep dive documentary', '1:15:00', 'Long Form');
  const playlist = [first, second, third, fourth, fifth];
  const search = createRowSearch([first, third, fourth]);

  it('searches the supplied video list and reports total before filters', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo food' })).toEqual({ videos: [], total: 3 });
    expect(createRowSearch(playlist)({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo food' })).toEqual({
      videos: [second],
      total: 5,
    });
  });

  it('matches normalized AND words across title and channel, including apostrophes and dashes', () => {
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'CAFÉ travel'.normalize('NFD') }).videos).toEqual([first]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'tokyo   archive' }).videos).toEqual([fourth]);

    const curly = video('ua', 'Комп’ютерна архітектура — вступ', '25:00', 'What’s New');
    const distinct = video('ua2', 'Компʼютерні ігри', '10:00', 'Їжак');
    const uaSearch = createRowSearch([curly, distinct]);
    expect(uaSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: "комп'ютерна - вступ" }).videos).toEqual([curly]);
    expect(uaSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: "what's new" }).videos).toEqual([curly]);
    expect(uaSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: "комп'ютерні" }).videos).toEqual([distinct]);
    // Keeps Ukrainian ї distinct from і
    expect(uaSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'іжак' }).videos).toEqual([]);
    expect(uaSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'їжак' }).videos).toEqual([distinct]);
  });

  it('ranks word-start title matches ahead of channel and mid-word matches without overriding explicit sort', () => {
    const midWord = video('mid', 'Don’t trust benchmarks', '4:00', 'Perf');
    const channelMatch = video('chan', 'Systems programming', '6:00', 'Rust Foundation');
    const titleStart = video('title', 'Async Rust internals', '40:00', 'Jon Gjengset');
    const exactStart = video('exact', 'Rust in 10 minutes', '10:00', 'Quick');
    const rankedSearch = createRowSearch([midWord, channelMatch, titleStart, exactStart]);

    expect(rankedSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'rust' }).videos)
      .toEqual([titleStart, exactStart, channelMatch, midWord]);

    // Explicit duration and playlist sorts override relevance tiering
    expect(rankedSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'rust', order: 'shortest' }).videos)
      .toEqual([midWord, channelMatch, exactStart, titleStart]);
    expect(rankedSearch({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'rust', order: 'playlist' }).videos)
      .toEqual([midWord, channelMatch, titleStart, exactStart]);
    expect(createRowSearch([channelMatch, titleStart], 'shuffle')({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'rust' }).videos)
      .toEqual([channelMatch, titleStart]);
  });

  it('keeps playlist ordering for blank conditions and supports reverse order', () => {
    expect(search(DEFAULT_ROW_SEARCH_QUERY).videos).toEqual([first, third, fourth]);
    expect(search({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'reverse' }).videos).toEqual([fourth, third, first]);
  });

  it('filters inclusive duration ranges, supports open-ended bounds, and excludes unknown/live durations', () => {
    const run = createRowSearch(playlist);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, durationRange: { minMinutes: 0, maxMinutes: 10 } }).videos)
      .toEqual([second]);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, durationRange: { minMinutes: 10, maxMinutes: 20 } }).videos)
      .toEqual([first]);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, durationRange: { minMinutes: 60, maxMinutes: null } }).videos)
      .toEqual([fifth]);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'shortest' }).videos)
      .toEqual([second, first, fifth, third, fourth]);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'longest' }).videos)
      .toEqual([fifth, first, second, third, fourth]);
  });

  it('filters in-progress videos strictly between 0% and 100%', () => {
    const unstarted = video('u', 'Unstarted', '10:00');
    const zero = { ...video('z', 'Zero', '10:00'), percentDurationWatched: 0 };
    const started = { ...video('s', 'Started', '10:00'), percentDurationWatched: 35 };
    const finished = { ...video('f', 'Finished', '10:00'), percentDurationWatched: 100 };
    const run = createRowSearch([unstarted, zero, started, finished]);

    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, inProgress: true }).videos).toEqual([started]);
  });

  it('groups eligible videos by channel identity and sorts channel counts before names', () => {
    const videos = [
      { ...first, authorId: 'a', authorName: 'Zeta' },
      { ...second, authorUrl: '/channel/a', authorName: 'Zeta' },
      { ...third, authorId: 'b', authorName: 'Zeta' },
      { ...fourth, authorUrl: '/@alpha', authorName: 'Alpha' },
      { ...fifth, authorId: 'a', authorName: 'Zeta', percentDurationWatched: 95 },
      { ...fifth, authorName: 'Beta' },
    ];
    const eligible = filterEligibleVideos(videos, { filterWatched: true, filterWatchedThreshold: 80 });
    expect(collectChannelOptions(eligible)).toEqual([
      { key: 'id:a', name: 'Zeta', count: 2 },
      { key: 'url:/@alpha', name: 'Alpha', count: 1 },
      { key: 'name:Beta', name: 'Beta', count: 1 },
      { key: 'id:b', name: 'Zeta', count: 1 },
    ]);
    const run = createRowSearch(eligible);
    const channelKeys = ['id:a', 'url:/@alpha'];
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, channelKeys }).videos).toEqual([videos[0], videos[1], videos[3]]);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, channelKeys: ['name:Beta'] }).videos).toEqual([videos[5]]);
    expect(run({ ...DEFAULT_ROW_SEARCH_QUERY, channelKeys, text: 'tokyo', durationRange: { minMinutes: 5, maxMinutes: 15 } }).videos)
      .toEqual([videos[0]]);
  });

  it('resolves shuffled and default presentation cleanly', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const watched = { ...video('watched', 'Watched', '4:00'), percentDurationWatched: 95 };
    const list = [first, watched, fourth];

    expect(filterEligibleVideos(list, { filterWatched: true, filterWatchedThreshold: 80 })).toEqual([first, fourth]);

    const shuffled = resolvePanelPresentation(list, { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'shuffle' });
    expect(shuffled).toEqual([watched, fourth, first]);

    const preserved = resolvePanelPresentation(list, { videoOrder: 'shuffle' }, {
      currentOrder: shuffled,
      videoOrder: 'shuffle',
    });
    expect(preserved).toBe(shuffled);

    const restored = resolvePanelPresentation(list, { videoOrder: 'default' }, {
      currentOrder: shuffled,
      videoOrder: 'shuffle',
    });
    expect(restored).toBe(list);
  });
});
