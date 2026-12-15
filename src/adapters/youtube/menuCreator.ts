import { BADGE_STYLE_LIVE, type CachedVideo, type ExtractedMenuLabels } from '../../shared/types';
import { buildAddToQueueCommand, buildWebCommand } from './commandBuilder';
import {
  buildArchiveIconUrl,
  MOVE_MENU_TARGET_ID_PREFIX,
  MOVE_TO_ARCHIVE_LABEL,
} from './archiveAction';

const ARCHIVE_LIGHT_ICON_URL = buildArchiveIconUrl('#0f0f0f');
const ARCHIVE_DARK_ICON_URL = buildArchiveIconUrl('#f1f1f1');

/**
 * Checks whether a video is a live stream (currently broadcasting).
 */
export function isLiveVideo(video: CachedVideo): boolean {
  return (
    video.badgeStyle === BADGE_STYLE_LIVE ||
    video.durationText?.trim().toUpperCase() === 'LIVE'
  );
}

/** API endpoint for share entity panel modal */
const API_URL_SHARE_PANEL = '/youtubei/v1/share/get_share_panel';

/** Offline download action static parameters */
const DOWNLOAD_ACTION_PARAMS = 'CAIQAA%3D%3D';

/** Playlist bottom sheet panel identifier */
const PANEL_ID_ADD_TO_PLAYLIST = 'PAadd_to_playlist';

/** UI type identifier for YouTube sheet element */
const UI_TYPE_SHEET = 264491;

/** Protobuf wire tag: field 1, wire type 2 (length-delimited) */
const PROTO_TAG_FIELD_1_LEN_DELIMITED = 0x0a;

/** Protobuf varint bytes for field 111, wire type 2 (111 << 3 | 2 = 890 -> [0xfa, 0x06]) */
const PROTO_TAG_FIELD_111_BYTE_1 = 0xfa;
const PROTO_TAG_FIELD_111_BYTE_2 = 0x06;

export const DEFAULT_MENU_LABELS: Required<ExtractedMenuLabels> = {
  moreActions: 'More actions',
  addToQueue: 'Add to queue',
  saveToPlaylist: 'Save to playlist',
  share: 'Share',
};

/**
 * Encodes Uint8Array bytes to RFC 4648 §5 URL-safe Base64 (`+` -> `-`, `/` -> `_`).
 */
function bytesToUrlSafeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Generates percent-encoded URL-safe Base64 Protobuf entity for `/share/get_share_panel`.
 * Wire layout: field 1 (0x0a), length varint, video ID UTF-8 bytes.
 */
export function buildShareEntity(videoId: string): string {
  const idBytes = new TextEncoder().encode(videoId);
  const buf = new Uint8Array(2 + idBytes.length);
  buf[0] = PROTO_TAG_FIELD_1_LEN_DELIMITED;
  buf[1] = idBytes.length;
  buf.set(idBytes, 2);
  return encodeURIComponent(bytesToUrlSafeBase64(buf));
}

/**
 * Generates percent-encoded URL-safe Base64 Protobuf parameters for `PAadd_to_playlist` panel.
 * Wire layout: field 111 varint (0xfa, 0x06), inner length, field 1 (0x0a), length, video ID UTF-8 bytes.
 */
export function buildPlaylistSheetParams(videoId: string): string {
  const idBytes = new TextEncoder().encode(videoId);
  const innerLen = 2 + idBytes.length;
  const buf = new Uint8Array(3 + innerLen);
  buf[0] = PROTO_TAG_FIELD_111_BYTE_1;
  buf[1] = PROTO_TAG_FIELD_111_BYTE_2;
  buf[2] = innerLen;
  buf[3] = PROTO_TAG_FIELD_1_LEN_DELIMITED;
  buf[4] = idBytes.length;
  buf.set(idBytes, 5);
  return encodeURIComponent(bytesToUrlSafeBase64(buf));
}

function buildQueueMenuItem(video: CachedVideo, label: string) {
  return {
    listItemViewModel: {
      title: { content: label },
      leadingImage: {
        sources: [
          {
            clientResource: {
              imageName: 'ADD_TO_QUEUE_TAIL',
            },
          },
        ],
      },
      rendererContext: {
        commandContext: {
          onTap: {
            innertubeCommand: {
              ...buildWebCommand({ sendPost: true }),
              signalServiceEndpoint: {
                signal: 'CLIENT_SIGNAL',
                actions: [buildAddToQueueCommand(video)],
              },
            },
          },
        },
      },
    },
  };
}

