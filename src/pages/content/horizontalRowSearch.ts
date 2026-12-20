import { BADGE_STYLE_LIVE, type AppSettings, type CachedVideo } from '../../shared/types';

/** Settings surfaced on the saved-video toolbar, initialized from profile settings. */
export type PanelFeedSettings = Pick<AppSettings, 'videoOrder'>;

export interface DurationRange {
  minMinutes: number;
  maxMinutes: number | null;
}

export type RowSortOrder = 'relevance' | 'playlist' | 'reverse' | 'shortest' | 'longest';

export interface RowSearchQuery {
  text: string;
  channelKeys: readonly string[];
  durationRange: DurationRange | null;
  inProgress: boolean;
  order: RowSortOrder;
}

export const DEFAULT_ROW_SEARCH_QUERY: RowSearchQuery = {
  text: '',
  channelKeys: [],
  durationRange: null,
  inProgress: false,
  order: 'relevance',
};

export function isInProgressVideo(video: CachedVideo): boolean {
  const progress = video.percentDurationWatched ?? 0;
  return progress > 0 && progress < 100;
}

export function hasRowFilters(query: RowSearchQuery): boolean {
  return Boolean(query.text.trim()) || query.channelKeys.length > 0 || query.durationRange !== null || query.inProgress;
}

export function hasActiveRowQuery(query: RowSearchQuery): boolean {
  if (hasRowFilters(query)) return true;
  return query.order !== DEFAULT_ROW_SEARCH_QUERY.order && query.order !== 'playlist';
}

export function pickPanelFeedSettings(settings: AppSettings): PanelFeedSettings {
  return {
    videoOrder: settings.videoOrder,
  };
}

export function shuffleVideos(videos: readonly CachedVideo[]): CachedVideo[] {
  const result = [...videos];
  for (let index = result.length - 1; index > 0; index--) {
    const next = Math.floor(Math.random() * (index + 1));
    [result[index], result[next]] = [result[next], result[index]];
  }
  return result;
}

export function filterEligibleVideos(
  videos: readonly CachedVideo[],
  settings: Pick<AppSettings, 'filterWatched' | 'filterWatchedThreshold'>,
): CachedVideo[] {
  if (!settings.filterWatched) return [...videos];
  return videos.filter(video => (video.percentDurationWatched ?? 0) < settings.filterWatchedThreshold);
}

/** Derives canonical row order for the active panel settings. */
export function resolvePanelPresentation(
  baseVideos: readonly CachedVideo[],
  settings: PanelFeedSettings,
  previous?: { currentOrder: readonly CachedVideo[]; videoOrder: PanelFeedSettings['videoOrder'] },
): readonly CachedVideo[] {
  if (settings.videoOrder !== 'shuffle') {
    return baseVideos;
  }
  return previous?.videoOrder === 'shuffle' ? previous.currentOrder : shuffleVideos(baseVideos);
}

interface SearchEntry {
  video: CachedVideo;
  title: string;
  author: string;
  channelKey: string | undefined;
  durationSeconds: number | null;
  inProgress: boolean;
}

type VideoFilters = Pick<RowSearchQuery, 'text' | 'durationRange' | 'inProgress'>;

