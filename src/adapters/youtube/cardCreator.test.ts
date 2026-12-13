import { describe, it, expect } from 'vitest';
import { createWatchLaterItem } from './cardCreator';
import type { CachedVideo } from '../../shared/types';

const testVideo: CachedVideo = {
  id: 'wl_abc123',
  title: 'Watch Later Test Video',
  thumbnailUrl: 'https://i.ytimg.com/vi/wl_abc123/hqdefault.jpg',
  thumbnailWidth: 360,
  thumbnailHeight: 202,
  durationText: '15:30',
  authorName: 'Test Channel',
  authorUrl: '/channel/UC_TEST',
  authorId: 'UC_TEST',
  viewCountText: '500K views',
  publishedTimeText: '3 days ago',
  percentDurationWatched: 45,
};

describe('cardCreator', () => {
  describe('createWatchLaterItem', () => {
    it('constructs a valid richItemRenderer with lockupViewModel structure matching CachedVideo data', () => {
      const result = createWatchLaterItem(testVideo, { themedPalette: { darkThemePalette: {} } }) as any;

      expect(result).not.toBeNull();
      expect(result.richItemRenderer).toBeDefined();

      const lvm = result.richItemRenderer.content.lockupViewModel;
      expect(lvm).toBeDefined();
      expect(lvm.contentId).toBe('wl_abc123');
      expect(lvm.contentType).toBe('LOCKUP_CONTENT_TYPE_VIDEO');

      // Metadata
      const metadata = lvm.metadata.lockupMetadataViewModel;
      expect(metadata.title.content).toBe('Watch Later Test Video');

      const contentMetadata = metadata.metadata.contentMetadataViewModel;
      expect(contentMetadata.metadataRows[0].metadataParts[0].text.content).toBe('Test Channel');
      expect(contentMetadata.metadataRows[0].metadataParts[0].text.commandRuns[0].onTap.innertubeCommand.browseEndpoint.browseId).toBe('UC_TEST');
      expect(contentMetadata.metadataRows[1].metadataParts[0].text.content).toBe('500K views');
      expect(contentMetadata.metadataRows[1].metadataParts[1].text.content).toBe('3 days ago');

      // Video Thumbnail
      const imageSources = lvm.contentImage.thumbnailViewModel.image.sources;
      expect(imageSources[0].url).toBe('https://i.ytimg.com/vi/wl_abc123/hqdefault.jpg');
      expect(imageSources[0].width).toBe(360);
      expect(imageSources[0].height).toBe(202);

      // Duration & ProgressBar Overlays
      const overlays = lvm.contentImage.thumbnailViewModel.overlays;
      const bottomOverlay = overlays.find((o: any) => o.thumbnailBottomOverlayViewModel !== undefined).thumbnailBottomOverlayViewModel;
      expect(bottomOverlay.badges[0].thumbnailBadgeViewModel.text).toBe('15:30');
      expect(bottomOverlay.progressBar.thumbnailOverlayProgressBarViewModel.startPercent).toBe(45);

      // Watch Endpoint (via rendererContext — no itemPlayback to avoid broken inline preview)
      expect(lvm.itemPlayback).toBeUndefined();
      expect(lvm.rendererContext.commandContext.onTap.innertubeCommand.watchEndpoint.videoId).toBe('wl_abc123');

      // Themed Palette
      expect(lvm.themedPalette).toBeDefined();
      expect(lvm.themedPalette.darkThemePalette).toBeDefined();
    });

    it('includes hover overlay toggle actions with commandMetadata on all buttons', () => {
      const result = createWatchLaterItem(testVideo) as any;
      const lvm = result.richItemRenderer.content.lockupViewModel;

      const overlays = lvm.contentImage.thumbnailViewModel.overlays;
      const hoverOverlay = overlays.find(
        (o: any) => o.thumbnailHoverOverlayToggleActionsViewModel !== undefined
      );

      expect(hoverOverlay).toBeDefined();
      const viewModel = hoverOverlay.thumbnailHoverOverlayToggleActionsViewModel;
      expect(viewModel.buttons).toHaveLength(2);

      // Watch Later Toggle Button
      const wlButton = viewModel.buttons[0].toggleButtonViewModel;
      expect(wlButton.isToggled).toBe(true);
      expect(wlButton.trackingParams).toBeDefined();

      const wlDefault = wlButton.defaultButtonViewModel.buttonViewModel;
      expect(wlDefault.iconName).toBe('WATCH_LATER');
      expect(wlDefault.accessibilityText).toBe('Watch later');
      expect(wlDefault.onTap.innertubeCommand.commandMetadata.webCommandMetadata.sendPost).toBe(true);
      expect(wlDefault.onTap.innertubeCommand.commandMetadata.webCommandMetadata.apiUrl).toBe('/youtubei/v1/browse/edit_playlist');
      expect(wlDefault.onTap.innertubeCommand.playlistEditEndpoint.actions[0].addedVideoId).toBe('wl_abc123');

      const wlToggled = wlButton.toggledButtonViewModel.buttonViewModel;
      expect(wlToggled.iconName).toBe('CHECK');
      expect(wlToggled.onTap.innertubeCommand.commandMetadata.webCommandMetadata.sendPost).toBe(true);
      expect(wlToggled.onTap.innertubeCommand.playlistEditEndpoint.actions[0].removedVideoId).toBe('wl_abc123');

      // Add to Queue Toggle Button
      const queueButton = viewModel.buttons[1].toggleButtonViewModel;
      expect(queueButton.isToggled).toBe(false);
      expect(queueButton.trackingParams).toBeDefined();

      const qDefault = queueButton.defaultButtonViewModel.buttonViewModel;
      expect(qDefault.iconName).toBe('ADD_TO_QUEUE_TAIL');
      expect(qDefault.accessibilityText).toBe('Add to queue');
      expect(qDefault.onTap.innertubeCommand.commandMetadata.webCommandMetadata.sendPost).toBe(true);
      expect(qDefault.onTap.innertubeCommand.signalServiceEndpoint.actions[0].addToPlaylistCommand.videoId).toBe('wl_abc123');
    });

    it('includes commandMetadata on rendererContext (no itemPlayback)', () => {
      const result = createWatchLaterItem(testVideo) as any;
      const lvm = result.richItemRenderer.content.lockupViewModel;

      const rcCmd = lvm.rendererContext.commandContext.onTap.innertubeCommand;
      expect(rcCmd.commandMetadata.webCommandMetadata.url).toBe('/watch?v=wl_abc123');
      expect(rcCmd.commandMetadata.webCommandMetadata.webPageType).toBe('WEB_PAGE_TYPE_WATCH');

      expect(lvm.rendererContext.accessibilityContext.label).toBe('Watch Later Test Video 15:30');

      expect(lvm.itemPlayback).toBeUndefined();
    });

    it('falls back to empty string for missing channel details', () => {
      const minimalVideo: CachedVideo = {
        id: 'wl_min',
        title: 'Minimal Title',
        thumbnailUrl: 'https://wl_min.jpg',
        thumbnailWidth: 360,
        thumbnailHeight: 202,
        durationText: '1:00',
        authorName: 'Min Channel',
        authorUrl: '/c/min',
        viewCountText: '10 views',
        publishedTimeText: '1h ago',
      };

      const result = createWatchLaterItem(minimalVideo) as any;
      const lvm = result.richItemRenderer.content.lockupViewModel;

      const metadata = lvm.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel;
      expect(metadata.metadataRows[0].metadataParts[0].text.commandRuns[0].onTap.innertubeCommand.browseEndpoint.browseId).toBeUndefined();
    });

    it('omits Watch Later toggle for non-WL playlists', () => {
      const result = createWatchLaterItem(testVideo, { playlistId: 'PL1234' }) as any;
      const lvm = result.richItemRenderer.content.lockupViewModel;

      const overlays = lvm.contentImage.thumbnailViewModel.overlays;
      const hoverOverlay = overlays.find(
        (o: any) => o.thumbnailHoverOverlayToggleActionsViewModel !== undefined
      );

      expect(hoverOverlay).toBeDefined();
      const viewModel = hoverOverlay.thumbnailHoverOverlayToggleActionsViewModel;
      expect(viewModel.buttons).toHaveLength(1);

      const qDefault = viewModel.buttons[0].toggleButtonViewModel.defaultButtonViewModel.buttonViewModel;
      expect(qDefault.iconName).toBe('ADD_TO_QUEUE_TAIL');
    });

    it('includes Move to archive button and menu item only when valid archivePlaylistId is provided', () => {
      const result = createWatchLaterItem(testVideo, {
        playlistId: 'WL',
        archivePlaylistId: 'PL_ARCHIVE',
      }) as any;
      const lvm = result.richItemRenderer.content.lockupViewModel;
      const hoverOverlay = lvm.contentImage.thumbnailViewModel.overlays.find(
        (o: any) => o.thumbnailHoverOverlayToggleActionsViewModel !== undefined
      );
      const buttons = hoverOverlay.thumbnailHoverOverlayToggleActionsViewModel.buttons;
      expect(buttons).toHaveLength(3);

      const moveButton = buttons[2].toggleButtonViewModel;
      expect(moveButton.isToggled).toBe(false);
      expect(moveButton.defaultButtonViewModel.buttonViewModel.accessibilityText).toBe('Move to archive playlist');
      expect(moveButton.defaultButtonViewModel.buttonViewModel.tooltip).toBeUndefined();
      expect(moveButton.defaultButtonViewModel.buttonViewModel.iconImage.url).toMatch(/^data:image\/svg\+xml,/);
      expect(decodeURIComponent(moveButton.defaultButtonViewModel.buttonViewModel.iconImage.url)).toContain('viewBox="0 0 24 24"');
      expect(moveButton.toggledButtonViewModel.buttonViewModel.iconName).toBe('CHECK');

      const listItems =
        lvm.metadata.lockupMetadataViewModel.menuButton.buttonViewModel.onTap.innertubeCommand
          .showSheetCommand.panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel.listItems;
      expect(listItems.some((item: any) => item.listItemViewModel?.targetId === 'ytwl-move-to-archive:wl_abc123')).toBe(true);
    });

    it('hides Move to archive action when source is LL/LM or equals archivePlaylistId', () => {
      for (const opts of [
        { playlistId: 'LL', archivePlaylistId: 'PL_ARCHIVE' },
        { playlistId: 'LM', archivePlaylistId: 'PL_ARCHIVE' },
        { playlistId: 'PL_SAME', archivePlaylistId: 'PL_SAME' },
      ]) {
        const result = createWatchLaterItem(testVideo, opts) as any;
        const lvm = result.richItemRenderer.content.lockupViewModel;
        const hoverOverlay = lvm.contentImage.thumbnailViewModel.overlays.find(
          (o: any) => o.thumbnailHoverOverlayToggleActionsViewModel !== undefined
        );
        expect(hoverOverlay.thumbnailHoverOverlayToggleActionsViewModel.buttons).toHaveLength(1);
      }
    });

    it('marks Move button toggled when video ID is in movedVideoIds', () => {
      const result = createWatchLaterItem(testVideo, {
        playlistId: 'PL1234',
        archivePlaylistId: 'PL_ARCHIVE',
        movedVideoIds: new Set(['wl_abc123']),
      }) as any;
      const lvm = result.richItemRenderer.content.lockupViewModel;
      const hoverOverlay = lvm.contentImage.thumbnailViewModel.overlays.find(
        (o: any) => o.thumbnailHoverOverlayToggleActionsViewModel !== undefined
      );
      const buttons = hoverOverlay.thumbnailHoverOverlayToggleActionsViewModel.buttons;
      expect(buttons).toHaveLength(2);
      expect(buttons[1].toggleButtonViewModel.isToggled).toBe(true);

      const listItems =
        lvm.metadata.lockupMetadataViewModel.menuButton.buttonViewModel.onTap.innertubeCommand
          .showSheetCommand.panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel.listItems;
      expect(listItems.some((item: any) => item.listItemViewModel?.targetId === 'ytwl-move-to-archive:wl_abc123')).toBe(false);
    });

    it('falls back to default 686x386 dimensions when thumbnail width/height are omitted', () => {
      const videoWithoutDimensions: CachedVideo = {
        id: 'wl_no_dim',
        title: 'No Dimensions Video',
        thumbnailUrl: 'https://example.com/no_dim.jpg',
      };

      const result = createWatchLaterItem(videoWithoutDimensions) as any;
      const sources = result.richItemRenderer.content.lockupViewModel.contentImage.thumbnailViewModel.image.sources;

      expect(sources[0].width).toBe(686);
      expect(sources[0].height).toBe(386);
    });

    it('omits thumbnailBottomOverlayViewModel entirely when both duration and progress are absent', () => {
      const videoWithoutOverlay: CachedVideo = {
        id: 'wl_no_overlay',
        title: 'No Overlay Video',
        thumbnailUrl: 'https://example.com/no_overlay.jpg',
      };

      const result = createWatchLaterItem(videoWithoutOverlay) as any;
      const overlays = result.richItemRenderer.content.lockupViewModel.contentImage.thumbnailViewModel.overlays;

      const bottomOverlay = overlays.find((o: any) => o.thumbnailBottomOverlayViewModel !== undefined);
      expect(bottomOverlay).toBeUndefined();

      // Accessibility label has no trailing space
      expect(result.richItemRenderer.content.lockupViewModel.rendererContext.accessibilityContext.label).toBe('No Overlay Video');
    });

    it('renders single stats part without delimiter when only viewCountText or publishedTimeText is present', () => {
      const videoViewsOnly: CachedVideo = {
        id: 'wl_views_only',
        title: 'Views Only Video',
        thumbnailUrl: 'https://example.com/views.jpg',
        viewCountText: '1.2M views',
      };

      const result = createWatchLaterItem(videoViewsOnly) as any;
      const contentMetadata = result.richItemRenderer.content.lockupViewModel.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel;

      // Only stats row exists (no author row)
      expect(contentMetadata.metadataRows).toHaveLength(1);
      expect(contentMetadata.metadataRows[0].metadataParts).toHaveLength(1);
      expect(contentMetadata.metadataRows[0].metadataParts[0].text.content).toBe('1.2M views');
    });

    it('omits author commandRuns when authorUrl is missing', () => {
      const videoAuthorNoUrl: CachedVideo = {
        id: 'wl_no_url',
        title: 'No URL Author Video',
        thumbnailUrl: 'https://example.com/nourl.jpg',
        authorName: 'Plain Author',
      };

      const result = createWatchLaterItem(videoAuthorNoUrl) as any;
      const contentMetadata = result.richItemRenderer.content.lockupViewModel.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel;

      expect(contentMetadata.metadataRows).toHaveLength(1);
      const authorPart = contentMetadata.metadataRows[0].metadataParts[0];
      expect(authorPart.text.content).toBe('Plain Author');
      expect(authorPart.text.commandRuns).toBeUndefined();
    });

    it('sets thumbnailBadgeViewModel badgeStyle to THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE when video.badgeStyle is provided', () => {
      const liveVideo: CachedVideo = {
        id: 'wl_live',
        title: 'Live Video',
        thumbnailUrl: 'https://example.com/live.jpg',
        durationText: 'LIVE',
        badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE',
      };

      const result = createWatchLaterItem(liveVideo) as any;
      const overlays = result.richItemRenderer.content.lockupViewModel.contentImage.thumbnailViewModel.overlays;
      const bottomOverlay = overlays.find((o: any) => o.thumbnailBottomOverlayViewModel !== undefined).thumbnailBottomOverlayViewModel;

      expect(bottomOverlay.badges[0].thumbnailBadgeViewModel.text).toBe('LIVE');
      expect(bottomOverlay.badges[0].thumbnailBadgeViewModel.badgeStyle).toBe('THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE');

      const menuItems = result.richItemRenderer.content.lockupViewModel.metadata.lockupMetadataViewModel.menuButton.buttonViewModel.onTap.innertubeCommand.showSheetCommand.panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel.listItems;
      expect(menuItems).toHaveLength(3);
      expect(menuItems.some((item: any) => 'downloadListItemViewModel' in item)).toBe(false);
    });

    it('defaults thumbnailBadgeViewModel badgeStyle to THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT when video.badgeStyle is not provided', () => {
      const normalVideo: CachedVideo = {
        id: 'wl_normal',
        title: 'Normal Video',
        thumbnailUrl: 'https://example.com/normal.jpg',
        durationText: '10:00',
      };

      const result = createWatchLaterItem(normalVideo) as any;
      const overlays = result.richItemRenderer.content.lockupViewModel.contentImage.thumbnailViewModel.overlays;
      const bottomOverlay = overlays.find((o: any) => o.thumbnailBottomOverlayViewModel !== undefined).thumbnailBottomOverlayViewModel;

      expect(bottomOverlay.badges[0].thumbnailBadgeViewModel.text).toBe('10:00');
      expect(bottomOverlay.badges[0].thumbnailBadgeViewModel.badgeStyle).toBe('THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT');
    });

    it('attaches 3-dots menuButton to lockupMetadataViewModel', () => {
      const result = createWatchLaterItem(testVideo) as any;
      const metadata = result.richItemRenderer.content.lockupViewModel.metadata.lockupMetadataViewModel;

      expect(metadata.menuButton).toBeDefined();
      expect(metadata.menuButton.buttonViewModel.iconName).toBe('MORE_VERT');
      expect(metadata.menuButton.buttonViewModel.style).toBe('BUTTON_VIEW_MODEL_STYLE_MONO');

      const items = metadata.menuButton.buttonViewModel.onTap.innertubeCommand.showSheetCommand
        .panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel.listItems;
      expect(items).toHaveLength(4);
    });

    it('applies custom menuLabels to menuButton when provided', () => {
      const customLabels = {
        moreActions: 'Actions',
        addToQueue: 'Add to queue',
        saveToPlaylist: 'Save',
        share: 'Share',
      };
      const result = createWatchLaterItem(testVideo, { menuLabels: customLabels }) as any;
      const menuBtn = result.richItemRenderer.content.lockupViewModel.metadata.lockupMetadataViewModel.menuButton.buttonViewModel;

      expect(menuBtn.accessibilityText).toBe('Actions');
      const items = menuBtn.onTap.innertubeCommand.showSheetCommand
        .panelLoadingStrategy.inlineContent.sheetViewModel.content.listViewModel.listItems;
      expect(items[0].listItemViewModel.title.content).toBe('Add to queue');
      expect(items[1].listItemViewModel.title.content).toBe('Save');
      expect(items[3].listItemViewModel.title.content).toBe('Share');
    });
  });
});
