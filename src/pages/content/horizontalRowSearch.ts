import { BADGE_STYLE_LIVE, type CachedVideo } from '../../shared/types';

export interface RowSearchQuery {
  text: string;
  maxMinutes: 10 | 30 | null;
  order: 'current' | 'playlist' | 'reverse' | 'shortest' | 'longest';
  includeWatched: boolean;
}

export const DEFAULT_ROW_SEARCH_QUERY: RowSearchQuery = {
  text: '',
  maxMinutes: null,
  order: 'current',
  includeWatched: false,
};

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
  playlistVideos: readonly CachedVideo[],
  currentOrder: readonly CachedVideo[],
  eligibleVideos: readonly CachedVideo[],
): (query: RowSearchQuery) => { videos: readonly CachedVideo[]; total: number } {
  const eligible = new Set(eligibleVideos);
  const playlistEntries = playlistVideos.map((video): SearchEntry => ({
    video,
    title: normalize(video.title),
    author: normalize(video.authorName),
    durationSeconds: video.badgeStyle === BADGE_STYLE_LIVE ? null : parseClockDuration(video.durationText),
  }));
  const byReference = new Map(playlistEntries.map(entry => [entry.video, entry]));
  const currentEntries = currentOrder.flatMap(video => {
    const entry = byReference.get(video);
    return entry ? [entry] : [];
  });

  const eligiblePlaylist = playlistEntries.filter(entry => eligible.has(entry.video));
  const eligibleCurrent = currentEntries.filter(entry => eligible.has(entry.video));

  return query => {
    const playlistScope = query.includeWatched ? playlistEntries : eligiblePlaylist;
    const scope = query.order === 'current'
      ? query.includeWatched ? currentEntries : eligibleCurrent
      : playlistScope;
    const words = normalize(query.text).trim().split(/\s+/u).filter(Boolean);
    const maxSeconds = query.maxMinutes === null ? null : query.maxMinutes * 60;
    const matches = scope.filter(entry => {
      if (maxSeconds !== null && (entry.durationSeconds === null || entry.durationSeconds > maxSeconds)) return false;
      return words.every(word => entry.title.includes(word) || entry.author.includes(word));
    });

    if (query.order === 'reverse') matches.reverse();
    if (query.order === 'shortest' || query.order === 'longest') {
      const direction = query.order === 'shortest' ? 1 : -1;
      matches.sort((a, b) => {
        if (a.durationSeconds === null) return b.durationSeconds === null ? 0 : 1;
        if (b.durationSeconds === null) return -1;
        return direction * (a.durationSeconds - b.durationSeconds);
      });
    }
    return { videos: matches.map(entry => entry.video), total: playlistScope.length };
  };
}
