import { BADGE_STYLE_LIVE, type AppSettings, type CachedVideo } from '../../shared/types';

/** Settings surfaced on the saved-video toolbar, initialized from profile settings. */
export type PanelFeedSettings = Pick<AppSettings, 'videoOrder'>;

export interface RowSearchQuery {
  text: string;
  maxMinutes: 10 | 30 | null;
  order: 'current' | 'shortest' | 'longest';
}

export const DEFAULT_ROW_SEARCH_QUERY: RowSearchQuery = {
  text: '',
  maxMinutes: null,
  order: 'current',
};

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
): { currentOrder: readonly CachedVideo[] } {
  if (settings.videoOrder !== 'shuffle') {
    return { currentOrder: baseVideos };
  }
  return {
    currentOrder: previous?.videoOrder === 'shuffle' ? previous.currentOrder : shuffleVideos(baseVideos),
  };
}

interface SearchEntry {
  video: CachedVideo;
  title: string;
  author: string;
  durationSeconds: number | null;
}

function parseClockDuration(value: string | undefined): number | null {
  if (!value || !/^\d+(?::[0-5]\d){1,2}$/.test(value)) return null;
  const seconds = value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

function normalize(value: string | undefined): string {
  return (value ?? '').normalize('NFKC').toLowerCase();
}

export function createRowSearch(
  videos: readonly CachedVideo[],
): (query: RowSearchQuery) => { videos: readonly CachedVideo[]; total: number } {
  const entries = videos.map((video): SearchEntry => ({
    video,
    title: normalize(video.title),
    author: normalize(video.authorName),
    durationSeconds: video.badgeStyle === BADGE_STYLE_LIVE ? null : parseClockDuration(video.durationText),
  }));

  return query => {
    const words = normalize(query.text).trim().split(/\s+/u).filter(Boolean);
    const maxSeconds = query.maxMinutes === null ? null : query.maxMinutes * 60;
    const matches = entries.filter(entry => {
      if (maxSeconds !== null && (entry.durationSeconds === null || entry.durationSeconds > maxSeconds)) return false;
      return words.every(word => entry.title.includes(word) || entry.author.includes(word));
    });

    if (query.order === 'shortest' || query.order === 'longest') {
      const direction = query.order === 'shortest' ? 1 : -1;
      matches.sort((a, b) => {
        if (a.durationSeconds === null) return b.durationSeconds === null ? 0 : 1;
        if (b.durationSeconds === null) return -1;
        return direction * (a.durationSeconds - b.durationSeconds);
      });
    }
    return { videos: matches.map(entry => entry.video), total: entries.length };
  };
}
