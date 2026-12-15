import type { CreateCardOptions } from '../../adapters/youtube/cardCreator';
import { extractMenuLabels, extractThemedPalette } from '../../adapters/youtube/feedInjector';
import { observeHomeOwnership } from '../../adapters/youtube/homeReadiness';
import { readNativeGridGeometry } from '../../adapters/youtube/nativeGrid';
import { reportFeedIssue, traceFeed, type HorizontalRowFailureReason } from './feedLogging';
import { isActivePage } from '../../shared/pageRouter';
import { emit, SET_SEARCH_PANEL_VISIBILITY_EVENT } from '../../shared/bridge';
import { getInjectableVideos, isCacheOwnerValid, usesHorizontalTopRow, type ModifyContext } from './feedModifier';
import { pickPanelFeedSettings, resolvePanelPresentation, type PanelFeedSettings } from './horizontalRowSearch';
import { HorizontalRowView } from './HorizontalRowView';
import { logger } from '../../shared/logger';
import type { RowDiagnostics } from '../../shared/tabDiagnostics';
import type { CachedVideo } from '../../shared/types';
import type { HorizontalFeedSelection } from './FeedSessionManager';

function reconcileOrder(previousOrder: readonly CachedVideo[], currentVideos: readonly CachedVideo[]): CachedVideo[] {
  const byId = new Map<string, CachedVideo[]>();
  for (const video of currentVideos) {
    const queue = byId.get(video.id);
    if (queue) queue.push(video);
    else byId.set(video.id, [video]);
  }
  const surviving: CachedVideo[] = [];
  for (const video of previousOrder) {
    const match = byId.get(video.id)?.shift();
    if (match) surviving.push(match);
  }
  for (const remaining of byId.values()) {
    surviving.push(...remaining);
  }
  return surviving;
}

const log = logger.withContext('Row');
const HOME = 'ytd-browse[page-subtype="home"]';

interface CapturedSelection {
  feed: HorizontalFeedSelection;
  options: CreateCardOptions;
}

interface MountedRow {
  view: HorizontalRowView;
  selection: CapturedSelection;
  home: HTMLElement;
  grid: HTMLElement;
  contents: HTMLElement;
}

/** Bounded, cancellable readiness wait; no observer remains to repair YouTube's DOM. */
export class CustomHorizontalRow {
  private mounted: MountedRow | null = null;
  private waiting: MutationObserver | null = null;
  private removal: MutationObserver | null = null;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private failed = false;
  private navigating = false;
  private waitingFailureReason: HorizontalRowFailureReason | undefined;
  private selection: CapturedSelection | null = null;
  private searchPanelVisible: boolean | undefined;
  private sessionPresentation: { settings: PanelFeedSettings; currentOrder: readonly CachedVideo[] } | null = null;

  constructor(private readonly context: () => ModifyContext) {}

  /** Current owned fields only; no diagnostic state participates in reconciliation. */
  getDiagnostics(): RowDiagnostics {
    const view = this.mounted?.view.getDiagnostics();
    return {
      state: this.failed ? 'omitted' : view ? !view.active ? 'paused' : view.ready ? 'visible' : 'mounted-hidden'
        : this.waiting ? 'waiting' : this.selection?.feed.horizontal ? 'selected' : 'not-selected',
      attached: view?.attached ?? false,
      cardCount: view?.cardCount ?? 0,
    };
  }

  resetAccount(): void {
    this.clear('account-reset');
    this.selection = null;
    this.sessionPresentation = null;
    this.failed = false;
    this.navigating = false;
  }

  beginFeed(): void {
    this.failed = false;
    // A refreshed payload does not invalidate a snapshot still owned by the
    // native cached home. Native container replacement is observed separately.
    if (this.mounted?.view.isAttached) {
      this.selection = this.mounted.selection;
      this.stopWaiting();
      return;
    }
    this.selection = null;
    this.sessionPresentation = null;
    this.clear('new-feed');
  }

  captureFeed(feed: HorizontalFeedSelection): void {
    this.selection = {
      feed,
      options: feed.horizontal ? { themedPalette: extractThemedPalette(feed.items), menuLabels: extractMenuLabels(feed.items) } : {},
    };
    this.refresh();
  }

  /** Applies native chip state already normalized by the shared coordinator. */
  nativeChipChanged(topic: boolean): void {
    this.clear('chip-changed');
    if (!topic) {
      this.failed = false;
      this.refresh();
    }
  }

  navigateStart(): void {
    this.navigating = true;
    this.beginFeed();
  }

  navigateFinish(): void {
    this.navigating = false;
    this.failed = false;
    this.refresh();
  }

  videoRemoved(videoId: string): void {
    if (this.sessionPresentation) {
      this.sessionPresentation = {
        ...this.sessionPresentation,
        currentOrder: this.sessionPresentation.currentOrder.filter(video => video.id !== videoId),
      };
    }
    this.mounted?.view.videoRemoved(videoId);
  }