function buildSaveToPlaylistMenuItem(video: CachedVideo, label: string) {
  return {
    listItemViewModel: {
      title: { content: label },
      leadingImage: {
        sources: [
          {
            clientResource: {
              imageName: 'BOOKMARK_BORDER',
            },
          },
        ],
      },
      rendererContext: {
        commandContext: {
          onTap: {
            innertubeCommand: {
              commandMetadata: {
                interactionLoggingCommandMetadata: {
                  screenVisualElement: {
                    uiType: UI_TYPE_SHEET,
                  },
                },
              },
              showSheetCommand: {
                panelLoadingStrategy: {
                  requestTemplate: {
                    panelId: PANEL_ID_ADD_TO_PLAYLIST,
                    params: buildPlaylistSheetParams(video.id),
                  },
                  screenVe: UI_TYPE_SHEET,
                },
                contextualSheetPresentationConfig: {
                  expandToFullWidth: true,
                },
              },
            },
          },
        },
      },
    },
  };
}

function buildDownloadMenuItem(video: CachedVideo) {
  return {
    downloadListItemViewModel: {
      rendererContext: {
        commandContext: {
          onTap: {
            innertubeCommand: {
              offlineVideoEndpoint: {
                videoId: video.id,
                onAddCommand: {
                  getDownloadActionCommand: {
                    videoId: video.id,
                    params: DOWNLOAD_ACTION_PARAMS,
                    isCrossDeviceDownload: false,
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function buildShareMenuItem(video: CachedVideo, label: string) {
  return {
    listItemViewModel: {
      title: { content: label },
      leadingImage: {
        sources: [
          {
            clientResource: {
              imageName: 'SHARE',
            },
          },
        ],
      },
      rendererContext: {
        commandContext: {
          onTap: {
            innertubeCommand: {
              ...buildWebCommand({ apiUrl: API_URL_SHARE_PANEL, sendPost: true }),
              shareEntityServiceEndpoint: {
                serializedShareEntity: buildShareEntity(video.id),
                commands: [
                  {
                    openPopupAction: {
                      popup: {
                        unifiedSharePanelRenderer: {
                          showLoadingSpinner: true,
                        },
                      },
                      popupType: 'DIALOG',
                      beReused: true,
                    },
                  },
                ],
              },
            },
          },
        },
      },
    },
  };
}

export interface BuildMenuOptions {
  canMoveToArchive?: boolean;
}

function buildMoveToArchiveMenuItem(video: CachedVideo) {
  return {
    listItemViewModel: {
      title: { content: MOVE_TO_ARCHIVE_LABEL },
      targetId: `${MOVE_MENU_TARGET_ID_PREFIX}${video.id}`,
      themedLeadingImage: {
        image: {
          sources: [{ url: ARCHIVE_LIGHT_ICON_URL, width: 24, height: 24 }],
        },
        darkThemeImage: {
          sources: [{ url: ARCHIVE_DARK_ICON_URL, width: 24, height: 24 }],
        },
      },
      // Supply a client-only no-op command so Wiz renders the item as interactive and keyboard-focusable;
      // archiveActionHandler intercepts the click in capture phase.
      rendererContext: {
        commandContext: {
          onTap: {
            innertubeCommand: {
              signalServiceEndpoint: {
                signal: 'CLIENT_SIGNAL',
                actions: [],
              },
            },
          },
        },
      },
    },
  };
}

/**
 * Builds standard 3-dots overflow menu button matching desktop Kevlar lockupViewModel.
 */
export function buildMenuButton(
  video: CachedVideo,
  labels?: ExtractedMenuLabels,
  options?: BuildMenuOptions,
) {
  const moreActions = labels?.moreActions ?? DEFAULT_MENU_LABELS.moreActions;
  const addToQueue = labels?.addToQueue ?? DEFAULT_MENU_LABELS.addToQueue;
  const saveToPlaylist = labels?.saveToPlaylist ?? DEFAULT_MENU_LABELS.saveToPlaylist;
  const share = labels?.share ?? DEFAULT_MENU_LABELS.share;

  const listItems: Array<Record<string, unknown>> = [
    buildQueueMenuItem(video, addToQueue),
    buildSaveToPlaylistMenuItem(video, saveToPlaylist),
  ];

  if (options?.canMoveToArchive) {
    listItems.push(buildMoveToArchiveMenuItem(video));
  }

  if (!isLiveVideo(video)) {
    listItems.push(buildDownloadMenuItem(video));
  }

  listItems.push(buildShareMenuItem(video, share));

  return {
    buttonViewModel: {
      iconName: 'MORE_VERT',
      accessibilityText: moreActions,
      style: 'BUTTON_VIEW_MODEL_STYLE_MONO',
      trackingParams: '',
      type: 'BUTTON_VIEW_MODEL_TYPE_TEXT',
      buttonSize: 'BUTTON_VIEW_MODEL_SIZE_DEFAULT',
      state: 'BUTTON_VIEW_MODEL_STATE_ACTIVE',
      onTap: {
        innertubeCommand: {
          showSheetCommand: {
            panelLoadingStrategy: {
              inlineContent: {
                sheetViewModel: {
                  content: {
                    listViewModel: {
                      listItems,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}
