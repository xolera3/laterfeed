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
      const result = createWatchLaterItem(testVideo, { darkThemePalette: {} }) as any;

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
      const result = createWatchLaterItem(testVideo, undefined, 'PL1234') as any;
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
  });
});