  refresh(): void {
    if (this.frame) return;
    // Keep native feed rendering outside this task; failures cannot escape its boundary.
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      try {
        this.reconcile();
      } catch (error) {
        this.fail('row-render-failed', error);
      }
    });
  }

  private reconcile(): void {
    if (this.navigating) return;
    const context = this.context();
    const bridge = context.bridgeData;
    if (!bridge?.settings.enabled || !usesHorizontalTopRow(bridge.settings) || this.selection?.feed.horizontal === false) {
      this.clear('not-selected');
      return;
    }
    if (!isCacheOwnerValid(context)) {
      this.clear('owner-or-routing-mismatch');
      return;
    }
    this.updateMount();
    if (!isActivePage(context.currentPage)) {
      this.stopWaiting();
      return;
    }
    if (context.feedSession.isNativeChipActive) {
      this.clear('native-chip');
      return;
    }
    // Keep the owned snapshot across storage updates and cached navigation.
    // Native container replacement or explicit clearing ends its lifetime.
    if (this.failed || this.mounted || !this.selection?.feed.horizontal) return;
    const selection = this.selection;
    const videos = getInjectableVideos(bridge);
    if (!bridge.cachePlaylistId || videos.length === 0) {
      this.clear('no-eligible-videos');
      return;
    }

    const grid = document.querySelector(`${HOME}:not([hidden]) ytd-rich-grid-renderer`);
    const contents = grid?.querySelector(':scope > #contents');
    const home = grid?.closest(HOME);
    if (!(grid instanceof HTMLElement) || !(contents instanceof HTMLElement) || !(home instanceof HTMLElement)) {
      this.wait('native-grid-unavailable');
      return;
    }
    if (!readNativeGridGeometry(contents)) {
      this.wait('native-geometry-unavailable');
      return;
    }
    if (!customElements.get('ytd-rich-item-renderer')) {
      this.wait('native-card-unavailable');
      return;
    }
    this.stopWaiting();
    const panelSettings = this.sessionPresentation?.settings ?? pickPanelFeedSettings(bridge.settings);
    const previous = this.sessionPresentation
      ? {
          currentOrder: reconcileOrder(this.sessionPresentation.currentOrder, videos),
          videoOrder: this.sessionPresentation.settings.videoOrder,
        }
      : undefined;
    const currentOrder = resolvePanelPresentation(videos, panelSettings, previous);
    this.sessionPresentation = { settings: panelSettings, currentOrder };
    const view = new HorizontalRowView(contents, currentOrder,
      {
        ...selection.options,
        playlistId: bridge.cachePlaylistId,
        archivePlaylistId: bridge.cachePlaylistEditable === false ? '' : bridge.settings.archivePlaylistId,
        movedVideoIds: context.movedVideoIds,
      }, bridge.settings.scrollTopRowWithWheel,
      (reason, error) => this.fail(reason, error), {
        baseVideos: videos,
        currentOrder,
        settings: panelSettings,
        visible: this.searchPanelVisible ?? bridge.searchPanelVisible ?? true,
        onVisibilityChange: visible => {
          this.searchPanelVisible = visible;
          emit(SET_SEARCH_PANEL_VISIBILITY_EVENT, { visible });
        },
        onSettingsChange: (settings, nextOrder) => {
          this.sessionPresentation = { settings, currentOrder: nextOrder };
        },
      });
    this.mounted = { view, selection, home, grid, contents };
    view.mount();
    this.removal = observeHomeOwnership(home, grid, () => {
      this.updateMount();
      if (!this.navigating) this.refresh();
    });
  }

  private updateMount(): void {
    if (!this.mounted) return;
    const { view, selection, home, grid, contents } = this.mounted;
    if (!grid.isConnected || grid.closest(HOME) !== home || contents.parentElement !== grid) {
      // A newer publication may already have selected a row for the replacement.
      if (this.selection?.feed === selection.feed) this.selection = null;
      this.clear('native-owner-changed');
    } else if (view.root.parentElement !== grid) {
      this.fail('native-row-removed');
    } else {
      view.setActive(!home.hidden);
    }
  }

  private wait(reason: HorizontalRowFailureReason): void {
    if (this.waitingFailureReason !== reason) log.event('row-waiting', { reason });
    this.waitingFailureReason = reason;
    if (this.waiting) return;
    this.waiting = new MutationObserver(() => this.refresh());
    this.waiting.observe(document.documentElement, { childList: true, subtree: true,
      attributes: true, attributeFilter: ['hidden'] });
    this.deadline = setTimeout(() => this.fail(this.waitingFailureReason ?? reason), 15_000);
  }

  private stopWaiting(): void {
    this.waiting?.disconnect();
    this.waiting = null;
    clearTimeout(this.deadline);
    this.waitingFailureReason = undefined;
  }

  private fail(reason: HorizontalRowFailureReason, error?: unknown): void {
    this.failed = true;
    this.clear(reason);
    log.event('row-omitted', { reason });
    reportFeedIssue('horizontal-row-unavailable', this.context(), error, reason);
    traceFeed('Saved row omitted:', reason);
  }

  private clear(reason: string): void {
    if (this.mounted || this.waiting) log.event('row-cleared', { reason });
    this.stopWaiting();
    this.removal?.disconnect();
    this.removal = null;
    this.mounted?.view.dispose();
    this.mounted = null;
  }
}