function parseClockDuration(value: string | undefined): number | null {
  if (!value || !/^\d+(?::[0-5]\d){1,2}$/.test(value)) return null;
  const seconds = value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

export function normalizeSearchText(value: string | undefined): string {
  return (value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/[\u2013\u2014]/g, '-');
}

export function searchWords(value: string): string[] {
  return normalizeSearchText(value).trim().split(/\s+/u).filter(Boolean);
}

export interface ChannelOption {
  key: string;
  name: string;
  count: number;
}

function channelKey(video: CachedVideo): string | undefined {
  const id = video.authorId?.trim();
  if (id && id !== 'N/A') return `id:${id}`;
  const url = video.authorUrl?.trim();
  if (url?.startsWith('/channel/')) return `id:${url.slice('/channel/'.length)}`;
  if (url) return `url:${url}`;
  const name = video.authorName?.trim();
  if (name) return `name:${name}`;
}

export function collectChannelOptions(videos: readonly CachedVideo[], filters: VideoFilters = DEFAULT_ROW_SEARCH_QUERY): ChannelOption[] {
  const words = searchWords(filters.text);
  const matches = words.length || filters.durationRange || filters.inProgress ? matchVideoFilters(filters, words) : undefined;
  const channels = new Map<string, ChannelOption>();
  for (const video of videos) {
    const key = channelKey(video);
    if (!key) continue;
    const name = video.authorName?.trim() ?? '';
    let channel = channels.get(key);
    if (!channel) {
      channel = { key, name, count: 0 };
      channels.set(key, channel);
    }
    channel.name ||= name;
    if (!matches || matches(searchEntry(video, key))) channel.count++;
  }
  return [...channels.values()].filter(channel => channel.name)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

function searchEntry(video: CachedVideo, key: string | undefined): SearchEntry {
  return {
    video,
    title: normalizeSearchText(video.title),
    author: normalizeSearchText(video.authorName),
    channelKey: key,
    durationSeconds: video.badgeStyle === BADGE_STYLE_LIVE ? null : parseClockDuration(video.durationText),
    inProgress: isInProgressVideo(video),
  };
}

function matchVideoFilters({ durationRange, inProgress }: VideoFilters, words: readonly string[]): (entry: SearchEntry) => boolean {
  const minSeconds = durationRange ? durationRange.minMinutes * 60 : 0;
  const maxSeconds = (durationRange?.maxMinutes ?? Infinity) * 60;
  return entry => {
    if (inProgress && !entry.inProgress) return false;
    if (durationRange && (entry.durationSeconds === null || entry.durationSeconds < minSeconds || entry.durationSeconds > maxSeconds)) {
      return false;
    }
    return words.every(word => entry.title.includes(word) || entry.author.includes(word));
  };
}

function matchesAtWordStart(text: string, word: string): boolean {
  let index = text.indexOf(word);
  while (index !== -1) {
    if (index === 0 || !WORD_CHAR.test(text[index - 1])) return true;
    index = text.indexOf(word, index + 1);
  }
  return false;
}

function matchRank(entry: SearchEntry, words: readonly string[]): number {
  if (words.every(word => matchesAtWordStart(entry.title, word))) return 0;
  if (words.every(word => matchesAtWordStart(entry.title, word) || matchesAtWordStart(entry.author, word))) return 1;
  return 2;
}

export function createRowSearch(
  videos: readonly CachedVideo[],
  videoOrder: PanelFeedSettings['videoOrder'] = 'default',
): (query: RowSearchQuery) => { videos: readonly CachedVideo[]; total: number } {
  const entries = videos.map(video => searchEntry(video, channelKey(video)));

  return query => {
    const words = searchWords(query.text);
    const channels = new Set(query.channelKeys);
    const matchesFilters = matchVideoFilters(query, words);

    const matches = entries.filter(entry => {
      if (channels.size > 0 && (!entry.channelKey || !channels.has(entry.channelKey))) return false;
      return matchesFilters(entry);
    });

    if (query.order === 'reverse') {
      matches.reverse();
    } else if (query.order === 'shortest' || query.order === 'longest') {
      const direction = query.order === 'shortest' ? 1 : -1;
      matches.sort((a, b) => {
        if (a.durationSeconds === null) return b.durationSeconds === null ? 0 : 1;
        if (b.durationSeconds === null) return -1;
        return direction * (a.durationSeconds - b.durationSeconds);
      });
    } else if (query.order === 'relevance' && videoOrder !== 'shuffle' && words.length > 0) {
      const ranked: CachedVideo[][] = [[], [], []];
      for (const entry of matches) ranked[matchRank(entry, words)].push(entry.video);
      return { videos: ranked.flat(), total: entries.length };
    }

    return { videos: matches.map(entry => entry.video), total: entries.length };
  };
}
