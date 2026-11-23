import type { CreateCardOptions } from '../../adapters/youtube/cardCreator';
import { extractMenuLabels, extractThemedPalette } from '../../adapters/youtube/feedInjector';
import { readNativeGridGeometry } from '../../adapters/youtube/nativeGrid';
import type { YtFeedItem } from '../../shared/types';
import { reportFeedIssue, traceFeed, type HorizontalRowFailureReason } from './feedLogging';
import { isActivePage } from '../../shared/pageRouter';
import { getInjectableVideos, isCacheOwnerValid, usesHorizontalTopRow, type ModifyContext } from './feedModifier';
import { HorizontalRowView } from './HorizontalRowView';
import { logger } from '../../shared/logger';
import type { RowDiagnostics } from '../../shared/tabDiagnostics';

const log = logger.withContext('Row');

/** Bounded, cancellable readiness wait; no observer remains to repair YouTube's DOM. */
export class CustomHorizontalRow {
  private view: HorizontalRowView | null = null;
  private waiting: MutationObserver | null = null;
  private removal: MutationObserver | null = null;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private failed = false;
  private navigating = false;
  private waitingFailureReason: HorizontalRowFailureReason | undefined;
  private options: CreateCardOptions = {};
  private horizontalSelected = false;

  constructor(private readonly context: () => ModifyContext) {}

  /** Current owned fields only; no diagnostic state participates in reconciliation. */
  getDiagnostics(): RowDiagnostics {
    const view = this.view?.getDiagnostics();
    return {
      state: this.failed ? 'omitted' : view ? !view.active ? 'paused' : view.ready ? 'visible' : 'mounted-hidden'
        : this.waiting ? 'waiting' : this.horizontalSelected ? 'selected' : 'not-selected',
      attached: view?.attached ?? false,
      cardCount: view?.cardCount ?? 0,
    };
  }

  resetAccount(): void {
    this.clear('account-reset');
    this.horizontalSelected = false;
    this.options = {};
    this.failed = false;
    this.navigating = false;
  }

  beginFeed(): void {
    this.failed = false;
    this.options = {};
    // A refreshed payload does not invalidate a snapshot still owned by the
    // native cached home. Native container replacement is observed separately.
    if (this.view?.isAttached && this.homeBrowse()) {
      this.stopWaiting();
      return;
    }
    this.horizontalSelected = false;
    this.clear('new-feed');
  }

  captureFeed(items: YtFeedItem[], horizontal: boolean): void {
    this.horizontalSelected = horizontal;
    this.options = { themedPalette: extractThemedPalette(items), menuLabels: extractMenuLabels(items) };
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
    if (!bridge?.settings.enabled || !usesHorizontalTopRow(bridge.settings) || !this.horizontalSelected) {
      this.clear('not-selected');
      return;
    }
    if (!isCacheOwnerValid(context)) {
      this.clear('owner-or-routing-mismatch');
      return;
    }
    if (this.view && (!this.view.isAttached || !this.homeBrowse())) this.clear('detached');
    if (!isActivePage(context.currentPage)) {
      this.stopWaiting();
      this.view?.setActive(this.isHomeVisible());
      return;
    }
    if (context.feedSession.isNativeChipActive) {
      this.clear('native-chip');
      return;
    }
    if (this.failed) return;
    // Keep the owned snapshot across storage updates and cached navigation.
    // Native container replacement or explicit clearing ends its lifetime.
    if (this.view) {
      const visible = this.isHomeVisible();
      this.view.setActive(visible);
      return;
    }
    const videos = getInjectableVideos(bridge);
    if (!bridge.cachePlaylistId || videos.length === 0) {
      this.clear('no-eligible-videos');
      return;
    }

    const grid = document.querySelector('ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer');
    const contents = grid?.querySelector(':scope > #contents');
    if (!(grid instanceof HTMLElement) || !(contents instanceof HTMLElement)) {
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
    const ordered = [...videos];
    if (bridge.settings.videoOrder === 'shuffle') {
      for (let index = ordered.length - 1; index > 0; index--) {
        const next = Math.floor(Math.random() * (index + 1));
        [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
      }
    }
    this.view = new HorizontalRowView(contents, ordered,
      { ...this.options, playlistId: bridge.cachePlaylistId }, bridge.settings.scrollTopRowWithWheel,
      (reason, error) => this.fail(reason, error));
    this.view.mount();
    this.removal = new MutationObserver(() => {
      if (this.view && (!this.view.isAttached || this.view.root.parentElement !== grid || !this.homeBrowse())) {
        this.fail('native-row-removed');
        return;
      }
      this.view?.setActive(this.isHomeVisible());
      if (!this.navigating) this.refresh();
    });
    this.removal.observe(grid, { childList: true });
    const home = grid.closest('ytd-browse[page-subtype="home"]');
    if (grid.parentElement && grid.parentElement !== home) this.removal.observe(grid.parentElement, { childList: true });
    if (home) {
      this.removal.observe(home, { childList: true, attributes: true, attributeFilter: ['hidden', 'page-subtype'] });
      if (home.parentElement) this.removal.observe(home.parentElement, { childList: true });
    }
  }

  private homeBrowse(): HTMLElement | null {
    const home = this.view?.root.closest('ytd-browse[page-subtype="home"]');
    return home instanceof HTMLElement ? home : null;
  }

  private isHomeVisible(): boolean {
    const home = this.homeBrowse();
    return home !== null && home.isConnected && !home.hidden;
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
    traceFeed('Saved row omitted:', reason, error);
  }

  private clear(reason: string): void {
    if (this.view || this.waiting) log.event('row-cleared', { reason });
    this.stopWaiting();
    this.removal?.disconnect();
    this.removal = null;
    this.view?.dispose();
    this.view = null;
  }
}
