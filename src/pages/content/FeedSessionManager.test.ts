import { describe, it, expect, beforeEach } from 'vitest';
import { FeedSessionManager } from './FeedSessionManager';
import type { CachedVideo } from '../../shared/types';

describe('FeedSessionManager', () => {
  let manager: FeedSessionManager;

  beforeEach(() => {
    manager = new FeedSessionManager();
  });

  const createVideo = (id: string): CachedVideo => ({
    id,
    title: `Title ${id}`,
    thumbnailUrl: `https://img/${id}`,
  });

  it('initializes with default values', () => {
    expect(manager.targetId).toBeUndefined();
    expect(manager.fullFeedOffset).toBe(0);
    expect(manager.fullFeedVideos).toEqual([]);
    expect(manager.isNativeChipActive).toBe(false);
  });

  it('resets full feed state correctly', () => {
    const videos = [createVideo('v1'), createVideo('v2')];
    manager.resetFullFeed(videos, { targetId: 'target-1' });

    expect(manager.targetId).toBe('target-1');
    expect(manager.fullFeedOffset).toBe(0);
    expect(manager.fullFeedVideos).toEqual(videos);
    expect(manager.isNativeChipActive).toBe(false);
  });

  describe('removeVideo', () => {
    it('returns false if video does not exist', () => {
      manager.resetFullFeed([createVideo('v1'), createVideo('v2')]);
      expect(manager.removeVideo('v3')).toBe(false);
      expect(manager.fullFeedVideos.length).toBe(2);
    });

    it('removes unrendered video (index >= fullFeedOffset) without shifting offset', () => {
      const v1 = createVideo('v1');
      const v2 = createVideo('v2');
      const v3 = createVideo('v3');
      manager.resetFullFeed([v1, v2, v3]);
      manager.advanceOffset(1); // v1 is rendered, v2 and v3 are pending

      const removed = manager.removeVideo('v3');
      expect(removed).toBe(true);
      expect(manager.fullFeedVideos.map((v) => v.id)).toEqual(['v1', 'v2']);
      expect(manager.fullFeedOffset).toBe(1); // unchanged
    });

    it('removes rendered video (index < fullFeedOffset) and decrements offset', () => {
      const v1 = createVideo('v1');
      const v2 = createVideo('v2');
      const v3 = createVideo('v3');
      manager.resetFullFeed([v1, v2, v3]);
      manager.advanceOffset(2); // v1 and v2 are rendered

      const removed = manager.removeVideo('v1');
      expect(removed).toBe(true);
      expect(manager.fullFeedVideos.map((v) => v.id)).toEqual(['v2', 'v3']);
      expect(manager.fullFeedOffset).toBe(1); // decremented from 2 to 1
    });

    it('clamps fullFeedOffset to 0 when offset is 0', () => {
      const v1 = createVideo('v1');
      manager.resetFullFeed([v1]);
      expect(manager.fullFeedOffset).toBe(0);

      manager.removeVideo('v1');
      expect(manager.fullFeedOffset).toBe(0);
    });
  });

  describe('restoreFullFeed', () => {
    it('restores full feed state with custom offset and options', () => {
      const videos = [createVideo('v1'), createVideo('v2'), createVideo('v3')];
      manager.restoreFullFeed(videos, 2, {
        targetId: 'target-restored',
        themedPalette: { lightTheme: { color: '#fff' } } as any,
        menuLabels: { share: 'Share' },
      });

      expect(manager.targetId).toBe('target-restored');
      expect(manager.fullFeedOffset).toBe(2);
      expect(manager.fullFeedVideos).toEqual(videos);
      expect(manager.fullFeedThemedPalette).toEqual({ lightTheme: { color: '#fff' } });
      expect(manager.fullFeedMenuLabels).toEqual({ share: 'Share' });
      expect(manager.isNativeChipActive).toBe(false);
    });
  });
});
