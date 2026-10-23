import { describe, it, expect, vi } from 'vitest';
import {
  parseVideoCountString,
  extractPlaylistTotalVideos,
  fetchPlaylistPages,
} from './playlistFetcher';
import type { Innertube, YT } from 'youtubei.js/web';

const backgroundLog = vi.hoisted(() => ({ debug: vi.fn(), warn: vi.fn() }));
vi.mock('./backgroundLogger', () => ({ bgLogger: backgroundLog }));

vi.mock('./videoMapper', () => ({
  mapPageVideos: vi.fn(() => ({ videos: [{ id: 'v1', title: 'Video 1' }], rawCount: 1, failedCount: 0 })),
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
    it('records one aggregate warning for mapping failures without playlist identifiers', async () => {
      const page = {
        has_continuation: false,
        videos: { filterType: () => [] },
        page: {},
      } as unknown as YT.Playlist;
      const { mapPageVideos } = await import('./videoMapper');
      vi.mocked(mapPageVideos).mockReturnValueOnce({ videos: [], rawCount: 4, failedCount: 3 });

      const mockClient = { getPlaylist: vi.fn().mockResolvedValue(page) } as unknown as Innertube;
      const pages = [];
      for await (const pageData of fetchPlaylistPages(mockClient, 'private-playlist-id')) pages.push(pageData);

      expect(pages).toHaveLength(1);
      expect(backgroundLog.warn).toHaveBeenCalledTimes(1);
      expect(backgroundLog.warn).toHaveBeenCalledWith(
        'Playlist', 'Skipped 3 playlist items that could not be mapped on page 1.',
      );
      expect(JSON.stringify(backgroundLog.warn.mock.calls)).not.toContain('private-playlist-id');
    });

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
        failedCount: 0,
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
        failedCount: 0,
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

    describe('truncation boundaries (MIN_TRUNCATION_MISSING_COUNT = 20)', () => {
      it('boundary test: does not flag truncation when missingCount === 19 (100 declared, 81 raw fetched)', async () => {
        const page = {
          has_continuation: false,
          info: { total_items: '100 videos' },
          videos: { filterType: () => [] },
          page: {},
        } as unknown as YT.Playlist;

        const { mapPageVideos } = await import('./videoMapper');
        vi.mocked(mapPageVideos).mockReturnValueOnce({
          videos: Array.from({ length: 81 }, (_, i) => ({ id: `v${i}`, title: `Video ${i}` } as any)),
          rawCount: 81,
          failedCount: 0,
        });

        const mockClient = {
          getPlaylist: vi.fn().mockResolvedValue(page),
        } as unknown as Innertube;

        const pages = [];
        for await (const p of fetchPlaylistPages(mockClient, 'WL')) {
          pages.push(p);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].totalVideos).toBe(100);
        expect(pages[0].isTruncated).toBe(false);
      });

      it('boundary test: flags truncation when missingCount === 20 (100 declared, 80 raw fetched)', async () => {
        const page = {
          has_continuation: false,
          info: { total_items: '100 videos' },
          videos: { filterType: () => [] },
          page: {},
        } as unknown as YT.Playlist;

        const { mapPageVideos } = await import('./videoMapper');
        vi.mocked(mapPageVideos).mockReturnValueOnce({
          videos: Array.from({ length: 80 }, (_, i) => ({ id: `v${i}`, title: `Video ${i}` } as any)),
          rawCount: 80,
          failedCount: 0,
        });

        const mockClient = {
          getPlaylist: vi.fn().mockResolvedValue(page),
        } as unknown as Innertube;

        const pages = [];
        for await (const p of fetchPlaylistPages(mockClient, 'WL')) {
          pages.push(p);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].totalVideos).toBe(100);
        expect(pages[0].isTruncated).toBe(true);
      });

      it('boundary test: flags truncation when missingCount === 21 (100 declared, 79 raw fetched)', async () => {
        const page = {
          has_continuation: false,
          info: { total_items: '100 videos' },
          videos: { filterType: () => [] },
          page: {},
        } as unknown as YT.Playlist;

        const { mapPageVideos } = await import('./videoMapper');
        vi.mocked(mapPageVideos).mockReturnValueOnce({
          videos: Array.from({ length: 79 }, (_, i) => ({ id: `v${i}`, title: `Video ${i}` } as any)),
          rawCount: 79,
          failedCount: 0,
        });

        const mockClient = {
          getPlaylist: vi.fn().mockResolvedValue(page),
        } as unknown as Innertube;

        const pages = [];
        for await (const p of fetchPlaylistPages(mockClient, 'WL')) {
          pages.push(p);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].totalVideos).toBe(100);
        expect(pages[0].isTruncated).toBe(true);
      });
    });

    describe('playlistTitle extraction and error handling', () => {
      function fakeNode<T extends object>(type: string, data: T) {
        return {
          type,
          ...data,
          is: (...types: { type: string }[]) => types.some((t) => t.type === type),
        };
      }

      it('throws an error when the playlist shape is unrecognized', async () => {
        const { mapPageVideos } = await import('./videoMapper');
        vi.mocked(mapPageVideos).mockImplementationOnce(() => {
          throw new Error('Unrecognized playlist shape: expected playlist.videos, playlist.items, or sectionList');
        });

        const mockPlaylist = {
          has_continuation: false,
          getContinuation: async () => mockPlaylist,
          someOtherKey: 'value',
          header: {},
        };

        const mockClient = {
          getPlaylist: async () => mockPlaylist,
        } as unknown as Innertube;

        const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');

        await expect(async () => {
          for await (const _ of generator) {
            // should throw
          }
        }).rejects.toThrow('Unrecognized playlist shape');
      });

      it('yields playlistTitle extracted from modern PageHeader.page_title', async () => {
        const mockPlaylist = {
          has_continuation: false,
          getContinuation: async () => mockPlaylist,
          videos: { filterType: () => [] },
          messages: [{ text: 'No videos' }],
          page: {
            header: {
              item: () =>
                fakeNode('PageHeader', {
                  page_title: 'Задачи IT-собеседований',
                }),
            },
          },
        };

        const mockClient = {
          getPlaylist: async () => mockPlaylist,
        } as unknown as Innertube;

        const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');
        const pages = [];
        for await (const page of generator) {
          pages.push(page);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].playlistTitle).toBe('Задачи IT-собеседований');
      });

      it('yields playlistTitle extracted from legacy PlaylistHeader.title', async () => {
        const mockPlaylist = {
          has_continuation: false,
          getContinuation: async () => mockPlaylist,
          videos: { filterType: () => [] },
          messages: [{ text: 'No videos' }],
          page: {
            header: {
              item: () =>
                fakeNode('PlaylistHeader', {
                  title: { text: 'Переглянути пізніше' },
                }),
            },
          },
        };

        const mockClient = {
          getPlaylist: async () => mockPlaylist,
        } as unknown as Innertube;

        const generator = fetchPlaylistPages(mockClient, 'WL');
        const pages = [];
        for await (const page of generator) {
          pages.push(page);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].playlistTitle).toBe('Переглянути пізніше');
      });

      it('yields undefined playlistTitle when header has no recognized title', async () => {
        const mockPlaylist = {
          has_continuation: false,
          getContinuation: async () => mockPlaylist,
          videos: { filterType: () => [] },
          messages: [{ text: 'No videos' }],
          page: {
            header: {
              item: () => fakeNode('UnknownHeader', {}),
            },
          },
        };

        const mockClient = {
          getPlaylist: async () => mockPlaylist,
        } as unknown as Innertube;

        const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');
        const pages = [];
        for await (const page of generator) {
          pages.push(page);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].playlistTitle).toBeUndefined();
      });

      it('handles header extraction error gracefully without throwing', async () => {
        const mockPlaylist = {
          has_continuation: false,
          getContinuation: async () => mockPlaylist,
          videos: { filterType: () => [] },
          messages: [{ text: 'No videos' }],
          page: {
            header: {
              item: () => {
                throw new Error('Malformed header structure');
              },
            },
          },
        };

        const mockClient = {
          getPlaylist: async () => mockPlaylist,
        } as unknown as Innertube;

        const generator = fetchPlaylistPages(mockClient, 'CUSTOM_ID');
        const pages = [];
        for await (const page of generator) {
          pages.push(page);
        }

        expect(pages).toHaveLength(1);
        expect(pages[0].playlistTitle).toBeUndefined();
      });
    });
  });
});
