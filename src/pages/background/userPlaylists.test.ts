import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ClientType, Parser, YTNodes } from 'youtubei.js/web';
import type { Mixins } from 'youtubei.js/web';

vi.mock('../../shared/storage', () => ({
  loadSessionInfo: vi.fn(),
}));

vi.mock('./innertubeClient', () => ({
  buildSapisidCookie: vi.fn(),
  createWatchLaterClient: vi.fn(),
}));

vi.mock('./backgroundLogger', () => ({
  bgLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { loadSessionInfo } from '../../shared/storage';
import { bgLogger } from './backgroundLogger';
import { buildSapisidCookie, createWatchLaterClient } from './innertubeClient';
import { extractUserPlaylistsFromFeed, fetchUserPlaylists, mapUserPlaylistLockup } from './userPlaylists';

function makeLockupRaw(overrides: {
  contentId: string;
  contentType?: string;
  title: string;
  badgeText?: string;
  badgeIcon?: string;
  subtitle?: string;
  thumbnails?: Array<{ url: string; width: number; height: number }>;
  onTap?: Record<string, unknown>;
}): Record<string, unknown> {
  const thumbnails = overrides.thumbnails ?? [
    { url: 'https://i.ytimg.com/vi/abc/default.jpg', width: 120, height: 90 },
    { url: 'https://i.ytimg.com/vi/abc/mqdefault.jpg', width: 320, height: 180 },
    { url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', width: 480, height: 360 },
  ];

  const overlays = overrides.badgeText || overrides.badgeIcon
    ? [{
        thumbnailOverlayBadgeViewModel: {
          thumbnailBadges: [{
            thumbnailBadgeViewModel: {
              ...(overrides.badgeIcon ? { icon: { sources: [{ clientResource: { imageName: overrides.badgeIcon } }] } } : {}),
              text: overrides.badgeText ?? '',
              badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
            },
          }],
          position: 'THUMBNAIL_OVERLAY_BADGE_POSITION_BOTTOM_END',
        },
      }]
    : [];

  return {
    lockupViewModel: {
      contentId: overrides.contentId,
      contentType: overrides.contentType ?? 'LOCKUP_CONTENT_TYPE_PLAYLIST',
      contentImage: {
        collectionThumbnailViewModel: {
          primaryThumbnail: {
            thumbnailViewModel: {
              image: { sources: thumbnails },
              overlays,
            },
          },
        },
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: overrides.title },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: overrides.subtitle
                ? [{ metadataParts: [{ text: { content: overrides.subtitle } }] }]
                : [],
            },
          },
        },
      },
      rendererContext: {
        commandContext: {
          onTap: {
            innertubeCommand: overrides.onTap ?? {
              browseEndpoint: { browseId: `VL${overrides.contentId}` },
            },
          },
        },
      },
    },
  };
}

function parseLockup(raw: Record<string, unknown>): YTNodes.LockupView {
  const parsed = Parser.parseItem(raw as Parameters<typeof Parser.parseItem>[0], YTNodes.LockupView);
  if (!parsed) throw new Error('Expected LockupView to parse');
  return parsed;
}

