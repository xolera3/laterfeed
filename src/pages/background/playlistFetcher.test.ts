import { describe, it, expect, vi } from 'vitest';
import {
  parseVideoCountString,
  extractPlaylistTotalVideos,
  fetchPlaylistPages,
} from './playlistFetcher';
import type { Innertube, YT } from 'youtubei.js/web';

vi.mock('./videoMapper', () => ({
  mapPageVideos: vi.fn(() => ({ videos: [{ id: 'v1', title: 'Video 1' }], rawCount: 1 })),
  readNonEmptyString: vi.fn((s) => (typeof s === 'string' && s.trim() ? s.trim() : undefined)),
  textOf: vi.fn((t) => (typeof t === 'string' ? t.trim() : t?.text?.trim() ?? (t ? String(t) : undefined))),
}));

describe('playlistFetcher', () => {
  describe('parseVideoCountString', () => {
    it('returns undefined for empty, undefined or N/A values', () => {
      expect(parseVideoCountString(undefined)).toBeUndefined();
      expect(parseVideoCountString('')).toBeUndefined();
      expect(parseVideoCountString('N/A')).toBeUndefined();
      expect(parseVideoCountString('no digits')).toBeUndefined();
    });

    it('extracts number from plain digits and formatted strings', () => {
      expect(parseVideoCountString('20')).toBe(20);
      expect(parseVideoCountString('120 videos')).toBe(120);
      expect(parseVideoCountString('1,250 videos')).toBe(1250);
      expect(parseVideoCountString('  42 items  ')).toBe(42);
    });

    it('handles various numeric formats and whitespace', () => {
      expect(parseVideoCountString(' 500 ')).toBe(500);
      expect(parseVideoCountString('1 000 videos')).toBe(1000);
      expect(parseVideoCountString('1,250 vídeos')).toBe(1250);
    });
  });

  describe('extractPlaylistTotalVideos', () => {
    it('extracts count from modern PageHeader metadataParts (first numeric part)', async () => {
      const { YTNodes } = await import('youtubei.js/web');
      const mockPlaylist = {
        page: {
          header: {
            item: () => ({
              is: (type: unknown) => type === YTNodes.PageHeader,
              content: {
                metadata: {
                  is: (type: unknown) => type === YTNodes.ContentMetadataView,
                  metadata_rows: [
                    {
                      metadata_parts: [
                        { text: { text: 'Список відтворення' } },
                        { text: { text: '244 відео' } },
                        { text: { text: '8 294 перегляди' } },
                      ],
                    },
                  ],
                },
              },
            }),
          },
        },
      } as unknown as YT.Playlist;

      expect(extractPlaylistTotalVideos(mockPlaylist)).toBe(244);
    });

    it('extracts count from legacy PlaylistHeader num_videos', async () => {
      const { YTNodes } = await import('youtubei.js/web');
      const mockPlaylist = {
        page: {
          header: {
            item: () => ({
              is: (type: unknown) => type === YTNodes.PlaylistHeader,
              num_videos: { text: '120 videos' },
            }),
          },
        },
      } as unknown as YT.Playlist;

      expect(extractPlaylistTotalVideos(mockPlaylist)).toBe(120);
    });

    it('extracts count from playlistBylineRenderer runs[0]', () => {
      const mockPlaylist = {
        page: {
          header: {
            item: () => ({
              is: () => false,
              byline: [
                {
                  playlistBylineRenderer: {
                    text: {
                      runs: [{ text: '2 764' }, { text: ' відео' }],
                    },
                  },
                },
              ],
            }),
          },
        },
      } as unknown as YT.Playlist;

      expect(extractPlaylistTotalVideos(mockPlaylist)).toBe(2764);
    });

    it('extracts count from playlist.info.total_items fallback', () => {
      const mockPlaylist = {
        info: {
          total_items: '85 videos',
        },
        page: {},
      } as unknown as YT.Playlist;

      expect(extractPlaylistTotalVideos(mockPlaylist)).toBe(85);
    });

    it('returns undefined when no numeric total items present (strictly no fallbacks)', () => {
      const mockPlaylist = {
        info: {},
        page: {},
      } as unknown as YT.Playlist;

      expect(extractPlaylistTotalVideos(mockPlaylist)).toBeUndefined();
    });
  });

  describe('fetchPlaylistPages', () => {
    it('detects premature continuation termination when totalVideos > fetched and continuation missing', async () => {
      const page1 = {
        has_continuation: false,
        info: { total_items: '100 videos' },
        videos: {
          filterType: () => [],
        },
        page: {},
      } as unknown as YT.Playlist;

      const mockClient = {
        getPlaylist: vi.fn().mockResolvedValue(page1),
      } as unknown as Innertube;

      const pages = [];
      for await (const page of fetchPlaylistPages(mockClient, 'WL')) {
        pages.push(page);
      }

      expect(pages.length).toBe(1);
      expect(pages[0].totalVideos).toBe(100);
      expect(pages[0].isTruncated).toBe(true);
    });

    it('sets isTruncated: false when all declared videos are fetched or continuation exists', async () => {
      const page2 = {
        has_continuation: false,
        videos: {
          filterType: () => [],
        },
        page: {},
      } as unknown as YT.Playlist;

      const page1 = {
        has_continuation: true,
        info: { total_items: '2 videos' },
        videos: {
          filterType: () => [],
        },
        page: {},
        getContinuation: vi.fn().mockResolvedValue(page2),
      } as unknown as YT.Playlist;

      const mockClient = {
        getPlaylist: vi.fn().mockResolvedValue(page1),
      } as unknown as Innertube;

      const pages = [];
      for await (const page of fetchPlaylistPages(mockClient, 'WL')) {
        pages.push(page);
      }

      expect(pages.length).toBe(2);
      expect(pages[0].isTruncated).toBe(false);
      expect(pages[1].isTruncated).toBe(false);
    });

    it('does not flag truncation when missing count is less than 20 (e.g. deleted videos)', async () => {
      // 100 declared videos, but 98 fetched (2 videos deleted from playlist)
      const page1 = {
        has_continuation: false,
        info: { total_items: '100 videos' },
        videos: {
          filterType: () => [],
        },
        page: {},
      } as unknown as YT.Playlist;

      // Mock mapPageVideos to return 98 items
      const { mapPageVideos } = await import('./videoMapper');
      vi.mocked(mapPageVideos).mockReturnValueOnce({
        videos: Array.from({ length: 98 }, (_, i) => ({ id: `v${i}`, title: `Video ${i}` } as any)),
        rawCount: 100, // 100 total nodes returned by YouTube, 98 valid
      });

      const mockClient = {
        getPlaylist: vi.fn().mockResolvedValue(page1),
      } as unknown as Innertube;

      const pages = [];
      for await (const page of fetchPlaylistPages(mockClient, 'WL')) {
        pages.push(page);
      }

      expect(pages.length).toBe(1);
      expect(pages[0].isTruncated).toBe(false);
    });

    it('does not flag truncation when valid videos are fewer by >= 20 due to deleted/unplayable videos but rawCount matches', async () => {
      // 100 declared videos, but 70 valid mapped videos (30 deleted/unplayable, yet all 100 received as raw nodes)
      const page1 = {
        has_continuation: false,
        info: { total_items: '100 videos' },
        videos: {
          filterType: () => [],
        },
        page: {},
      } as unknown as YT.Playlist;

      const { mapPageVideos } = await import('./videoMapper');
      vi.mocked(mapPageVideos).mockReturnValueOnce({
        videos: Array.from({ length: 70 }, (_, i) => ({ id: `v${i}`, title: `Video ${i}` } as any)),
        rawCount: 100,
      });

      const mockClient = {
        getPlaylist: vi.fn().mockResolvedValue(page1),
      } as unknown as Innertube;

      const pages = [];
      for await (const page of fetchPlaylistPages(mockClient, 'WL')) {
        pages.push(page);
      }

      expect(pages.length).toBe(1);
      expect(pages[0].isTruncated).toBe(false);
    });

    it('does not flag truncation when totalVideos is undefined even if continuation ended', async () => {
      const page1 = {
        has_continuation: false,
        info: {},
        videos: {
          filterType: () => [],
        },
        page: {},
      } as unknown as YT.Playlist;

      const mockClient = {
        getPlaylist: vi.fn().mockResolvedValue(page1),
      } as unknown as Innertube;

      const pages = [];
      for await (const page of fetchPlaylistPages(mockClient, 'WL')) {
        pages.push(page);
      }

      expect(pages.length).toBe(1);
      expect(pages[0].totalVideos).toBeUndefined();
      expect(pages[0].isTruncated).toBe(false);
    });
  });
});
