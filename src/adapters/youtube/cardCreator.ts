import type { CachedVideo, NativeCopiedThemedPalette, YtFeedItem } from '../../shared/types';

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
 * from scratch using CachedVideo data.
 */
export function createWatchLaterItem(
  video: CachedVideo,
  themedPalette?: NativeCopiedThemedPalette,
  playlistId?: string,
): YtFeedItem {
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
                    width: video.thumbnailWidth,
                    height: video.thumbnailHeight,
                  },
                ],
              },
              overlays: [
                buildProgressOverlay(video),
                {
                  thumbnailHoverOverlayToggleActionsViewModel: {
                    buttons: buildHoverActions(video, playlistId),
                  },
                },
              ],
            },
          },
          metadata: {
            lockupMetadataViewModel: {
              title: {
                content: video.title,
              },
              metadata: {
                contentMetadataViewModel: {
                  metadataRows: [
                    {
                      metadataParts: [
                        {
                          text: {
                            content: video.authorName,
                            commandRuns: [
                              {
                                startIndex: 0,
                                length: video.authorName.length,
                                onTap: {
                                  innertubeCommand: buildChannelEndpoint(video),
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                    {
                      metadataParts: [
                        {
                          text: {
                            content: video.viewCountText,
                          },
                        },
                        {
                          text: {
                            content: video.publishedTimeText,
                          },
                        },
                      ],
                    },
                  ],
                  delimiter: ' • ',
                },
              },
            },
          },

          rendererContext: {
            accessibilityContext: {
              label: `${video.title} ${video.durationText}`,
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

function buildProgressOverlay(video: CachedVideo) {
  return {
    thumbnailBottomOverlayViewModel: {
      ...(video.percentDurationWatched !== undefined
        ? {
          progressBar: {
            thumbnailOverlayProgressBarViewModel: {
              startPercent: video.percentDurationWatched,
            },
          },
        }
        : {}),
      badges: [
        {
          thumbnailBadgeViewModel: {
            text: video.durationText,
            badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
          },
        },
      ],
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
  return {
    ...buildWebCommand({
      url: video.authorUrl,
      pageType: WEB_PAGE_TYPE_CHANNEL,
      rootVe: ROOT_VE_CHANNEL,
      apiUrl: API_URL_BROWSE,
    }),
    browseEndpoint: {
      ...(video.authorId ? { browseId: video.authorId } : {}),
      canonicalBaseUrl: video.authorUrl,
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

