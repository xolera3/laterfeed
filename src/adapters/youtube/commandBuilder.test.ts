import { describe, it, expect } from 'vitest';
import {
  buildWebCommand,
  buildWatchEndpoint,
  buildChannelEndpoint,
  buildAddToQueueCommand,
  ROOT_VE_WATCH,
  ROOT_VE_CHANNEL,
  WEB_PAGE_TYPE_WATCH,
  WEB_PAGE_TYPE_CHANNEL,
  API_URL_BROWSE,
  API_URL_CREATE_PLAYLIST,
  LIST_TYPE_QUEUE,
  CREATE_QUEUE_PARAMS,
} from './commandBuilder';
import type { CachedVideo } from '../../shared/types';

const testVideo: CachedVideo = {
  id: 'abc_123',
  title: 'Test Video',
  thumbnailUrl: 'https://example.com/thumb.jpg',
  authorName: 'Channel Name',
  authorUrl: '/@channel',
  authorId: 'UC123456',
};

describe('commandBuilder', () => {
  describe('buildWebCommand', () => {
    it('builds webCommandMetadata with only defined fields', () => {
      const cmd = buildWebCommand({
        url: '/watch?v=abc_123',
        pageType: WEB_PAGE_TYPE_WATCH,
        rootVe: ROOT_VE_WATCH,
      });

      expect(cmd.commandMetadata.webCommandMetadata).toEqual({
        url: '/watch?v=abc_123',
        webPageType: WEB_PAGE_TYPE_WATCH,
        rootVe: ROOT_VE_WATCH,
      });
    });

    it('supports sendPost and apiUrl flags', () => {
      const cmd = buildWebCommand({
        apiUrl: '/youtubei/v1/test',
        sendPost: true,
      });

      expect(cmd.commandMetadata.webCommandMetadata).toEqual({
        apiUrl: '/youtubei/v1/test',
        sendPost: true,
      });
    });
  });

  describe('buildWatchEndpoint', () => {
    it('creates watch endpoint with webCommandMetadata and watchEndpoint', () => {
      const endpoint = buildWatchEndpoint(testVideo);

      expect(endpoint.watchEndpoint.videoId).toBe('abc_123');
      expect(endpoint.commandMetadata.webCommandMetadata.url).toBe('/watch?v=abc_123');
      expect(endpoint.commandMetadata.webCommandMetadata.webPageType).toBe(WEB_PAGE_TYPE_WATCH);
      expect(endpoint.commandMetadata.webCommandMetadata.rootVe).toBe(ROOT_VE_WATCH);
    });
  });

  describe('buildChannelEndpoint', () => {
    it('creates browse endpoint with channel URL and browseId', () => {
      const endpoint = buildChannelEndpoint(testVideo);

      expect(endpoint.browseEndpoint.browseId).toBe('UC123456');
      expect(endpoint.browseEndpoint.canonicalBaseUrl).toBe('/@channel');
      expect(endpoint.commandMetadata.webCommandMetadata.url).toBe('/@channel');
      expect(endpoint.commandMetadata.webCommandMetadata.webPageType).toBe(WEB_PAGE_TYPE_CHANNEL);
      expect(endpoint.commandMetadata.webCommandMetadata.rootVe).toBe(ROOT_VE_CHANNEL);
      expect(endpoint.commandMetadata.webCommandMetadata.apiUrl).toBe(API_URL_BROWSE);
    });

    it('falls back to /channel/{authorId} if authorUrl is missing', () => {
      const videoNoUrl: CachedVideo = {
        id: 'xyz',
        title: 'Video',
        thumbnailUrl: 'https://example.com/thumb.jpg',
        authorId: 'UC_FALLBACK',
      };
      const endpoint = buildChannelEndpoint(videoNoUrl);
      expect(endpoint.browseEndpoint.canonicalBaseUrl).toBe('/channel/UC_FALLBACK');
    });
  });

  describe('buildAddToQueueCommand', () => {
    it('creates addToPlaylistCommand matching YouTube queue payload', () => {
      const cmd = buildAddToQueueCommand(testVideo);

      expect(cmd.addToPlaylistCommand.openMiniplayer).toBe(true);
      expect(cmd.addToPlaylistCommand.videoId).toBe('abc_123');
      expect(cmd.addToPlaylistCommand.listType).toBe(LIST_TYPE_QUEUE);
      expect(cmd.addToPlaylistCommand.videoIds).toEqual(['abc_123']);
      expect(cmd.addToPlaylistCommand.videoCommand.watchEndpoint.videoId).toBe('abc_123');

      const onCreate = cmd.addToPlaylistCommand.onCreateListCommand;
      expect(onCreate.commandMetadata.webCommandMetadata.apiUrl).toBe(API_URL_CREATE_PLAYLIST);
      expect(onCreate.commandMetadata.webCommandMetadata.sendPost).toBe(true);
      expect(onCreate.createPlaylistServiceEndpoint.videoIds).toEqual(['abc_123']);
      expect(onCreate.createPlaylistServiceEndpoint.params).toBe(CREATE_QUEUE_PARAMS);
    });
  });
});
