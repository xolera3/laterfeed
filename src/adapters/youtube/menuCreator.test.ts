import { describe, it, expect } from 'vitest';
import {
  buildMenuButton,
  buildShareEntity,
  buildPlaylistSheetParams,
  DEFAULT_MENU_LABELS,
  isLiveVideo,
} from './menuCreator';
import { BADGE_STYLE_LIVE, type CachedVideo, type ExtractedMenuLabels } from '../../shared/types';

const mockVideo: CachedVideo = {
  id: '8OCtOlDPdd8',
  title: 'Test Video',
  thumbnailUrl: 'https://i.ytimg.com/vi/8OCtOlDPdd8/hqdefault.jpg',
};

describe('menuCreator', () => {
  describe('Protobuf Encoders', () => {
    it('generates exact percent-encoded URL-safe Base64 share entity matching native YouTube', () => {
      // 8OCtOlDPdd8 in native capture produces Cgs4T0N0T2xEUGRkOA%3D%3D
      const entity = buildShareEntity('8OCtOlDPdd8');
      expect(entity).toBe('Cgs4T0N0T2xEUGRkOA%3D%3D');

      // Video ID with hyphens/underscores
      const entityHyphen = buildShareEntity('2z2bJTp-Xyw');
      expect(entityHyphen).toBe('CgsyejJiSlRwLVh5dw%3D%3D');
    });

    it('generates exact percent-encoded URL-safe Base64 playlist sheet params matching native YouTube', () => {
      // 8OCtOlDPdd8 in native capture produces -gYNCgs4T0N0T2xEUGRkOA%3D%3D
      const params1 = buildPlaylistSheetParams('8OCtOlDPdd8');
      expect(params1).toBe('-gYNCgs4T0N0T2xEUGRkOA%3D%3D');

      // 2z2bJTp-Xyw in native capture produces -gYNCgsyejJiSlRwLVh5dw%3D%3D
      const params2 = buildPlaylistSheetParams('2z2bJTp-Xyw');
      expect(params2).toBe('-gYNCgsyejJiSlRwLVh5dw%3D%3D');
    });
  });

  describe('buildMenuButton', () => {
    it('creates buttonViewModel with MORE_VERT icon and native desktop styles', () => {
      const menu = buildMenuButton(mockVideo);
      const btn = menu.buttonViewModel;

      expect(btn.iconName).toBe('MORE_VERT');
      expect(btn.accessibilityText).toBe(DEFAULT_MENU_LABELS.moreActions);
      expect(btn.style).toBe('BUTTON_VIEW_MODEL_STYLE_MONO');
      expect(btn.type).toBe('BUTTON_VIEW_MODEL_TYPE_TEXT');
      expect(btn.buttonSize).toBe('BUTTON_VIEW_MODEL_SIZE_DEFAULT');
      expect(btn.state).toBe('BUTTON_VIEW_MODEL_STATE_ACTIVE');
    });

    it('contains exactly 4 expected dropdown menu items', () => {
      const menu = buildMenuButton(mockVideo);
      const listItems = (
        menu.buttonViewModel.onTap.innertubeCommand.showSheetCommand
          .panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel
          .listItems
      ) as any[];

      expect(listItems).toHaveLength(4);

      // Item 0: Add to Queue
      const item0 = listItems[0];
      expect('listItemViewModel' in item0).toBe(true);
      if ('listItemViewModel' in item0) {
        expect(item0.listItemViewModel.title.content).toBe(DEFAULT_MENU_LABELS.addToQueue);
        expect(item0.listItemViewModel.leadingImage.sources[0].clientResource.imageName).toBe('ADD_TO_QUEUE_TAIL');
        const cmd = item0.listItemViewModel.rendererContext.commandContext.onTap.innertubeCommand;
        expect('signalServiceEndpoint' in cmd).toBe(true);
        if ('signalServiceEndpoint' in cmd) {
          expect(cmd.signalServiceEndpoint.actions[0].addToPlaylistCommand.videoId).toBe('8OCtOlDPdd8');
        }
      }

      // Item 1: Save to Playlist
      const item1 = listItems[1];
      expect('listItemViewModel' in item1).toBe(true);
      if ('listItemViewModel' in item1) {
        expect(item1.listItemViewModel.title.content).toBe(DEFAULT_MENU_LABELS.saveToPlaylist);
        expect(item1.listItemViewModel.leadingImage.sources[0].clientResource.imageName).toBe('BOOKMARK_BORDER');
        const cmd = item1.listItemViewModel.rendererContext.commandContext.onTap.innertubeCommand;
        expect('showSheetCommand' in cmd).toBe(true);
        if ('showSheetCommand' in cmd) {
          expect(cmd.showSheetCommand.panelLoadingStrategy.requestTemplate.panelId).toBe('PAadd_to_playlist');
          expect(cmd.showSheetCommand.panelLoadingStrategy.requestTemplate.params).toBe('-gYNCgs4T0N0T2xEUGRkOA%3D%3D');
        }
      }

      // Item 2: Download
      const item2 = listItems[2];
      expect('downloadListItemViewModel' in item2).toBe(true);
      if ('downloadListItemViewModel' in item2) {
        expect(item2.downloadListItemViewModel.rendererContext.commandContext.onTap.innertubeCommand.offlineVideoEndpoint.videoId).toBe('8OCtOlDPdd8');
        expect(item2.downloadListItemViewModel.rendererContext.commandContext.onTap.innertubeCommand.offlineVideoEndpoint.onAddCommand.getDownloadActionCommand.params).toBe('CAIQAA%3D%3D');
      }

      // Item 3: Share
      const item3 = listItems[3];
      expect('listItemViewModel' in item3).toBe(true);
      if ('listItemViewModel' in item3) {
        expect(item3.listItemViewModel.title.content).toBe(DEFAULT_MENU_LABELS.share);
        expect(item3.listItemViewModel.leadingImage.sources[0].clientResource.imageName).toBe('SHARE');
        const cmd = item3.listItemViewModel.rendererContext.commandContext.onTap.innertubeCommand;
        expect('shareEntityServiceEndpoint' in cmd).toBe(true);
        if ('shareEntityServiceEndpoint' in cmd) {
          expect(cmd.shareEntityServiceEndpoint.serializedShareEntity).toBe('Cgs4T0N0T2xEUGRkOA%3D%3D');
          expect(cmd.shareEntityServiceEndpoint.commands[0].openPopupAction.popup.unifiedSharePanelRenderer.showLoadingSpinner).toBe(true);
        }
      }
    });

    it('applies custom extracted menu labels when provided', () => {
      const customLabels: ExtractedMenuLabels = {
        moreActions: 'More actions',
        addToQueue: 'Add to queue',
        saveToPlaylist: 'Save to playlist',
        share: 'Share',
      };

      const menu = buildMenuButton(mockVideo, customLabels);
      const btn = menu.buttonViewModel;
      expect(btn.accessibilityText).toBe('More actions');

      const listItems = (
        btn.onTap.innertubeCommand.showSheetCommand.panelLoadingStrategy
          .inlineContent.sheetViewModel.content.listViewModel.listItems
      ) as any[];

      const it0 = listItems[0];
      const it1 = listItems[1];
      const it3 = listItems[3];

      expect('listItemViewModel' in it0).toBe(true);
      if ('listItemViewModel' in it0) {
        expect(it0.listItemViewModel.title.content).toBe('Add to queue');
      }

      expect('listItemViewModel' in it1).toBe(true);
      if ('listItemViewModel' in it1) {
        expect(it1.listItemViewModel.title.content).toBe('Save to playlist');
      }

      expect('listItemViewModel' in it3).toBe(true);
      if ('listItemViewModel' in it3) {
        expect(it3.listItemViewModel.title.content).toBe('Share');
      }
    });

    it('omits download menu item for live stream videos (badgeStyle)', () => {
      const liveVideo: CachedVideo = {
        ...mockVideo,
        badgeStyle: BADGE_STYLE_LIVE,
        durationText: 'LIVE',
      };
      const menu = buildMenuButton(liveVideo);
      const listItems =
        menu.buttonViewModel.onTap.innertubeCommand.showSheetCommand
          .panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel
          .listItems;

      expect(listItems).toHaveLength(3);
      expect(listItems.some((item) => 'downloadListItemViewModel' in item)).toBe(false);
      // Items are Queue, Save to Playlist, Share
      expect('listItemViewModel' in listItems[0]).toBe(true);
      expect('listItemViewModel' in listItems[1]).toBe(true);
      expect('listItemViewModel' in listItems[2]).toBe(true);
    });

    it('omits download menu item for live stream videos (durationText only)', () => {
      const liveVideo: CachedVideo = {
        ...mockVideo,
        durationText: 'live',
      };
      const menu = buildMenuButton(liveVideo);
      const listItems =
        menu.buttonViewModel.onTap.innertubeCommand.showSheetCommand
          .panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel
          .listItems;

      expect(listItems).toHaveLength(3);
      expect(listItems.some((item) => 'downloadListItemViewModel' in item)).toBe(false);
    });

    it('includes Move to archive playlist item when canMoveToArchive is true', () => {
      const menu = buildMenuButton(mockVideo, undefined, { canMoveToArchive: true });
      const listItems = (
        menu.buttonViewModel.onTap.innertubeCommand.showSheetCommand
          .panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel
          .listItems
      ) as any[];

      expect(listItems).toHaveLength(5);
      const moveItem = listItems[2].listItemViewModel;
      expect(moveItem.title.content).toBe('Move to playlist');
      expect(moveItem.targetId).toBe(`ytwl-move-to-archive:${mockVideo.id}`);
      expect(moveItem.themedLeadingImage.image.sources[0].url).toMatch(/^data:image\/svg\+xml,/);
      expect(moveItem.themedLeadingImage.darkThemeImage.sources[0].url).toMatch(/^data:image\/svg\+xml,/);
      expect(moveItem.rendererContext).toEqual({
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
      });
    });
  });

  describe('isLiveVideo', () => {
    it('returns true when badgeStyle is BADGE_STYLE_LIVE', () => {
      expect(isLiveVideo({ ...mockVideo, badgeStyle: BADGE_STYLE_LIVE })).toBe(true);
    });

    it('returns true when durationText is LIVE (case-insensitive)', () => {
      expect(isLiveVideo({ ...mockVideo, durationText: 'LIVE' })).toBe(true);
      expect(isLiveVideo({ ...mockVideo, durationText: 'live' })).toBe(true);
      expect(isLiveVideo({ ...mockVideo, durationText: '  LIVE  ' })).toBe(true);
    });

    it('returns false for standard non-live videos', () => {
      expect(isLiveVideo(mockVideo)).toBe(false);
      expect(isLiveVideo({ ...mockVideo, durationText: '10:00' })).toBe(false);
      expect(isLiveVideo({ ...mockVideo, badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT' })).toBe(false);
    });
  });
});
