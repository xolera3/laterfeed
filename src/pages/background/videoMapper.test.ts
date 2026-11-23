import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Helpers, YTNodes, type YT } from 'youtubei.js/web';
import { mapLockupView, mapPageVideos, mapPlaylistVideo } from './videoMapper';
import { BADGE_STYLE_SPECIAL } from '../../shared/types';
import { bgLogger } from './backgroundLogger';

vi.mock('./backgroundLogger', () => ({ bgLogger: { warn: vi.fn(), error: vi.fn() } }));

// Use the library's type checks with fixtures in the shape emitted by the parser.
function fakeNode<T extends object>(type: string, data: T): T & Helpers.YTNode {
  return Object.assign(new Helpers.YTNode(), data, { type });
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

const lockupViewSample = fakeNode('LockupView', {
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
      text: 'AI: From Basics to Transformers. Lecture 1.',
    },
    metadata: {
      type: 'ContentMetadataView',
      metadata_rows: [
        {
          metadata_parts: [
            {
              text: {
                text: 'Evgeny Razinkov',
              },
            },
          ],
        },
        {
          metadata_parts: [
            {
              text: {
                text: '28K views',
              },
            },
            {
              text: {
                text: 'Streamed 2 years ago',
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
});

describe('videoMapper', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps LockupView correctly', () => {
    const cached = mapLockupView(lockupViewSample as any);
    expect(cached).toEqual({
      id: 'MGmrCV6AbAI',
      title: 'AI: From Basics to Transformers. Lecture 1.',
      thumbnailUrl: 'https://i.ytimg.com/vi/MGmrCV6AbAI/hq720.jpg',
      thumbnailWidth: 686,
      thumbnailHeight: 386,
      durationText: '1:05:36',
      authorName: 'Evgeny Razinkov',
      authorUrl: '/@razinkov',
      authorId: 'UCcY6LFZNgZHR2skk4K_-PKw',
      viewCountText: '28K views',
      publishedTimeText: 'Streamed 2 years ago',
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

  it('maps PlaylistVideo with semantic runs correctly, ignoring the separator', () => {
    const playlistVideoWithRuns = {
      id: 'v_runs',
      title: { text: 'Runs Video' },
      video_info: {
        runs: [
          { text: '26K views' },
          { text: ' • ' },
          { text: '5 days ago' },
        ],
        text: '26K views • 5 days ago',
      },
      thumbnails: [{ url: 'http://example.com/thumb.jpg' }],
      duration: { text: '12:34' },
      author: { name: 'Channel Name' },
      thumbnail_overlays: { firstOfType: () => undefined },
    } as any;

    const cached = mapPlaylistVideo(playlistVideoWithRuns);
    expect(cached).toEqual({
      id: 'v_runs',
      title: 'Runs Video',
      thumbnailUrl: 'http://example.com/thumb.jpg',
      durationText: '12:34',
      authorName: 'Channel Name',
      viewCountText: '26K views',
      publishedTimeText: '5 days ago',
    });
  });

  it('maps PlaylistVideo with empty video_info gracefully', () => {
    const playlistVideoEmptyInfo = {
      id: 'v_empty_info',
      title: { text: 'Empty Info Video' },
      video_info: {},
      thumbnails: [{ url: 'http://example.com/thumb.jpg' }],
      duration: { text: '5:00' },
      author: { name: 'Channel Name' },
      thumbnail_overlays: { firstOfType: () => undefined },
    } as any;

    const cached = mapPlaylistVideo(playlistVideoEmptyInfo);
    expect(cached).toEqual({
      id: 'v_empty_info',
      title: 'Empty Info Video',
      thumbnailUrl: 'http://example.com/thumb.jpg',
      durationText: '5:00',
      authorName: 'Channel Name',
    });
  });

  it('maps live stream PlaylistVideo with LIVE badge and concurrent viewer count without published date', () => {
    const liveStreamVideo = {
      id: '36YnV9STBqc',
      title: { text: '24/7 lofi hip hop radio - beats to relax/study to' },
      is_live: true,
      video_info: {
        runs: [
          { text: '2.4K' },
          { text: ' watching' },
        ],
        text: '2.4K watching',
      },
      thumbnails: [{ url: 'https://i.ytimg.com/vi/36YnV9STBqc/default.jpg', width: 120, height: 90 }],
      duration: { text: 'N/A', seconds: 0 },
      author: {
        name: 'Lofi Girl',
        id: 'UCSJ4gkVC6NrvII8umztf0Ow',
        endpoint: {
          payload: {
            browseId: 'UCSJ4gkVC6NrvII8umztf0Ow',
            canonicalBaseUrl: '/@LofiGirl',
          },
        },
      },
      thumbnail_overlays: {
        firstOfType: (nodeType: any) => {
          if (nodeType?.type === 'ThumbnailOverlayTimeStatus' || nodeType === YTNodes.ThumbnailOverlayTimeStatus) {
            return {
              style: 'LIVE',
              text: 'LIVE',
            };
          }
          return undefined;
        },
      },
    } as any;

    const cached = mapPlaylistVideo(liveStreamVideo);
    expect(cached).toEqual({
      id: '36YnV9STBqc',
      title: '24/7 lofi hip hop radio - beats to relax/study to',
      thumbnailUrl: 'https://i.ytimg.com/vi/36YnV9STBqc/default.jpg',
      thumbnailWidth: 120,
      thumbnailHeight: 90,
      durationText: 'LIVE',
      badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE',
      authorName: 'Lofi Girl',
      authorUrl: '/@LofiGirl',
      authorId: 'UCSJ4gkVC6NrvII8umztf0Ow',
      viewCountText: '2.4K watching',
    });
    expect(cached?.publishedTimeText).toBeUndefined();
  });

  it('maps PlaylistVideo with SPECIAL badge style preserving BADGE_STYLE_SPECIAL', () => {
    const specialVideo = {
      id: 'v_special',
      title: { text: 'Special Event Video' },
      thumbnails: [{ url: 'https://i.ytimg.com/vi/v_special/default.jpg' }],
      duration: { text: '1:00:00' },
      author: { name: 'Channel' },
      thumbnail_overlays: {
        firstOfType: () => ({
          style: 'SPECIAL',
          text: 'SPECIAL',
        }),
      },
    } as any;

    const cached = mapPlaylistVideo(specialVideo);
    expect(cached?.badgeStyle).toBe(BADGE_STYLE_SPECIAL);
    expect(cached?.durationText).toBe('1:00:00');
  });

  it('maps PlaylistVideo where duration.text is missing or N/A by falling back to overlayText', () => {
    const fallbackVideo = {
      id: 'v_fallback',
      title: { text: 'Fallback Duration Video' },
      thumbnails: [{ url: 'https://i.ytimg.com/vi/v_fallback/default.jpg' }],
      duration: { text: 'N/A' },
      author: { name: 'Channel' },
      thumbnail_overlays: {
        firstOfType: () => ({
          style: 'DEFAULT',
          text: '42:15',
        }),
      },
    } as any;

    const cached = mapPlaylistVideo(fallbackVideo);
    expect(cached?.durationText).toBe('42:15');
    expect(cached?.badgeStyle).toBeUndefined();
  });

  it('maps PlaylistVideo with UPCOMING status to default badgeStyle while preserving premiere/schedule text', () => {
    const upcomingVideo = {
      id: 'v_upcoming',
      title: { text: 'Upcoming Premiere Video' },
      thumbnails: [{ url: 'https://i.ytimg.com/vi/v_upcoming/default.jpg' }],
      duration: { text: 'N/A' },
      author: { name: 'Channel' },
      thumbnail_overlays: {
        firstOfType: () => ({
          style: 'UPCOMING',
          text: '12.09, 18:00',
        }),
      },
    } as any;

    const cached = mapPlaylistVideo(upcomingVideo);
    expect(cached?.durationText).toBe('12.09, 18:00');
    expect(cached?.badgeStyle).toBeUndefined();
  });

  it('maps movie / film PlaylistVideo with empty video_info and channel endpoint fallback', () => {
    const movieVideo = {
      id: 'o_qN5u_V7l8',
      title: { text: 'Interstellar' },
      video_info: {},
      thumbnails: [{ url: 'https://i.ytimg.com/vi/o_qN5u_V7l8/hqdefault.jpg' }],
      duration: { text: '2:49:04', seconds: 10144 },
      author: {
        name: 'YouTube Movies',
        id: 'UClgRkhTL3_hImCAmdLfDE4g',
        endpoint: {
          payload: {
            browseId: 'UClgRkhTL3_hImCAmdLfDE4g',
          },
        },
      },
      thumbnail_overlays: {
        firstOfType: () => undefined,
      },
    } as any;

    const cached = mapPlaylistVideo(movieVideo);
    expect(cached).toEqual({
      id: 'o_qN5u_V7l8',
      title: 'Interstellar',
      thumbnailUrl: 'https://i.ytimg.com/vi/o_qN5u_V7l8/hqdefault.jpg',
      durationText: '2:49:04',
      authorName: 'YouTube Movies',
      authorId: 'UClgRkhTL3_hImCAmdLfDE4g',
    });
    expect(cached?.authorUrl).toBeUndefined();
    expect(cached?.viewCountText).toBeUndefined();
    expect(cached?.publishedTimeText).toBeUndefined();
  });

  it('maps LockupView with non-default badgeStyle (e.g. LIVE) preserving badgeStyle', () => {
    const liveLockupOverlays = Helpers.observe([
      fakeNode('ThumbnailBottomOverlayView', {
        badges: [
          {
            type: 'ThumbnailBadgeView',
            text: 'LIVE',
            badge_style: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE',
          },
        ],
      }),
    ] as any);

    const liveLockup = fakeNode('LockupView', {
      ...lockupViewSample,
      content_image: {
        ...lockupViewSample.content_image,
        overlays: liveLockupOverlays,
      },
    });

    const cached = mapLockupView(liveLockup as any);
    expect(cached?.badgeStyle).toBe('THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE');
    expect(cached?.durationText).toBe('LIVE');
  });

  it('maps LockupView with single stats part correctly (views only)', () => {
    const lockupSingleStat = fakeNode('LockupView', {
      ...lockupViewSample,
      metadata: {
        ...lockupViewSample.metadata,
        metadata: {
          ...lockupViewSample.metadata.metadata,
          metadata_rows: [
            lockupViewSample.metadata.metadata.metadata_rows[0],
            {
              metadata_parts: [
                { text: { text: '1.5M views' } },
              ],
            },
          ],
        },
      },
    });

    const cached = mapLockupView(lockupSingleStat as any);
    expect(cached?.viewCountText).toBe('1.5M views');
    expect(cached?.publishedTimeText).toBeUndefined();
    expect('publishedTimeText' in (cached ?? {})).toBe(false);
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
    const brokenLockup = fakeNode('LockupView', {
      ...lockupViewSample,
      content_image: { ...lockupViewSample.content_image, image: [] },
    });

    expect(mapLockupView(brokenLockup as any)).toBeNull();
  });

  function playlistWith(...nodes: Helpers.YTNode[]): YT.Playlist {
    return { videos: Helpers.observe(nodes), messages: [] } as unknown as YT.Playlist;
  }

  it('maps playable PlaylistVideo and LockupView and quietly skips unsupported or unavailable rows', () => {
    const playable = fakeNode('PlaylistVideo', {
      is_playable: true,
      id: 'legacy-video',
      title: { text: 'Legacy title' },
      thumbnails: [{ url: 'https://img/legacy' }],
      thumbnail_overlays: Helpers.observe([]),
      author: {},
    });
    const playlist = playlistWith(
      fakeNode('PlaylistVideo', { is_playable: false }),
      fakeNode('ShortsLockupView', {}),
      playable,
      lockupViewSample,
    );

    const { videos, hadVideoCandidates } = mapPageVideos(playlist);
    expect(videos.map(video => video.id)).toEqual(['legacy-video', 'MGmrCV6AbAI']);
    expect(hadVideoCandidates).toBe(true);
    expect(bgLogger.warn).not.toHaveBeenCalled();
    expect(bgLogger.error).not.toHaveBeenCalled();
  });

  it('quietly skips a lockup without a title and retains the candidate signal', () => {
    const untitled = fakeNode('LockupView', { ...lockupViewSample, metadata: { title: undefined } });

    expect(mapPageVideos(playlistWith(untitled))).toEqual({ videos: [], hadVideoCandidates: true });
    expect(bgLogger.warn).not.toHaveBeenCalled();
    expect(bgLogger.error).not.toHaveBeenCalled();
  });

  it('reports all invalid required fields on a playable PlaylistVideo without logging values', () => {
    const playable = fakeNode('PlaylistVideo', { is_playable: true, id: ' ', thumbnails: [] });

    expect(mapPageVideos(playlistWith(playable))).toEqual({ videos: [], hadVideoCandidates: true });
    expect(bgLogger.warn).toHaveBeenCalledExactlyOnceWith(
      'Playlist', 'Playable PlaylistVideo has invalid required fields: id, title, thumbnailUrl.',
    );
  });

  it('skips unavailable legacy rows before validation and reports a missing playability flag', () => {
    const unavailable = fakeNode('PlaylistVideo', { is_playable: false });
    const missingFlag = fakeNode('PlaylistVideo', {});

    expect(mapPageVideos(playlistWith(unavailable))).toEqual({ videos: [], hadVideoCandidates: false });
    expect(bgLogger.warn).not.toHaveBeenCalled();
    expect(mapPageVideos(playlistWith(missingFlag))).toEqual({ videos: [], hadVideoCandidates: false });
    expect(bgLogger.warn).toHaveBeenCalledExactlyOnceWith('Playlist', 'PlaylistVideo has an invalid isPlayable flag.');
  });

  it('logs an unexpected per-item error and continues mapping the page', () => {
    const failure = new Error('malformed item');
    const malformedNode = fakeNode('LockupView', {});
    Object.defineProperty(malformedNode, 'content_id', { get() { throw failure; } });
    const { videos } = mapPageVideos(playlistWith(malformedNode, lockupViewSample));

    expect(videos.map(video => video.id)).toEqual(['MGmrCV6AbAI']);
    expect(bgLogger.error).toHaveBeenCalledExactlyOnceWith('Playlist', 'Unexpected error mapping playlist item.', failure);
  });

  it('mapPageVideos returns [] for genuinely empty playlist (YouTube sends empty-state message)', () => {
    const playlistMock = {
      videos: { filterType: () => [], length: 0 },
      messages: [{ type: 'Message', text: 'No videos in this playlist yet' }],
    } as any;

    expect(mapPageVideos(playlistMock)).toEqual({ videos: [], hadVideoCandidates: false });
  });

  it('mapPageVideos returns [] when playlist has unrecognized node types (valid 200 — e.g. Shorts, ReelItem)', () => {
    // playlist.videos has 2 nodes (ReelItem, ShortsLockupView) that filterType skips.
    // This is a valid 200 response — not schema drift.
    const videosMock = [{ type: 'ReelItem' }, { type: 'ShortsLockupView' }];
    (videosMock as any).filterType = () => [];
    const playlistMock = {
      videos: videosMock,
      messages: [],
    } as any;

    expect(mapPageVideos(playlistMock)).toEqual({ videos: [], hadVideoCandidates: false });
  });

  it('mapPageVideos throws on schema drift when 0 total nodes and no empty-state message', () => {
    const playlistMock = {
      videos: { filterType: () => [], length: 0 },
      messages: [],
    } as any;

    expect(() => mapPageVideos(playlistMock)).toThrow(/Schema drift detected/);
  });

  it('mapPageVideos throws on schema drift even when has_continuation is true but 0 total nodes', () => {
    // has_continuation=true + 0 nodes = YouTube sent a page but library parsed nothing.
    const playlistMock = {
      videos: { filterType: () => [], length: 0 },
      messages: [],
      has_continuation: true,
    } as any;

    expect(() => mapPageVideos(playlistMock)).toThrow(/Schema drift detected/);
  });
});
