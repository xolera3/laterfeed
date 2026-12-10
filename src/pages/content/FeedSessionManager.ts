import type { CachedVideo, ExtractedMenuLabels, NativeCopiedThemedPalette, YtFeedItem } from '../../shared/types';

export interface FullFeedSource {
  playlistVideos: readonly CachedVideo[];
  currentOrder: readonly CachedVideo[];
  eligibleVideos: readonly CachedVideo[];
  canIncludeWatched: boolean;
  canChoosePlaylistOrder: boolean;
}

export interface ResetFullFeedOptions {
  targetId?: string;
  themedPalette?: NativeCopiedThemedPalette;
  menuLabels?: ExtractedMenuLabels;
  source?: FullFeedSource;
}

export interface HorizontalFeedSelection {
  items: YtFeedItem[];
  horizontal: boolean;
}

export class FeedSessionManager {
  private activeFeedOwner: object | undefined;
  private readonly feedSnapshots = new WeakMap<object, FeedSnapshot>();
  private readonly syntheticCommands = new WeakMap<object, object>();
  private readonly handledSyntheticCommands = new WeakSet<object>();
  private readonly removalRevisions = new Map<string, number>();
  private removalRevision = 0;
  public targetId: string | undefined;
  public fullFeedOffset: number = 0;
  public fullFeedVideos: CachedVideo[] = [];
  public fullFeedThemedPalette: NativeCopiedThemedPalette | undefined;
  public fullFeedMenuLabels: ExtractedMenuLabels | undefined;
  public fullFeedSource: FullFeedSource | undefined;
  /**
   * True when the user is viewing a native topic filter chip (e.g. Music, Gaming).
   * In this state, feed modification is bypassed so native category items are preserved.
   */
  public isNativeChipActive: boolean = false;

  /**
   * Tracks response objects already modified to prevent double-injection.
   */
  public readonly patchedResponses = new WeakSet<object>();

  /** Retains default-feed data even while native grid.contents holds a topic. */
  public readonly horizontalFeeds = new WeakMap<object, HorizontalFeedSelection>();

  /** Saves the outgoing feed on owner changes; the active feed lives in these fields. */
  activateFeed(owner: object): boolean {
    if (this.activeFeedOwner === owner) return false;
    this.saveActiveFeed();
    const saved = this.feedSnapshots.get(owner);
    if (saved) {
      this.restoreSnapshot(saved);
    } else {
      this.reset();
    }
    this.activeFeedOwner = owner;
    return !saved;
  }

  hasActiveFeed(): boolean {
    return this.activeFeedOwner !== undefined;
  }

  bindSyntheticCommand(command: object): void {
    if (this.activeFeedOwner) this.syntheticCommands.set(command, this.activeFeedOwner);
  }

  canHandleSyntheticCommand(command: object): boolean {
    return this.activeFeedOwner !== undefined
      && this.syntheticCommands.get(command) === this.activeFeedOwner
      && !this.handledSyntheticCommands.has(command);
  }

  markSyntheticCommandHandled(command: object): void {
    this.handledSyntheticCommands.add(command);
  }

  setNativeChipActive(active: boolean) {
    this.isNativeChipActive = active;
  }

  reset(targetId?: string) {
    this.targetId = targetId;
    this.fullFeedOffset = 0;
    this.fullFeedVideos = [];
    this.fullFeedThemedPalette = undefined;
    this.fullFeedMenuLabels = undefined;
    this.fullFeedSource = undefined;
    this.isNativeChipActive = false;
  }

  resetFullFeed(
    videos: CachedVideo[],
    options: ResetFullFeedOptions = {},
  ) {
    this.targetId = options.targetId;
    this.fullFeedOffset = 0;
    this.fullFeedVideos = [...videos];
    this.fullFeedThemedPalette = options.themedPalette;
    this.fullFeedMenuLabels = options.menuLabels;
    this.fullFeedSource = options.source;
    this.isNativeChipActive = false;
  }

