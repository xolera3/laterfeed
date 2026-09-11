import { BADGE_STYLE_DEFAULT, type CachedVideo, type NativeCopiedThemedPalette, type YtFeedItem } from '../../shared/types';

/** Fallback thumbnail dimensions matching native YouTube LockupView 16:9 ratio */
const DEFAULT_THUMBNAIL_WIDTH = 686;
const DEFAULT_THUMBNAIL_HEIGHT = 386;

/** Telemetry Root Visual Element ID for video player (`/watch?v=...`) */
const ROOT_VE_WATCH = 3832;

/** Telemetry Root Visual Element ID for channel page (`/@handle`) */
const ROOT_VE_CHANNEL = 3611;

/** InnerTube page type identifier for video watch endpoints */
const WEB_PAGE_TYPE_WATCH = 'WEB_PAGE_TYPE_WATCH';

/** InnerTube page type identifier for channel endpoints */
const WEB_PAGE_TYPE_CHANNEL = 'WEB_PAGE_TYPE_CHANNEL';

/** API route for modifying playlists (add/remove Watch Later videos) */
const API_URL_EDIT_PLAYLIST = '/youtubei/v1/browse/edit_playlist';

/** API route for channel and playlist browse queries */
const API_URL_BROWSE = '/youtubei/v1/browse';

/** API route for creating a video playback queue */
const API_URL_CREATE_PLAYLIST = '/youtubei/v1/playlist/create';

/** System playlist ID for Watch Later */
export const WATCH_LATER_PLAYLIST_ID = 'WL';

/** InnerTube action name to add a video to a playlist */
const ACTION_ADD_VIDEO = 'ACTION_ADD_VIDEO';

/** InnerTube action name to remove a video from a playlist by videoId */
const ACTION_REMOVE_VIDEO_BY_VIDEO_ID = 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID';

/** InnerTube list type identifier for local playback queue */
const LIST_TYPE_QUEUE = 'PLAYLIST_EDIT_LIST_TYPE_QUEUE';

/**
 * Creates standard YouTube Kevlar video card (lockupViewModel)
 * from scratch using CachedVideo data, trimming missing metadata cleanly.
 */
export function createWatchLaterItem(
  video: CachedVideo,
  themedPalette?: NativeCopiedThemedPalette,
  playlistId?: string,
): YtFeedItem {
  const overlays = [];
  const progressOverlay = buildProgressOverlay(video);
  if (progressOverlay) {
    overlays.push(progressOverlay);
  }
  overlays.push({
    thumbnailHoverOverlayToggleActionsViewModel: {
      buttons: buildHoverActions(video, playlistId),
    },
  });

  const metadataRows = buildMetadataRows(video);

  const accessibilityLabel = video.durationText
    ? `${video.title} ${video.durationText}`
    : video.title;

  return {
    richItemRenderer: {
      content: {
        lockupViewModel: {
          contentId: video.id,
          contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
          contentImage: {
            thumbnailViewModel: {
              image: {
                sources: [
                  {
                    url: video.thumbnailUrl,
                    width: video.thumbnailWidth ?? DEFAULT_THUMBNAIL_WIDTH,
                    height: video.thumbnailHeight ?? DEFAULT_THUMBNAIL_HEIGHT,
                  },
                ],
              },
              overlays,
            },
          },
          metadata: {
            lockupMetadataViewModel: {
              title: {
                content: video.title,
              },
              metadata: {
                contentMetadataViewModel: {
                  metadataRows,
                  delimiter: ' • ',
                },
              },
            },
          },

          rendererContext: {
            accessibilityContext: {
              label: accessibilityLabel,
            },
            commandContext: {
              onTap: {
                innertubeCommand: buildWatchEndpoint(video),
              },
            },
          },
          ...(themedPalette ? { themedPalette } : {}),
        },
      },
    },
  };
}

/**
 * Builds metadata rows, dynamically skipping missing author or stats parts
 * to prevent orphaned delimiter bullets (' • ') in Kevlar's contentMetadataViewModel.
 */
function buildMetadataRows(video: CachedVideo) {
  const rows = [];

  // Row 0: Author
  if (video.authorName) {
    const hasChannelLink = Boolean(video.authorUrl || video.authorId);
    rows.push({
      metadataParts: [
        {
          text: {
            content: video.authorName,
            ...(hasChannelLink
              ? {
                  commandRuns: [
                    {
                      startIndex: 0,
                      length: video.authorName.length,
                      onTap: {
                        innertubeCommand: buildChannelEndpoint(video),
                      },
                    },
                  ],
                }
              : {}),
          },
        },
      ],
    });
  }

  // Row 1: Views & Date
  const statsParts = [];
  if (video.viewCountText) {
    statsParts.push({ text: { content: video.viewCountText } });
  }
  if (video.publishedTimeText) {
    statsParts.push({ text: { content: video.publishedTimeText } });
  }

  if (statsParts.length > 0) {
    rows.push({ metadataParts: statsParts });
  }

  return rows;
}

/**
 * Builds progress and duration badge overlay.
 * Returns null if both watch progress and duration are absent, avoiding empty DOM elements.
 */
