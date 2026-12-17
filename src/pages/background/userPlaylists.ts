/** Fetches and maps the active YouTube account's playlist library (FEplaylist_aggregation). */

import { ClientType, YTNodes, type Mixins } from 'youtubei.js/web';
import type { FetchUserPlaylistsResult, UserPlaylist, UserPlaylistKind } from '../../shared/types';
import { getSessionSyncBlockReason } from '../../shared/session';
import { loadSessionInfo } from '../../shared/storage';
import { bgLogger } from './backgroundLogger';
import { buildSapisidCookie, createWatchLaterClient } from './innertubeClient';
import { readNonEmptyString, textOf } from './videoMapper';

const LIST_REQUEST_TIMEOUT_MS = 15_000;
const MAX_PLAYLIST_PAGES = 5;
const SIXTEEN_BY_NINE = 16 / 9;
const ASPECT_RATIO_TOLERANCE = 0.15;

interface ThumbnailBadgeInfo {
  iconName?: string;
  text?: string;
}

function getPrimaryThumbnailView(lockup: YTNodes.LockupView): YTNodes.ThumbnailView | null {
  const image = lockup.content_image;
  if (!image) return null;
  if (image.is(YTNodes.CollectionThumbnailView)) return image.primary_thumbnail;
  if (image.is(YTNodes.ThumbnailView)) return image;
  return null;
}

/**
 * Picks a crisp thumbnail URL for the picker: prefers native 16:9 sources (e.g. MWEB's 320x180)
 * over 4:3 letterboxed sources (480x360), falling back to the widest valid HTTPS source (e.g. square podcasts).
 */
function selectPlaylistThumbnailUrl(thumbnailView: YTNodes.ThumbnailView | null): string | undefined {
  const sources = thumbnailView?.image;
  if (!Array.isArray(sources) || sources.length === 0) return undefined;

  const valid = sources.filter(item => typeof item.url === 'string' && item.url.startsWith('https://'));
  if (valid.length === 0) return undefined;

  const widescreen = valid.filter(item =>
    item.width > 0
    && item.height > 0
    && Math.abs(item.width / item.height - SIXTEEN_BY_NINE) <= ASPECT_RATIO_TOLERANCE,
  );
  const candidates = widescreen.length > 0 ? widescreen : valid;
  candidates.sort((a, b) => b.width - a.width);
  return candidates[0]?.url;
}

function extractThumbnailBadge(thumbnailView: YTNodes.ThumbnailView | null): ThumbnailBadgeInfo {
  const overlays = thumbnailView?.overlays;
  if (!overlays) return {};

  for (const overlay of overlays) {
    if (!overlay.is(YTNodes.ThumbnailOverlayBadgeView)) continue;
    const badge = overlay.badges.firstOfType(YTNodes.ThumbnailBadgeView);
    if (!badge) continue;
    return {
      iconName: readNonEmptyString(badge.icon_name),
      text: readNonEmptyString(badge.text),
    };
  }

  return {};
}

function classifyPlaylistKind(
  id: string,
  lockup: YTNodes.LockupView,
  badge: ThumbnailBadgeInfo,
): UserPlaylistKind {
  if (id === 'YS') return 'shorts';

  if (badge.iconName === 'MIX' || id.startsWith('RD')) {
    return 'mix';
  }

  if (lockup.content_type === 'COURSE' || badge.iconName === 'GRADUATION_CAP') {
    return 'course';
  }

  if (lockup.content_type === 'PODCAST' || badge.iconName === 'BROADCAST') {
    return 'podcast';
  }

  return 'playlist';
}

function extractSubtitle(lockup: YTNodes.LockupView): string | undefined {
  const firstRow = lockup.metadata?.metadata?.metadata_rows?.[0];
  const firstPart = firstRow?.metadata_parts?.[0];
  return textOf(firstPart?.text);
}

/** Maps a single parsed MWEB/WEB FEplaylist_aggregation LockupView into a picker entry. */
export function mapUserPlaylistLockup(lockup: YTNodes.LockupView): UserPlaylist | null {
  const id = readNonEmptyString(lockup.content_id);
  if (!id) return null;

  const title = textOf(lockup.metadata?.title) ?? id;
  const thumbnailView = getPrimaryThumbnailView(lockup);
  const badge = extractThumbnailBadge(thumbnailView);
  const kind = classifyPlaylistKind(id, lockup, badge);
  const thumbnailUrl = selectPlaylistThumbnailUrl(thumbnailView);
  const subtitle = extractSubtitle(lockup);
  const videoCountText = kind === 'mix' ? undefined : badge.text;

  return {
    id,
    title,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(videoCountText ? { videoCountText } : {}),
    ...(subtitle ? { subtitle } : {}),
    kind,
  };
}

/** Extracts normalized, deduplicated playlists from a youtubei.js playlists Feed page. */
export function extractUserPlaylistsFromFeed(
  feed: Pick<Mixins.Feed, 'playlists'>,
  seenIds = new Set<string>(),
): UserPlaylist[] {
  const result: UserPlaylist[] = [];
  for (const node of feed.playlists) {
    if (!node.is(YTNodes.LockupView)) continue;
    const mapped = mapUserPlaylistLockup(node);
    if (!mapped || seenIds.has(mapped.id)) continue;
    seenIds.add(mapped.id);
    result.push(mapped);
  }
  return result;
}

/** Fetches the active YouTube account's playlists via WEB FEplaylist_aggregation. */
export async function fetchUserPlaylists(dataSyncId: string): Promise<FetchUserPlaylistsResult> {
  const session = await loadSessionInfo();
  const blockReason = getSessionSyncBlockReason(session);
  if (blockReason) {
    return {
      ok: false,
      reason: 'signed-out',
      error: 'Sign in to YouTube to load your playlists.',
    };
  }
  if (session.dataSyncId !== dataSyncId) {
    return {
      ok: false,
      reason: 'inactive-account',
      error: 'Open this account on YouTube to load its playlists.',
    };
  }

  try {
    const sapisidCookie = await buildSapisidCookie();
    const client = await createWatchLaterClient(
      sapisidCookie,
      session,
      undefined,
      AbortSignal.timeout(LIST_REQUEST_TIMEOUT_MS),
      ClientType.WEB,
    );

    const seenIds = new Set<string>();
    const playlists: UserPlaylist[] = [];
    let feed = await client.getPlaylists();

    if (!feed.page?.contents) {
      bgLogger.warn('Playlists', 'YouTube returned a playlist list response without contents');
      return {
        ok: false,
        reason: 'unavailable',
        error: 'Could not load playlists from YouTube.',
      };
    }

    for (let page = 1; page <= MAX_PLAYLIST_PAGES; page++) {
      playlists.push(...extractUserPlaylistsFromFeed(feed, seenIds));
      if (!feed.has_continuation || page === MAX_PLAYLIST_PAGES) break;
      try {
        feed = await feed.getContinuation();
      } catch (error) {
        bgLogger.warn('Playlists', 'Failed to load next playlist page; returning partial list', error);
        break;
      }
    }

    return { ok: true, playlists };
  } catch (error) {
    bgLogger.warn('Playlists', 'Could not load user playlists from YouTube', error);
    return {
      ok: false,
      reason: 'unavailable',
      error: 'Could not load playlists from YouTube.',
    };
  }
}
