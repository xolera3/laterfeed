/** Formatting and numeric normalization utilities for options page. */

// Used internally by clampSyncInterval
const DEFAULT_SYNC_INTERVAL = '30';
const MIN_SYNC_INTERVAL = 1;
const MAX_SYNC_INTERVAL = 1440;

// Used internally by clampMaxVideos
const DEFAULT_MAX_VIDEOS = 500;
const MIN_MAX_VIDEOS = 20;
const MAX_MAX_VIDEOS = 5000;

// Used internally by clampWatchedThreshold
const DEFAULT_WATCHED_THRESHOLD = 80;
const MIN_WATCHED_THRESHOLD = 1;
const MAX_WATCHED_THRESHOLD = 100;

// Used internally by clampFullSyncInterval
const DEFAULT_FULL_SYNC_INTERVAL = '1440';
const MIN_FULL_SYNC_INTERVAL = 15;
const MAX_FULL_SYNC_INTERVAL = 10080;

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
  const parsed = typeof value === 'number' ? value : parseInt(value, 10);
  const safe = Number.isFinite(parsed) ? parsed : parseInt(DEFAULT_SYNC_INTERVAL, 10);
  return String(Math.max(MIN_SYNC_INTERVAL, Math.min(MAX_SYNC_INTERVAL, safe)));
}

/** Parses and clamps full sync interval within [15, 10080] minutes. */
export function clampFullSyncInterval(value: string | number): string {
  const parsed = typeof value === 'number' ? value : parseInt(value, 10);
  const safe = Number.isFinite(parsed) ? parsed : parseInt(DEFAULT_FULL_SYNC_INTERVAL, 10);
  return String(Math.max(MIN_FULL_SYNC_INTERVAL, Math.min(MAX_FULL_SYNC_INTERVAL, safe)));
}

/** Parses and clamps max cached videos within [20, 5000]. */
export function clampMaxVideos(value: string | number): number {
  const parsed = typeof value === 'number' ? value : parseInt(value, 10);
  const safe = Number.isFinite(parsed) ? parsed : DEFAULT_MAX_VIDEOS;
  return Math.max(MIN_MAX_VIDEOS, Math.min(MAX_MAX_VIDEOS, safe));
}

/** Parses and clamps watched threshold within [1, 100] percent. */
export function clampWatchedThreshold(value: string | number): number {
  const parsed = typeof value === 'number' ? value : parseInt(value, 10);
  const safe = Number.isFinite(parsed) ? parsed : DEFAULT_WATCHED_THRESHOLD;
  return Math.max(MIN_WATCHED_THRESHOLD, Math.min(MAX_WATCHED_THRESHOLD, safe));
}

import { DEFAULT_PLAYLIST_ID } from '../../shared/types';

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
export function getPlaylistDisplayName(playlistId?: string): string {
  const normalized = (playlistId || '').trim().toUpperCase();
  if (!normalized || normalized === DEFAULT_PLAYLIST_ID) {
    return 'Watch Later';
  }
  if (normalized === 'LL') {
    return 'Liked Videos';
  }
  if (normalized === 'LM') {
    return 'Liked Music';
  }
  return 'Custom Playlist';
}


