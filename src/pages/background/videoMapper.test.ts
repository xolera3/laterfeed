import { describe, expect, it } from 'vitest';
import { Helpers } from 'youtubei.js/web';
import { mapLockupView, mapPageVideos, mapPlaylistVideo, mapToCachedVideo } from './videoMapper';

// Mirrors YTNode.prototype.is() so plain fixture objects satisfy ObservedArray's
// firstOfType/filterType (both call node.is(...) internally) without needing full
// class instances built from raw (camelCase, pre-parse) InnerTube JSON.
function fakeNode<T extends object>(type: string, data: T): T & { type: string; is: (...types: { type: string }[]) => boolean } {
  return { type, ...data, is: (...types: { type: string }[]) => types.some((t) => t.type === type) };
}

// content_image.overlays is a real ObservedArray in production (mapLockupView calls
// .firstOfType on it) — wrap with the library's own helper so the fixture behaves the same.
const lockupOverlays = Helpers.observe([
  fakeNode('ThumbnailBottomOverlayView', {
    progress_bar: {
      type: 'ThumbnailOverlayProgressBarView',
      start_percent: 10,
    },
    badges: [
      {
        type: 'ThumbnailBadgeView',
        text: '1:05:36',
        badge_style: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
      },
    ],
  }),
] as any);

const lockupViewSample = {
  type: 'LockupView',
  content_id: 'MGmrCV6AbAI',
  content_type: 'VIDEO',
  content_image: {
    type: 'ThumbnailView',
    image: [
      {
        url: 'https://i.ytimg.com/vi/MGmrCV6AbAI/hq720.jpg',
        width: 686,
        height: 386,
      },
    ],
    overlays: lockupOverlays,
  },
  metadata: {
    type: 'LockupMetadataView',
    title: {
      text: 'AI: от основ до трансформеров. Об этом курсе и краткая история AI. Лекция 1.',
    },
    metadata: {
      type: 'ContentMetadataView',
      metadata_rows: [
        {
          metadata_parts: [
            {
              text: {
                text: 'Евгений Разинков',
              },
            },
          ],
        },
        {
          metadata_parts: [
            {
              text: {
                text: '28 тис. переглядів',
              },
            },
            {
              text: {
                text: 'Трансляція відбулася 2 роки тому',
              },
            },
          ],
        },
      ],
    },
    image: {
      type: 'DecoratedAvatarView',
      avatar: {
        type: 'AvatarView',
        image: [
          {
            url: 'https://yt3.ggpht.com/avatar.jpg',
          },
        ],
      },
      renderer_context: {
        command_context: {
          on_tap: {
            payload: {
              browseId: 'UCcY6LFZNgZHR2skk4K_-PKw',
              canonicalBaseUrl: '/@razinkov',
            },
            metadata: {
              url: '/@razinkov',
            },
          },
        },
      },
    },
  },
};

describe('videoMapper', () => {
  it('maps LockupView correctly', () => {
    const cached = mapLockupView(lockupViewSample as any);
    expect(cached).toEqual({
      id: 'MGmrCV6AbAI',
      title: 'AI: от основ до трансформеров. Об этом курсе и краткая история AI. Лекция 1.',
      thumbnailUrl: 'https://i.ytimg.com/vi/MGmrCV6AbAI/hq720.jpg',
      thumbnailWidth: 686,
      thumbnailHeight: 386,
      durationText: '1:05:36',
      authorName: 'Евгений Разинков',
      authorUrl: '/@razinkov',
      authorId: 'UCcY6LFZNgZHR2skk4K_-PKw',
      viewCountText: '28 тис. переглядів',
      publishedTimeText: 'Трансляція відбулася 2 роки тому',
      percentDurationWatched: 10,
    });
  });

  it('maps PlaylistVideo correctly', () => {
    const playlistVideoMock = {
      id: 'v123',
      set_video_id: 'set456',
      title: { text: 'Test Video Title' },
      video_info: { text: '100K views • 2 days ago' },
      thumbnails: [{ url: 'http://example.com/thumb.jpg', width: 320, height: 180 }],
      duration: { text: '10:00' },
      author: { name: 'Test Author', url: '/@test', id: 'UC123' },
      thumbnail_overlays: {
        firstOfType: () => ({ percent_duration_watched: 45 }),
      },
    } as any;

    const cached = mapPlaylistVideo(playlistVideoMock);
    expect(cached).toEqual({
      id: 'v123',
      setVideoId: 'set456',
      title: 'Test Video Title',
      thumbnailUrl: 'http://example.com/thumb.jpg',
      thumbnailWidth: 320,
      thumbnailHeight: 180,
      durationText: '10:00',
      authorName: 'Test Author',
      authorUrl: '/@test',
      authorId: 'UC123',
      viewCountText: '100K views',
      publishedTimeText: '2 days ago',
      percentDurationWatched: 45,
    });
  });

  it('mapToCachedVideo chooses the correct mapper based on node type', () => {
    const lockupMapped = mapToCachedVideo(lockupViewSample as any);
    expect(lockupMapped?.id).toBe('MGmrCV6AbAI');
  });

  it('mapToCachedVideo returns null for an unsupported node type', () => {
    expect(mapToCachedVideo({ type: 'SomethingElse' } as any)).toBeNull();
  });

  it('mapPlaylistVideo returns null when the mandatory thumbnail is missing', () => {
    const playlistVideoMock = {
      id: 'v123',
      title: { text: 'Test Video Title' },
      thumbnails: [],
    } as any;

    expect(mapPlaylistVideo(playlistVideoMock)).toBeNull();
  });

  it('mapLockupView returns null when the mandatory thumbnail is missing', () => {
    const brokenLockup = {
      ...lockupViewSample,
      content_image: { ...lockupViewSample.content_image, image: [] },
    };

    expect(mapLockupView(brokenLockup as any)).toBeNull();
  });

  it('mapPageVideos extracts videos from playlist containing LockupView and PlaylistVideo', () => {
    const playlistMock = {
      videos: {
        filterType: () => [lockupViewSample],
      },
    } as any;

    const videos = mapPageVideos(playlistMock, 'WL');
    expect(videos.length).toBe(1);
    expect(videos[0].id).toBe('MGmrCV6AbAI');
  });

  it('mapPageVideos skips items that fail to map without throwing', () => {
    const playlistMock = {
      videos: {
        filterType: () => [{ type: 'PlaylistVideo', id: 'bad', thumbnails: [] }],
      },
    } as any;

    expect(mapPageVideos(playlistMock, 'WL')).toEqual([]);
  });
});
