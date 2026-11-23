import { describe, it, expect, vi } from 'vitest';
import { fetchPlaylistPages } from './playlistFetcher';
import type { Innertube } from 'youtubei.js/web';

const backgroundLog = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('./backgroundLogger', () => ({ bgLogger: backgroundLog }));

vi.mock('./videoMapper', () => ({
  mapPageVideos: vi.fn(() => ({ videos: [{ id: 'v1', title: 'Video 1' }], failedCount: 0 })),
  readNonEmptyString: vi.fn((s) => (typeof s === 'string' && s.trim() ? s.trim() : undefined)),
  textOf: vi.fn((t) => (typeof t === 'string' ? t.trim() : t?.text?.trim() ?? (t ? String(t) : undefined))),
}));

describe('fetchPlaylistPages', () => {
  it('records one aggregate warning for mapping failures without playlist identifiers', async () => {
    const page = { has_continuation: false };
    const { mapPageVideos } = await import('./videoMapper');
    vi.mocked(mapPageVideos).mockReturnValueOnce({ videos: [], failedCount: 3 });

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

  it('yields each page and stops when the response has no continuation', async () => {
    const getContinuation = vi.fn().mockResolvedValue({ has_continuation: false });
    const getPlaylist = vi.fn().mockResolvedValue({ has_continuation: true, getContinuation });
    const client = { getPlaylist } as unknown as Innertube;
    const pages = fetchPlaylistPages(client, 'WL');

    await expect(pages.next()).resolves.toMatchObject({ done: false, value: { pageNumber: 1 } });
    expect(getPlaylist).toHaveBeenCalledWith('WL');
    expect(getContinuation).not.toHaveBeenCalled();

    await expect(pages.next()).resolves.toMatchObject({ done: false, value: { pageNumber: 2 } });
    await expect(pages.next()).resolves.toMatchObject({ done: true });
    expect(getContinuation).toHaveBeenCalledOnce();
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
