import type { CachedVideo } from '../../shared/types';

/** Telemetry Root Visual Element ID for video player (`/watch?v=...`) */
export const ROOT_VE_WATCH = 3832;

/** Telemetry Root Visual Element ID for channel page (`/@handle`) */
export const ROOT_VE_CHANNEL = 3611;

/** InnerTube page type identifier for video watch endpoints */
export const WEB_PAGE_TYPE_WATCH = 'WEB_PAGE_TYPE_WATCH';

/** InnerTube page type identifier for channel endpoints */
export const WEB_PAGE_TYPE_CHANNEL = 'WEB_PAGE_TYPE_CHANNEL';

/** API route for channel and playlist browse queries */
export const API_URL_BROWSE = '/youtubei/v1/browse';

/** API route for creating a video playback queue */
export const API_URL_CREATE_PLAYLIST = '/youtubei/v1/playlist/create';

/** InnerTube list type identifier for local playback queue */
export const LIST_TYPE_QUEUE = 'PLAYLIST_EDIT_LIST_TYPE_QUEUE';

/** Local queue creation static parameters */
export const CREATE_QUEUE_PARAMS = 'CAQ%3D';

export interface WebCommandOptions {
  url?: string;
  pageType?: string;
  rootVe?: number;
  apiUrl?: string;
  sendPost?: boolean;
}

/**
 * Builds YouTube Kevlar webCommandMetadata wrapper.
 */
export function buildWebCommand(options: WebCommandOptions) {
  return {
    commandMetadata: {
      webCommandMetadata: {
        ...(options.url !== undefined ? { url: options.url } : {}),
        ...(options.pageType !== undefined ? { webPageType: options.pageType } : {}),
        ...(options.rootVe !== undefined ? { rootVe: options.rootVe } : {}),
        ...(options.apiUrl !== undefined ? { apiUrl: options.apiUrl } : {}),
        ...(options.sendPost !== undefined ? { sendPost: options.sendPost } : {}),
      },
    },
  };
}

/**
 * Builds video watch navigation endpoint.
 */
export function buildWatchEndpoint(video: CachedVideo) {
  return {
    ...buildWebCommand({ url: `/watch?v=${video.id}`, pageType: WEB_PAGE_TYPE_WATCH, rootVe: ROOT_VE_WATCH }),
    watchEndpoint: {
      videoId: video.id,
    },
  };
}

/**
 * Builds channel page navigation endpoint.
 */
export function buildChannelEndpoint(video: CachedVideo) {
  const url = video.authorUrl || (video.authorId ? `/channel/${video.authorId}` : '');
  return {
    ...buildWebCommand({
      url,
      pageType: WEB_PAGE_TYPE_CHANNEL,
      rootVe: ROOT_VE_CHANNEL,
      apiUrl: API_URL_BROWSE,
    }),
    browseEndpoint: {
      ...(video.authorId ? { browseId: video.authorId } : {}),
      ...(url ? { canonicalBaseUrl: url } : {}),
    },
  };
}

/**
 * Builds shared addToPlaylistCommand for adding a video to the local playback queue.
 * Used by both the hover overlay action button and the 3-dots dropdown menu.
 */
export function buildAddToQueueCommand(video: CachedVideo) {
  return {
    addToPlaylistCommand: {
      openMiniplayer: true,
      videoId: video.id,
      listType: LIST_TYPE_QUEUE,
      onCreateListCommand: {
        ...buildWebCommand({ apiUrl: API_URL_CREATE_PLAYLIST, sendPost: true }),
        createPlaylistServiceEndpoint: {
          videoIds: [video.id],
          params: CREATE_QUEUE_PARAMS,
        },
      },
      videoIds: [video.id],
      videoCommand: buildWatchEndpoint(video),
    },
  };
}