describe('userPlaylists', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('maps WEB/MWEB lockup variants accurately with structural kind classification', () => {
    const wl = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'WL',
      title: 'Watch Later',
      badgeIcon: 'PLAYLISTS',
      badgeText: '120 videos',
      subtitle: 'Private',
      onTap: { watchEndpoint: { videoId: 'v0', playlistId: 'WL' } },
    })));
    expect(wl).toEqual({
      id: 'WL',
      title: 'Watch Later',
      thumbnailUrl: 'https://i.ytimg.com/vi/abc/mqdefault.jpg',
      videoCountText: '120 videos',
      subtitle: 'Private',
      kind: 'playlist',
    });

    const owned = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'PL_OWNED',
      title: 'Archive',
      badgeIcon: 'PLAYLISTS',
      badgeText: '9 videos',
      subtitle: 'Unlisted',
      onTap: { watchEndpoint: { videoId: 'v1', playlistId: 'PL_OWNED' } },
    })));
    expect(owned).toMatchObject({ id: 'PL_OWNED', title: 'Archive', kind: 'playlist' });

    const liked = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'LL',
      title: 'Liked videos',
      badgeIcon: 'PLAYLISTS',
      badgeText: '400 videos',
      subtitle: 'Private',
    })));
    expect(liked).toMatchObject({ id: 'LL', kind: 'playlist' });

    const shorts = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'YS',
      title: 'Saved Shorts',
      badgeIcon: 'PLAYLISTS',
      badgeText: '3 videos',
      subtitle: 'Private',
    })));
    expect(shorts).toMatchObject({ id: 'YS', kind: 'shorts' });

    const mix = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'RDabc123',
      title: 'Mix – Demo',
      badgeIcon: 'MIX',
      badgeText: 'Mix',
      subtitle: 'Artist A, Artist B',
      onTap: { watchEndpoint: { videoId: 'abc123', playlistId: 'RDabc123' } },
    })));
    expect(mix).toMatchObject({ id: 'RDabc123', kind: 'mix' });
    expect(mix?.videoCountText).toBeUndefined();

    const course = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'PL_COURSE',
      contentType: 'LOCKUP_CONTENT_TYPE_COURSE',
      title: 'Algorithms',
      badgeIcon: 'GRADUATION_CAP',
      badgeText: '10 lessons',
      subtitle: 'University',
    })));
    expect(course).toMatchObject({ id: 'PL_COURSE', kind: 'course', videoCountText: '10 lessons' });

    const podcast = mapUserPlaylistLockup(parseLockup(makeLockupRaw({
      contentId: 'PL_PODCAST',
      contentType: 'LOCKUP_CONTENT_TYPE_PODCAST',
      title: 'RadioDotNet',
      badgeIcon: 'BROADCAST',
      badgeText: '147 episodes',
      subtitle: 'DotNetRu',
      thumbnails: [
        { url: 'https://i.ytimg.com/vi/pod/240.jpg', width: 240, height: 240 },
        { url: 'https://i.ytimg.com/vi/pod/720.jpg', width: 720, height: 720 },
      ],
    })));
    expect(podcast).toMatchObject({
      id: 'PL_PODCAST',
      kind: 'podcast',
      thumbnailUrl: 'https://i.ytimg.com/vi/pod/720.jpg',
    });
  });

  it('deduplicates playlists across pages in extractUserPlaylistsFromFeed', () => {
    const seen = new Set<string>();
    const nodeA = parseLockup(makeLockupRaw({ contentId: 'WL', title: 'Watch Later' }));
    const nodeB = parseLockup(makeLockupRaw({ contentId: 'PL_1', title: 'First' }));
    const page1 = extractUserPlaylistsFromFeed({ playlists: [nodeA, nodeB] } as unknown as Mixins.Feed, seen);
    const page2 = extractUserPlaylistsFromFeed({ playlists: [nodeB] } as unknown as Mixins.Feed, seen);

    expect(page1.map(item => item.id)).toEqual(['WL', 'PL_1']);
    expect(page2).toEqual([]);
  });

  it('returns signed-out or inactive-account without hitting InnerTube', async () => {
    vi.mocked(loadSessionInfo).mockResolvedValue({ sessionIndex: null });
    expect(await fetchUserPlaylists('acct-1')).toMatchObject({ ok: false, reason: 'signed-out' });

    vi.mocked(loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'acct-other' });
    expect(await fetchUserPlaylists('acct-1')).toMatchObject({ ok: false, reason: 'inactive-account' });

    expect(createWatchLaterClient).not.toHaveBeenCalled();
  });

  it('fetches paginated playlists through youtubei.js client.getPlaylists()', async () => {
    vi.mocked(loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'acct-1' });
    vi.mocked(buildSapisidCookie).mockResolvedValue('SAPISID=test');

    const lockup1 = parseLockup(makeLockupRaw({ contentId: 'WL', title: 'Watch Later' }));
    const lockup2 = parseLockup(makeLockupRaw({ contentId: 'PL_2', title: 'Second Page' }));
    const page2 = { page: { contents: {} }, playlists: [lockup2], has_continuation: false, getContinuation: vi.fn() };
    const page1 = { page: { contents: {} }, playlists: [lockup1], has_continuation: true, getContinuation: vi.fn().mockResolvedValue(page2) };
    vi.mocked(createWatchLaterClient).mockResolvedValue({
      getPlaylists: vi.fn().mockResolvedValue(page1),
    } as never);

    const result = await fetchUserPlaylists('acct-1');
    expect(createWatchLaterClient).toHaveBeenCalledWith(
      'SAPISID=test',
      { sessionIndex: 0, dataSyncId: 'acct-1' },
      undefined,
      expect.any(AbortSignal),
      ClientType.WEB,
    );
    expect(result).toEqual({
      ok: true,
      playlists: [
        expect.objectContaining({ id: 'WL', title: 'Watch Later' }),
        expect.objectContaining({ id: 'PL_2', title: 'Second Page' }),
      ],
    });
    expect(page1.getContinuation).toHaveBeenCalledOnce();
  });

  it('logs a warning and reports unavailable when YouTube returns a response without contents', async () => {
    vi.mocked(loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'acct-1' });
    vi.mocked(buildSapisidCookie).mockResolvedValue('SAPISID=test');
    vi.mocked(createWatchLaterClient).mockResolvedValue({
      getPlaylists: vi.fn().mockResolvedValue({
        page: { contents: undefined },
        playlists: [],
        has_continuation: false,
      }),
    } as never);

    const result = await fetchUserPlaylists('acct-1');
    expect(result).toEqual({
      ok: false,
      reason: 'unavailable',
      error: 'Could not load playlists from YouTube.',
    });
    expect(bgLogger.warn).toHaveBeenCalledWith(
      'Playlists',
      'YouTube returned a playlist list response without contents',
    );
  });

  it('returns already-fetched playlists when a continuation page fails', async () => {
    vi.mocked(loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'acct-1' });
    vi.mocked(buildSapisidCookie).mockResolvedValue('SAPISID=test');

    const lockup1 = parseLockup(makeLockupRaw({ contentId: 'WL', title: 'Watch Later' }));
    const page1 = {
      page: { contents: {} },
      playlists: [lockup1],
      has_continuation: true,
      getContinuation: vi.fn().mockRejectedValue(new Error('Network timeout')),
    };
    vi.mocked(createWatchLaterClient).mockResolvedValue({
      getPlaylists: vi.fn().mockResolvedValue(page1),
    } as never);

    const result = await fetchUserPlaylists('acct-1');
    expect(result).toEqual({
      ok: true,
      playlists: [expect.objectContaining({ id: 'WL', title: 'Watch Later' })],
    });
    expect(bgLogger.warn).toHaveBeenCalledWith(
      'Playlists',
      'Failed to load next playlist page; returning partial list',
      expect.any(Error),
    );
  });
});
