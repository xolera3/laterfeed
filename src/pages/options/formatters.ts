import { DEFAULT_PLAYLIST_ID } from '../../shared/types';

// Sync interval limits (minutes)
export const MIN_SYNC_INTERVAL = 1;
export const MAX_SYNC_INTERVAL = 1440;
const DEFAULT_SYNC_INTERVAL = '30';

// Video cache limits
export const MIN_MAX_VIDEOS = 20;
export const MAX_MAX_VIDEOS = 5000;
const DEFAULT_MAX_VIDEOS = 500;

// Watched video filtering threshold limits (percent)
const MIN_WATCHED_THRESHOLD = 1;
const MAX_WATCHED_THRESHOLD = 100;
const DEFAULT_WATCHED_THRESHOLD = 80;

// Full sync interval limits (minutes)
export const MIN_FULL_SYNC_INTERVAL = 15;
export const MAX_FULL_SYNC_INTERVAL = 10080;
const DEFAULT_FULL_SYNC_INTERVAL = '1440';

/** Parses and clamps a numeric input within [min, max], falling back to a default on invalid input. */
function clampNumber(value: string | number, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : parseInt(value, 10);
  const safe = Number.isFinite(parsed) ? parsed : fallback;
  return Math.max(min, Math.min(max, safe));
}

/** Formats a timestamp into a human-readable relative time string. */
export function formatRelativeTime(timestamp?: number, now: number = Date.now()): string {
  if (!timestamp || timestamp <= 0) return 'Never';
  const diffMs = Math.max(0, now - timestamp);
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSec < 45) return 'Just now';
  if (diffMin < 60) return `${Math.max(1, diffMin)}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
}

/** Parses and clamps sync interval within [1, 1440] minutes. */
export function clampSyncInterval(value: string | number): string {
  return String(clampNumber(value, MIN_SYNC_INTERVAL, MAX_SYNC_INTERVAL, parseInt(DEFAULT_SYNC_INTERVAL, 10)));
}

/** Parses and clamps full sync interval within [15, 10080] minutes. */
export function clampFullSyncInterval(value: string | number): string {
  return String(clampNumber(value, MIN_FULL_SYNC_INTERVAL, MAX_FULL_SYNC_INTERVAL, parseInt(DEFAULT_FULL_SYNC_INTERVAL, 10)));
}

/** Parses and clamps max cached videos within [20, 5000]. */
export function clampMaxVideos(value: string | number): number {
  return clampNumber(value, MIN_MAX_VIDEOS, MAX_MAX_VIDEOS, DEFAULT_MAX_VIDEOS);
}

/** Parses and clamps watched threshold within [1, 100] percent. */
export function clampWatchedThreshold(value: string | number): number {
  return clampNumber(value, MIN_WATCHED_THRESHOLD, MAX_WATCHED_THRESHOLD, DEFAULT_WATCHED_THRESHOLD);
}

/** Extracts a normalized playlist ID from a raw ID or YouTube playlist/video URL. */
export function extractPlaylistId(input?: string): string {
  const trimmed = (input ?? '').trim();
  if (!trimmed || trimmed.toUpperCase() === DEFAULT_PLAYLIST_ID) {
    return DEFAULT_PLAYLIST_ID;
  }

  const listMatch = /[?&]list=([a-zA-Z0-9_-]+)/i.exec(trimmed);
  if (listMatch?.[1]) {
    const extracted = listMatch[1];
    return extracted.toUpperCase() === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_ID : extracted;
  }

  return trimmed;
}

/** Returns a human-friendly display name for standard YouTube system playlists or fallback for custom ones. */
export function getPlaylistDisplayName(playlistId?: string, customTitle?: string): string {
  const normalized = (playlistId || '').trim().toUpperCase();

  // Canonical YouTube system playlists always use consistent UI names
  if (!normalized || normalized === DEFAULT_PLAYLIST_ID) {
    return 'Watch Later';
  }
  if (normalized === 'LL') {
    return 'Liked Videos';
  }
  if (normalized === 'LM') {
    return 'Liked Music';
  }

  // Custom user playlists prioritize their real YouTube title
  const trimmedTitle = customTitle?.trim();
  if (trimmedTitle) {
    return trimmedTitle;
  }

  return 'Custom Playlist';
}


