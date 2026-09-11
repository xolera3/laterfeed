import type { CachedVideo, ExtractedMenuLabels, NativeCopiedThemedPalette } from '../../shared/types';

export interface ResetFullFeedOptions {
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

  advanceOffset(nextOffset: number) {
    this.fullFeedOffset = nextOffset;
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