function buildProgressOverlay(video: CachedVideo) {
  const hasProgressBar = video.percentDurationWatched !== undefined;
  const hasDuration = Boolean(video.durationText);

  if (!hasProgressBar && !hasDuration) {
    return null;
  }

  const badgeStyle = video.badgeStyle ?? BADGE_STYLE_DEFAULT;

  return {
    thumbnailBottomOverlayViewModel: {
      ...(hasProgressBar
        ? {
            progressBar: {
              thumbnailOverlayProgressBarViewModel: {
                startPercent: video.percentDurationWatched,
              },
            },
          }
        : {}),
      badges: hasDuration
        ? [
            {
              thumbnailBadgeViewModel: {
                text: video.durationText!,
                badgeStyle,
              },
            },
          ]
        : [],
    },
  };
}

interface WebCommandOptions {
  url?: string;
  pageType?: string;
  rootVe?: number;
  apiUrl?: string;
  sendPost?: boolean;
}

function buildWebCommand(options: WebCommandOptions) {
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

function buildWatchEndpoint(video: CachedVideo) {
  return {
    ...buildWebCommand({ url: `/watch?v=${video.id}`, pageType: WEB_PAGE_TYPE_WATCH, rootVe: ROOT_VE_WATCH }),
    watchEndpoint: {
      videoId: video.id,
    },
  };
}

function buildChannelEndpoint(video: CachedVideo) {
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

function buildHoverActions(video: CachedVideo, playlistId?: string) {
  const actions = [];
  if (!playlistId || playlistId === WATCH_LATER_PLAYLIST_ID) {
    actions.push(buildWatchLaterToggle(video));
  }
  actions.push(buildAddToQueueToggle(video));
  return actions;
}

function buildWatchLaterToggle(video: CachedVideo) {
  return {
    toggleButtonViewModel: {
      defaultButtonViewModel: {
        buttonViewModel: {
          iconName: 'WATCH_LATER',
          onTap: {
            innertubeCommand: {
              ...buildWebCommand({ apiUrl: API_URL_EDIT_PLAYLIST, sendPost: true }),
              playlistEditEndpoint: {
                playlistId: WATCH_LATER_PLAYLIST_ID,
                actions: [
                  {
                    addedVideoId: video.id,
                    action: ACTION_ADD_VIDEO,
                  },
                ],
              },
            },
          },
          accessibilityText: 'Watch later',
          style: 'BUTTON_VIEW_MODEL_STYLE_OVERLAY_DARK',
          trackingParams: '',
          type: 'BUTTON_VIEW_MODEL_TYPE_TONAL',
          buttonSize: 'BUTTON_VIEW_MODEL_SIZE_COMPACT',
          state: 'BUTTON_VIEW_MODEL_STATE_ACTIVE',
        },
      },
      toggledButtonViewModel: {
        buttonViewModel: {
          iconName: 'CHECK',
          onTap: {
            innertubeCommand: {
              ...buildWebCommand({ apiUrl: API_URL_EDIT_PLAYLIST, sendPost: true }),
              playlistEditEndpoint: {
                playlistId: WATCH_LATER_PLAYLIST_ID,
                actions: [
                  {
                    action: ACTION_REMOVE_VIDEO_BY_VIDEO_ID,
                    removedVideoId: video.id,
                  },
                ],
              },
            },
          },
          accessibilityText: 'Added',
          style: 'BUTTON_VIEW_MODEL_STYLE_OVERLAY_DARK',
          trackingParams: '',
          type: 'BUTTON_VIEW_MODEL_TYPE_TONAL',
          buttonSize: 'BUTTON_VIEW_MODEL_SIZE_COMPACT',
          state: 'BUTTON_VIEW_MODEL_STATE_ACTIVE',
        },
      },
      isToggled: true,
      trackingParams: '',
    },
  };
}

function buildAddToQueueToggle(video: CachedVideo) {
  return {
    toggleButtonViewModel: {
      defaultButtonViewModel: {
        buttonViewModel: {
          iconName: 'ADD_TO_QUEUE_TAIL',
          onTap: {
            innertubeCommand: {
              ...buildWebCommand({ sendPost: true }),
              signalServiceEndpoint: {
                signal: 'CLIENT_SIGNAL',
                actions: [
                  {
                    addToPlaylistCommand: {
                      openMiniplayer: true,
                      videoId: video.id,
                      listType: LIST_TYPE_QUEUE,
                      onCreateListCommand: {
                        ...buildWebCommand({ apiUrl: API_URL_CREATE_PLAYLIST, sendPost: true }),
                        createPlaylistServiceEndpoint: {
                          videoIds: [video.id],
                          params: 'CAQ%3D',
                        },
                      },
                      videoIds: [video.id],
                      videoCommand: buildWatchEndpoint(video),
                    },
                  },
                ],
              },
            },
          },
          accessibilityText: 'Add to queue',
          style: 'BUTTON_VIEW_MODEL_STYLE_OVERLAY_DARK',
          trackingParams: '',
          type: 'BUTTON_VIEW_MODEL_TYPE_TONAL',
          buttonSize: 'BUTTON_VIEW_MODEL_SIZE_COMPACT',
          state: 'BUTTON_VIEW_MODEL_STATE_ACTIVE',
        },
      },
      toggledButtonViewModel: {
        buttonViewModel: {
          iconName: 'CHECK',
          accessibilityText: 'Added',
          style: 'BUTTON_VIEW_MODEL_STYLE_OVERLAY_DARK',
          trackingParams: '',
          type: 'BUTTON_VIEW_MODEL_TYPE_TONAL',
          buttonSize: 'BUTTON_VIEW_MODEL_SIZE_COMPACT',
          state: 'BUTTON_VIEW_MODEL_STATE_ACTIVE',
        },
      },
      isToggled: false,
      trackingParams: '',
    },
  };
}

