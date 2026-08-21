import { describe, it, expect } from 'vitest';
import {
  formatRelativeTime,
  clampSyncInterval,
  clampFullSyncInterval,
  clampMaxVideos,
  clampWatchedThreshold,
} from './formatters';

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
});
