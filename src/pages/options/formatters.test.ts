import { describe, it, expect } from 'vitest';
import {
  formatRelativeTime,
  clampSyncInterval,
  clampFullSyncInterval,
  clampMaxVideos,
  clampWatchedThreshold,
  extractPlaylistId,
  extractOptionalPlaylistId,
  getPlaylistDisplayName,
} from './formatters';
import { DEFAULT_PLAYLIST_ID } from '../../shared/types';

describe('formatters', () => {
  describe('formatRelativeTime', () => {
    it('returns "Never" for undefined or 0 timestamp', () => {
      expect(formatRelativeTime(undefined)).toBe('Never');
      expect(formatRelativeTime(0)).toBe('Never');
    });

    it('returns "Just now" for times under 45 seconds ago', () => {
      const now = 1_700_000_000_000;
      expect(formatRelativeTime(now - 10_000, now)).toBe('Just now');
      expect(formatRelativeTime(now - 44_000, now)).toBe('Just now');
    });

    it('returns "Xm ago" for times between 45 seconds and 60 minutes', () => {
      const now = 1_700_000_000_000;
      expect(formatRelativeTime(now - 60_000, now)).toBe('1m ago');
      expect(formatRelativeTime(now - 3_000_000, now)).toBe('50m ago');
    });

    it('returns "Xh ago" for times between 1 hour and 24 hours', () => {
      const now = 1_700_000_000_000;
      expect(formatRelativeTime(now - 3_600_000, now)).toBe('1h ago');
      expect(formatRelativeTime(now - 72_000_000, now)).toBe('20h ago');
    });

    it('returns "Xd ago" for times beyond 24 hours', () => {
      const now = 1_700_000_000_000;
      expect(formatRelativeTime(now - 86_400_000, now)).toBe('1d ago');
      expect(formatRelativeTime(now - 259_200_000, now)).toBe('3d ago');
    });
  });

  describe('clampSyncInterval', () => {
    it('clamps below minimum to 1', () => {
      expect(clampSyncInterval('0')).toBe('1');
      expect(clampSyncInterval('-10')).toBe('1');
    });

    it('clamps above maximum to 1440', () => {
      expect(clampSyncInterval('2000')).toBe('1440');
    });

    it('handles non-numeric inputs by returning default 30', () => {
      expect(clampSyncInterval('abc')).toBe('30');
    });

    it('preserves valid numbers within range', () => {
      expect(clampSyncInterval('45')).toBe('45');
      expect(clampSyncInterval(60)).toBe('60');
    });
  });

  describe('clampFullSyncInterval', () => {
    it('clamps below minimum to 15', () => {
      expect(clampFullSyncInterval('0')).toBe('15');
      expect(clampFullSyncInterval('10')).toBe('15');
    });

    it('clamps above maximum to 10080', () => {
      expect(clampFullSyncInterval('20000')).toBe('10080');
    });

    it('handles non-numeric inputs by returning default 1440', () => {
      expect(clampFullSyncInterval('xyz')).toBe('1440');
    });

    it('preserves valid numbers within range', () => {
      expect(clampFullSyncInterval('720')).toBe('720');
      expect(clampFullSyncInterval(2880)).toBe('2880');
    });
  });

  describe('clampMaxVideos', () => {
    it('clamps below minimum to 20', () => {
      expect(clampMaxVideos('5')).toBe(20);
      expect(clampMaxVideos(0)).toBe(20);
    });

    it('clamps above maximum to 5000', () => {
      expect(clampMaxVideos('10000')).toBe(5000);
    });

    it('handles non-numeric inputs by returning default 500', () => {
      expect(clampMaxVideos('invalid')).toBe(500);
    });

    it('preserves valid numbers within range', () => {
      expect(clampMaxVideos('250')).toBe(250);
      expect(clampMaxVideos(1000)).toBe(1000);
    });
  });

  describe('clampWatchedThreshold', () => {
    it('clamps below 1 to 1', () => {
      expect(clampWatchedThreshold('0')).toBe(1);
    });

    it('clamps above 100 to 100', () => {
      expect(clampWatchedThreshold('150')).toBe(100);
    });

    it('handles invalid inputs by returning default 80', () => {
      expect(clampWatchedThreshold('xyz')).toBe(80);
    });

    it('preserves valid threshold numbers', () => {
      expect(clampWatchedThreshold('75')).toBe(75);
      expect(clampWatchedThreshold(90)).toBe(90);
    });
  });

  describe('extractPlaylistId', () => {
    it('returns DEFAULT_PLAYLIST_ID for undefined, empty or whitespace inputs', () => {
      expect(extractPlaylistId(undefined)).toBe(DEFAULT_PLAYLIST_ID);
      expect(extractPlaylistId('')).toBe(DEFAULT_PLAYLIST_ID);
      expect(extractPlaylistId('   ')).toBe(DEFAULT_PLAYLIST_ID);
    });

    it('returns DEFAULT_PLAYLIST_ID for DEFAULT_PLAYLIST_ID or case-insensitive "wl"', () => {
      expect(extractPlaylistId(DEFAULT_PLAYLIST_ID)).toBe(DEFAULT_PLAYLIST_ID);
      expect(extractPlaylistId('wl')).toBe(DEFAULT_PLAYLIST_ID);
      expect(extractPlaylistId('  wl  ')).toBe(DEFAULT_PLAYLIST_ID);
    });

    it('extracts playlist ID from standard youtube.com/playlist?list= URLs', () => {
      expect(extractPlaylistId('https://www.youtube.com/playlist?list=PL4fGSIndQ_t0U3iAejkqG0Lco1hReaoau')).toBe(
        'PL4fGSIndQ_t0U3iAejkqG0Lco1hReaoau'
      );
      expect(extractPlaylistId('https://youtube.com/playlist?list=PLxyz_123-abc&si=track123')).toBe('PLxyz_123-abc');
    });

    it('extracts playlist ID from watch URLs with list parameter', () => {
      expect(extractPlaylistId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123456&index=1')).toBe('PL123456');
      expect(extractPlaylistId('https://youtu.be/dQw4w9WgXcQ?list=PL123456')).toBe('PL123456');
    });

    it('normalizes extracted list=WL to uppercase "WL"', () => {
      expect(extractPlaylistId('https://www.youtube.com/playlist?list=wl')).toBe('WL');
      expect(extractPlaylistId('https://www.youtube.com/watch?v=abc&list=WL')).toBe('WL');
    });

    it('preserves raw alphanumeric playlist IDs', () => {
      expect(extractPlaylistId('PL4fGSIndQ_t0U3iAejkqG0Lco1hReaoau')).toBe('PL4fGSIndQ_t0U3iAejkqG0Lco1hReaoau');
      expect(extractPlaylistId('LL')).toBe('LL');
      expect(extractPlaylistId('  ll  ')).toBe('LL');
      expect(extractPlaylistId('https://www.youtube.com/playlist?list=lm')).toBe('LM');
      expect(extractPlaylistId('PLlowerAndUpper')).toBe('PLlowerAndUpper');
      expect(extractPlaylistId('RD12345')).toBe('RD12345');
    });
  });

  describe('extractOptionalPlaylistId', () => {
    it('returns empty string for empty or whitespace input', () => {
      expect(extractOptionalPlaylistId(undefined)).toBe('');
      expect(extractOptionalPlaylistId('')).toBe('');
      expect(extractOptionalPlaylistId('   ')).toBe('');
    });

    it('extracts and normalizes list URLs and IDs', () => {
      expect(extractOptionalPlaylistId('https://www.youtube.com/playlist?list=PLArchive_1')).toBe('PLArchive_1');
      expect(extractOptionalPlaylistId(' wl ')).toBe('WL');
      expect(extractOptionalPlaylistId('ll')).toBe('LL');
    });
  });

  describe('getPlaylistDisplayName', () => {
    it('returns "Watch Later" for empty, undefined, whitespace, or WL/wl', () => {
      expect(getPlaylistDisplayName(undefined)).toBe('Watch Later');
      expect(getPlaylistDisplayName('')).toBe('Watch Later');
      expect(getPlaylistDisplayName('   ')).toBe('Watch Later');
      expect(getPlaylistDisplayName('WL')).toBe('Watch Later');
      expect(getPlaylistDisplayName('wl')).toBe('Watch Later');
      expect(getPlaylistDisplayName('  wl  ')).toBe('Watch Later');
    });

    it('returns "Liked Videos" for LL/ll', () => {
      expect(getPlaylistDisplayName('LL')).toBe('Liked Videos');
      expect(getPlaylistDisplayName('ll')).toBe('Liked Videos');
    });

    it('returns "Liked Music" for LM/lm', () => {
      expect(getPlaylistDisplayName('LM')).toBe('Liked Music');
      expect(getPlaylistDisplayName('lm')).toBe('Liked Music');
    });

    it('returns fallback stub "Custom Playlist" for custom IDs', () => {
      expect(getPlaylistDisplayName('PL4fGSIndQ_t0U3iAejkqG0Lco1hReaoau')).toBe('Custom Playlist');
      expect(getPlaylistDisplayName('RD12345')).toBe('Custom Playlist');
      expect(getPlaylistDisplayName('custom_id')).toBe('Custom Playlist');
    });

    it('prefers non-empty customTitle for custom playlists', () => {
      expect(getPlaylistDisplayName('PL12345', 'My Rock Favorites')).toBe('My Rock Favorites');
      expect(getPlaylistDisplayName('RD12345', 'Radio Mix')).toBe('Radio Mix');
    });

    it('always preserves canonical names for system playlists (WL, LL, LM) even if customTitle is provided', () => {
      expect(getPlaylistDisplayName('WL', 'Saved Videos')).toBe('Watch Later');
      expect(getPlaylistDisplayName('wl', 'Later List')).toBe('Watch Later');
      expect(getPlaylistDisplayName('LL', 'Favorite Videos')).toBe('Liked Videos');
      expect(getPlaylistDisplayName('LM', 'Music I Like')).toBe('Liked Music');
    });

    it('ignores whitespace-only or empty customTitle and uses standard fallback', () => {
      expect(getPlaylistDisplayName('PL12345', '')).toBe('Custom Playlist');
      expect(getPlaylistDisplayName('PL12345', '   ')).toBe('Custom Playlist');
      expect(getPlaylistDisplayName('WL', '   ')).toBe('Watch Later');
    });
  });
});