  replaceFullFeedVideos(videos: readonly CachedVideo[]): void {
    this.fullFeedOffset = 0;
    this.fullFeedVideos = [...videos];
  }

  advanceOffset(nextOffset: number) {
    this.fullFeedOffset = nextOffset;
  }

  /**
   * Removes a video from fullFeedVideos by ID.
   * If the removed video was already rendered (index < fullFeedOffset),
   * decrements fullFeedOffset to maintain pagination alignment and prevent skipping items.
   */
  removeVideo(videoId: string): boolean {
    // Cached owners are held weakly and cannot be enumerated. Reconcile their
    // snapshots on restoration so a later replay cannot resurrect this removal.
    this.removalRevisions.set(videoId, ++this.removalRevision);
    if (this.fullFeedSource) {
      const keep = (video: CachedVideo) => video.id !== videoId;
      this.fullFeedSource = {
        ...this.fullFeedSource,
        playlistVideos: this.fullFeedSource.playlistVideos.filter(keep),
        currentOrder: this.fullFeedSource.currentOrder.filter(keep),
        eligibleVideos: this.fullFeedSource.eligibleVideos.filter(keep),
      };
    }
    const index = this.fullFeedVideos.findIndex((v) => v.id === videoId);
    if (index === -1) return false;
    this.fullFeedVideos.splice(index, 1);
    if (index < this.fullFeedOffset) {
      this.fullFeedOffset = Math.max(0, this.fullFeedOffset - 1);
    }
    return true;
  }

  updateTargetIfChanged(targetId: string | undefined): string | undefined {
    if (targetId && targetId !== this.targetId) {
      this.reset(targetId);
    }
    return this.targetId;
  }

  isActiveContinuationTarget(targetId: string | undefined): boolean {
    if (!targetId) return false;
    if (!this.targetId) return false;
    return targetId === this.targetId;
  }

  private saveActiveFeed(): void {
    if (!this.activeFeedOwner) return;
    this.feedSnapshots.set(this.activeFeedOwner, {
      targetId: this.targetId,
      offset: this.fullFeedOffset,
      videos: this.fullFeedVideos,
      themedPalette: this.fullFeedThemedPalette,
      menuLabels: this.fullFeedMenuLabels,
      source: this.fullFeedSource,
      isNativeChipActive: this.isNativeChipActive,
      removalRevision: this.removalRevision,
    });
  }

  private restoreSnapshot(snapshot: FeedSnapshot): void {
    this.targetId = snapshot.targetId;
    const removedSinceSnapshot = (video: CachedVideo): boolean =>
      (this.removalRevisions.get(video.id) ?? 0) > snapshot.removalRevision;
    const removedBeforeCursor = snapshot.videos.slice(0, snapshot.offset).filter(removedSinceSnapshot).length;
    this.fullFeedOffset = Math.max(0, snapshot.offset - removedBeforeCursor);
    this.fullFeedVideos = snapshot.videos.filter(video => !removedSinceSnapshot(video));
    this.fullFeedThemedPalette = snapshot.themedPalette;
    this.fullFeedMenuLabels = snapshot.menuLabels;
    this.fullFeedSource = snapshot.source ? {
      ...snapshot.source,
      playlistVideos: snapshot.source.playlistVideos.filter(video => !removedSinceSnapshot(video)),
      currentOrder: snapshot.source.currentOrder.filter(video => !removedSinceSnapshot(video)),
      eligibleVideos: snapshot.source.eligibleVideos.filter(video => !removedSinceSnapshot(video)),
    } : undefined;
    this.isNativeChipActive = snapshot.isNativeChipActive;
  }
}

interface FeedSnapshot {
  targetId: string | undefined;
  offset: number;
  videos: CachedVideo[];
  themedPalette: NativeCopiedThemedPalette | undefined;
  menuLabels: ExtractedMenuLabels | undefined;
  source: FullFeedSource | undefined;
  isNativeChipActive: boolean;
  removalRevision: number;
}
