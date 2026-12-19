import { describe, it, expect, beforeEach } from 'vitest';
import { FeedSessionManager } from './FeedSessionManager';
import type { CachedVideo } from '../../shared/types';
import type { PanelFeedSettings } from './horizontalRowSearch';

const DEFAULT_PANEL_SETTINGS: PanelFeedSettings = {
  videoOrder: 'default',
};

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

  it('preserves each feed snapshot by owner identity and treats a new grid as new despite equal target ids', () => {
    const firstGrid = {};
    const secondGrid = {};
    expect(manager.activateFeed(firstGrid)).toBe(true);
    manager.resetFullFeed([createVideo('v1'), createVideo('v2')], { targetId: 'same' });
    manager.advanceOffset(1);
    expect(manager.activateFeed(secondGrid)).toBe(true);
    expect(manager.fullFeedOffset).toBe(0);
    manager.resetFullFeed([createVideo('other')], { targetId: 'same' });
    manager.advanceOffset(1);
    expect(manager.activateFeed(firstGrid)).toBe(false);
    expect(manager.fullFeedOffset).toBe(1);
    expect(manager.fullFeedVideos.map(video => video.id)).toEqual(['v1', 'v2']);
    expect(manager.activateFeed(firstGrid)).toBe(false);
  });

  it('accepts a synthetic command only once for the feed that created it', () => {
    const command = {};
    const firstGrid = {};
    manager.activateFeed(firstGrid);
    manager.bindSyntheticCommand(command);
    expect(manager.canHandleSyntheticCommand(command)).toBe(true);
    manager.markSyntheticCommandHandled(command);
    expect(manager.canHandleSyntheticCommand(command)).toBe(false);
    manager.activateFeed({});
    expect(manager.canHandleSyntheticCommand(command)).toBe(false);
  });

  it('restores the latest pagination, removals and chip state after switching owners', () => {
    const firstGrid = {};
    const secondGrid = {};
    manager.activateFeed(firstGrid);
    manager.resetFullFeed([createVideo('v1'), createVideo('v2'), createVideo('v3')], {
      targetId: 'first', menuLabels: { share: 'Share' },
    });
    manager.advanceOffset(2);
    manager.removeVideo('v1');
    manager.setNativeChipActive(true);

    manager.activateFeed(secondGrid);
    manager.resetFullFeed([createVideo('other')], { targetId: 'second' });
    manager.activateFeed(firstGrid);
    expect(manager.targetId).toBe('first');
    expect(manager.fullFeedVideos.map(video => video.id)).toEqual(['v2', 'v3']);
    expect(manager.fullFeedOffset).toBe(1);
    expect(manager.fullFeedMenuLabels).toEqual({ share: 'Share' });
    expect(manager.isNativeChipActive).toBe(true);

    manager.reset('reset-first');
    manager.activateFeed(secondGrid);
    manager.activateFeed(firstGrid);
    expect(manager.targetId).toBe('reset-first');
    expect(manager.fullFeedVideos).toEqual([]);
    expect(manager.fullFeedOffset).toBe(0);
    expect(manager.fullFeedMenuLabels).toBeUndefined();
    expect(manager.isNativeChipActive).toBe(false);
  });

  it('reconciles removals made while another owner is active without double-adjusting the restored cursor', () => {
    const firstGrid = {};
    const secondGrid = {};
    manager.activateFeed(firstGrid);
    manager.resetFullFeed([
      createVideo('rendered-removed'),
      createVideo('rendered-kept'),
      createVideo('pending-kept'),
      createVideo('pending-removed'),
    ], { targetId: 'first' });
    manager.advanceOffset(2);

    // Switching owners saves A at cursor 2. Its rendered and pending videos are
    // then removed while B is active, so neither is in the active video array.
    manager.activateFeed(secondGrid);
    manager.resetFullFeed([createVideo('other')], { targetId: 'second' });
    expect(manager.removeVideo('rendered-removed')).toBe(false);
    expect(manager.removeVideo('pending-removed')).toBe(false);

    // A later owner snapshot can contain the same ID again if it was re-added
    // after deletion; its newer snapshot revision must keep that video.
    manager.resetFullFeed([
      createVideo('other'),
      createVideo('rendered-removed'),
    ], { targetId: 'second' });
    manager.advanceOffset(1);

    manager.activateFeed(firstGrid);
    expect(manager.fullFeedVideos.map(video => video.id)).toEqual(['rendered-kept', 'pending-kept']);
    expect(manager.fullFeedOffset).toBe(1);

    // Saving and restoring the already-reconciled snapshot must not apply the
    // rendered removal to its cursor a second time.
    manager.activateFeed(secondGrid);
    expect(manager.fullFeedVideos.map(video => video.id)).toEqual(['other', 'rendered-removed']);
    expect(manager.fullFeedOffset).toBe(1);
    manager.activateFeed(firstGrid);
    expect(manager.fullFeedVideos.map(video => video.id)).toEqual(['rendered-kept', 'pending-kept']);
    expect(manager.fullFeedOffset).toBe(1);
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

    it('reconciles fullFeedSource arrays on removeVideo and restoreSnapshot', () => {
      const firstGrid = {};
      const v1 = createVideo('v1');
      const v2 = createVideo('v2');
      manager.activateFeed(firstGrid);
      manager.resetFullFeed([v2], {
        targetId: 'first',
        source: {
          baseVideos: [v1, v2],
          currentOrder: [v1, v2],
          settings: DEFAULT_PANEL_SETTINGS,
          confirmedResult: { matches: 1, total: 2 },
        },
      });
      manager.activateFeed({});
      manager.removeVideo('v2');
      manager.activateFeed(firstGrid);
      expect(manager.fullFeedSource?.baseVideos.map(v => v.id)).toEqual(['v1']);
      expect(manager.fullFeedSource?.currentOrder.map(v => v.id)).toEqual(['v1']);
    });
  });

});
