import type { CreateCardOptions } from '../../adapters/youtube/cardCreator';
import { extractMenuLabels, extractThemedPalette } from '../../adapters/youtube/feedInjector';
import type { BridgePayload, YtFeedItem } from '../../shared/types';
import { logger } from '../../shared/logger';
import { isActivePage } from '../../shared/pageRouter';
import { getInjectableVideos, isCacheOwnerValid, type ModifyContext } from './feedModifier';
import { HorizontalRowView } from './HorizontalRowView';
import * as v from 'valibot';

const log = logger.withContext('CustomRow');
const ChipActionSchema = v.object({ actionName: v.picklist([
  'yt-chip-cloud-chip-select-action', 'yt-chip-cloud-chip-deselect-action',
]) });

/** Bounded, cancellable readiness wait; no observer remains to repair YouTube's DOM. */
export class CustomHorizontalRow {
  private view: HorizontalRowView | null = null;
  private waiting: MutationObserver | null = null;
  private removal: MutationObserver | null = null;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private failed = false;
  private navigating = false;
  private options: CreateCardOptions = {};
  private renderedBridge: BridgePayload | null = null;
  private renderedVideos: BridgePayload['videos'] | null = null;
  private chipEvents: AbortController | null = null;

  constructor(private readonly context: () => ModifyContext) {}

  beginFeed(): void {
    this.chipEvents?.abort();
    this.chipEvents = null;
    this.failed = false;
    this.options = {};
    this.clear();
  }

  captureFeed(items: YtFeedItem[]): void {
    this.options = { themedPalette: extractThemedPalette(items), menuLabels: extractMenuLabels(items) };
    this.refresh();
  }

  navigateStart(): void {
    this.navigating = true;
    this.beginFeed();
  }

  navigateFinish(): void {
    this.navigating = false;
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
        this.fail(error);
      }
    });
  }

  private reconcile(): void {
    const context = this.context();
    const bridge = context.bridgeData;
    if (this.navigating || !isActivePage(context.currentPage)
      || !bridge?.settings.enabled || bridge.settings.displayMode !== 'first-row' || !isCacheOwnerValid(context)) {
      this.chipEvents?.abort();
      this.chipEvents = null;
      this.clear();
      return;
    }
    if (context.feedSession.isNativeChipActive) {
      this.clear();
      return;
    }
    if (this.failed) return;
    const settings = bridge.settings;
    const previous = this.renderedBridge?.settings;
    if (this.view && this.renderedVideos === bridge.videos && previous
      && previous.playlistId === settings.playlistId && previous.videoOrder === settings.videoOrder
      && previous.filterWatched === settings.filterWatched
      && previous.filterWatchedThreshold === settings.filterWatchedThreshold) return;
    if (this.view) this.clear();
    const videos = getInjectableVideos(bridge);
    if (videos.length === 0) {
      this.clear();
      return;
    }

    const grid = document.querySelector('ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer');
    const contents = grid?.querySelector(':scope > #contents');
    const native = contents?.querySelector(':scope > ytd-rich-item-renderer');
    if (!(grid instanceof HTMLElement) || !(contents instanceof HTMLElement)
      || !native?.querySelector('yt-lockup-view-model h3 a[href]') || native.getBoundingClientRect().width <= 0
      || !customElements.get('ytd-rich-item-renderer')) {
      this.wait();
      return;
    }

    this.stopWaiting();
    this.trackChipActions(grid);
    const ordered = [...videos];
    if (bridge.settings.videoOrder === 'shuffle') {
      for (let index = ordered.length - 1; index > 0; index--) {
        const next = Math.floor(Math.random() * (index + 1));
        [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
      }
    }
    this.view = new HorizontalRowView(contents, ordered,
      { ...this.options, playlistId: bridge.settings.playlistId }, reason => this.fail(reason));
    this.renderedBridge = bridge;
    this.renderedVideos = bridge.videos;
    this.view.mount();
    this.removal = new MutationObserver(() => {
      if (this.view && (!this.view.root.isConnected || this.view.root.parentElement !== grid)) {
        this.fail('Native grid removed the extension row; no automatic repair attempted');
      }
    });
    this.removal.observe(grid, { childList: true });
    if (grid.parentElement) this.removal.observe(grid.parentElement, { childList: true });
  }

  private wait(): void {
    if (this.waiting) return;
    this.waiting = new MutationObserver(() => this.refresh());
    this.waiting.observe(document.documentElement, { childList: true, subtree: true });
    this.deadline = setTimeout(() => this.fail('Homepage or supported native renderer unavailable after 15 seconds'), 15_000);
  }

  private trackChipActions(grid: HTMLElement): void {
    if (this.chipEvents) return;
    this.chipEvents = new AbortController();
    // Native default-chip deselection restores cached contents without a new page
    // response. Observe the named action before the grid consumes it, not its text.
    grid.addEventListener('yt-action', (event) => {
      if (!(event instanceof CustomEvent)) return;
      if (!event.composedPath().some(node => node instanceof Element && node.localName === 'yt-chip-cloud-chip-renderer')) return;
      const parsed = v.safeParse(ChipActionSchema, event.detail);
      if (!parsed.success) return;
      const topic = parsed.output.actionName === 'yt-chip-cloud-chip-select-action';
      this.context().feedSession.setNativeChipActive(topic);
      this.clear();
      if (!topic) {
        this.failed = false;
        this.refresh();
      }
    }, { capture: true, signal: this.chipEvents.signal });
  }

  private stopWaiting(): void {
    this.waiting?.disconnect();
    this.waiting = null;
    clearTimeout(this.deadline);
  }

  private fail(reason: unknown): void {
    this.failed = true;
    this.clear();
    log.warn('Saved row omitted; native YouTube feed preserved.', reason);
  }

  private clear(): void {
    this.stopWaiting();
    this.removal?.disconnect();
    this.removal = null;
    this.view?.dispose();
    this.view = null;
    this.renderedBridge = null;
    this.renderedVideos = null;
  }
}
