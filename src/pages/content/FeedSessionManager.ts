import type { CachedVideo, ExtractedMenuLabels, NativeCopiedThemedPalette } from '../../shared/types';

export interface ResetFullFeedOptions {
  targetId?: string;
  themedPalette?: NativeCopiedThemedPalette;
  menuLabels?: ExtractedMenuLabels;
}

export interface PatchedResponseMeta {
  offset: number;
  videos: CachedVideo[];
  targetId?: string;
  themedPalette?: NativeCopiedThemedPalette;
  menuLabels?: ExtractedMenuLabels;
}

export class FeedSessionManager {
  public targetId: string | undefined;
  public fullFeedOffset: number = 0;
  public fullFeedVideos: CachedVideo[] = [];
  public fullFeedThemedPalette: NativeCopiedThemedPalette | undefined;
  public fullFeedMenuLabels: ExtractedMenuLabels | undefined;
  /**
   * True when the user is viewing a native topic filter chip (e.g. Music, Gaming).
   * In this state, feed modification is bypassed so native category items are preserved.
   */
  public isNativeChipActive: boolean = false;

  /**
   * Tracks response objects already modified to prevent double-injection.
   */
  public readonly patchedResponses = new WeakSet<object>();

  /**
   * Stores pagination metadata associated with patched feed arrays
   * to allow seamless session restoration on Back/BFCache navigation.
   */
  public readonly patchedResponseMetadata = new WeakMap<object, PatchedResponseMeta>();

  /** Keep each native payload's top-row placement stable through replay and Back. */
  public readonly horizontalRowChoices = new WeakMap<object, boolean>();

  setNativeChipActive(active: boolean) {
    this.isNativeChipActive = active;
  }

  reset(targetId?: string) {
    this.targetId = targetId;
    this.fullFeedOffset = 0;
    this.fullFeedVideos = [];
    this.fullFeedThemedPalette = undefined;
    this.fullFeedMenuLabels = undefined;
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
    this.isNativeChipActive = false;
  }

  restoreFullFeed(
    videos: CachedVideo[],
    offset: number,
    options: ResetFullFeedOptions = {},
  ) {
    this.targetId = options.targetId;
    this.fullFeedOffset = offset;
    this.fullFeedVideos = [...videos];
    this.fullFeedThemedPalette = options.themedPalette;
    this.fullFeedMenuLabels = options.menuLabels;
    this.isNativeChipActive = false;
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
    if (!targetId) return true;
    if (!this.targetId) return false;
    return targetId === this.targetId;
  }
}
