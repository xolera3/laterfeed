import {
  BADGE_STYLE_DEFAULT,
  WATCH_LATER_PLAYLIST_ID,
  type CachedVideo,
  type ExtractedMenuLabels,
  type NativeCopiedThemedPalette,
  type YtFeedItem,
} from '../../shared/types';
import {
  buildAddToQueueCommand,
  buildChannelEndpoint,
  buildWatchEndpoint,
  buildWebCommand,
} from './commandBuilder';
import { canMoveBetweenPlaylists } from '../../shared/schemas';
import {
  buildArchiveIconUrl,
  MOVED_TO_ARCHIVE_LABEL,
  MOVE_TO_ARCHIVE_LABEL,
} from './archiveAction';
import { buildMenuButton } from './menuCreator';

/** Fallback thumbnail dimensions matching native YouTube LockupView 16:9 ratio */
const DEFAULT_THUMBNAIL_WIDTH = 686;
const DEFAULT_THUMBNAIL_HEIGHT = 386;

/** API route for modifying playlists (add/remove Watch Later videos) */
const API_URL_EDIT_PLAYLIST = '/youtubei/v1/browse/edit_playlist';

/** InnerTube action name to add a video to a playlist */
const ACTION_ADD_VIDEO = 'ACTION_ADD_VIDEO';

/** InnerTube action name to remove a video from a playlist by videoId */
const ACTION_REMOVE_VIDEO_BY_VIDEO_ID = 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID';

const MOVE_TO_ARCHIVE_ICON_URL = buildArchiveIconUrl('#fff');

export interface CreateCardOptions {
  themedPalette?: NativeCopiedThemedPalette;
  playlistId?: string;
  archivePlaylistId?: string;
  movedVideoIds?: ReadonlySet<string>;
  menuLabels?: ExtractedMenuLabels;
}

/**
 * Creates standard YouTube Kevlar video card (lockupViewModel)
 * from scratch using CachedVideo data, trimming missing metadata cleanly.
 */
export function createWatchLaterItem(
  video: CachedVideo,
  options: CreateCardOptions = {},
): YtFeedItem {
  const { themedPalette, playlistId, archivePlaylistId, movedVideoIds, menuLabels } = options;
  const canMoveToArchive = canMoveBetweenPlaylists(
    playlistId ?? WATCH_LATER_PLAYLIST_ID,
    archivePlaylistId ?? '',
  );
  const isMoved = movedVideoIds?.has(video.id) ?? false;

  const overlays = [];
  const progressOverlay = buildProgressOverlay(video);
  if (progressOverlay) {
    overlays.push(progressOverlay);
  }
  overlays.push({
    thumbnailHoverOverlayToggleActionsViewModel: {
      buttons: buildHoverActions(video, playlistId, canMoveToArchive, isMoved),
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
              menuButton: buildMenuButton(video, menuLabels, { canMoveToArchive: canMoveToArchive && !isMoved }),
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

function buildHoverActions(
  video: CachedVideo,
  playlistId: string | undefined,
  canMoveToArchive: boolean,
  isMoved: boolean,
) {
  const actions = [];
  if (!playlistId || playlistId === WATCH_LATER_PLAYLIST_ID) {
    actions.push(buildWatchLaterToggle(video));
  }
  actions.push(buildAddToQueueToggle(video));
  if (canMoveToArchive) {
    actions.push(buildMoveToPlaylistToggle(isMoved));
  }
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
                actions: [buildAddToQueueCommand(video)],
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

function buildMoveToPlaylistToggle(isToggled: boolean) {
  return {
    toggleButtonViewModel: {
      defaultButtonViewModel: {
        buttonViewModel: {
          iconImage: {
            url: MOVE_TO_ARCHIVE_ICON_URL,
            width: 24,
            height: 24,
          },
          accessibilityText: MOVE_TO_ARCHIVE_LABEL,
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
          accessibilityText: MOVED_TO_ARCHIVE_LABEL,
          style: 'BUTTON_VIEW_MODEL_STYLE_OVERLAY_DARK',
          trackingParams: '',
          type: 'BUTTON_VIEW_MODEL_TYPE_TONAL',
          buttonSize: 'BUTTON_VIEW_MODEL_SIZE_COMPACT',
          state: 'BUTTON_VIEW_MODEL_STATE_ACTIVE',
        },
      },
      isToggled,
      trackingParams: '',
    },
  };
}
