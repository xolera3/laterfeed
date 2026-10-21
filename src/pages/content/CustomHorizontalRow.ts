import type { CreateCardOptions } from '../../adapters/youtube/cardCreator';
import { extractMenuLabels, extractThemedPalette } from '../../adapters/youtube/feedInjector';
import type { YtFeedItem } from '../../shared/types';
import { logger } from '../../shared/logger';
import { isActivePage } from '../../shared/pageRouter';
import { getInjectableVideos, isCacheOwnerValid, usesHorizontalTopRow, type ModifyContext } from './feedModifier';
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
  private departingHome = false;
  private options: CreateCardOptions = {};
  private chipEvents: AbortController | null = null;

  constructor(private readonly context: () => ModifyContext) {}

  beginFeed(): void {
    this.chipEvents?.abort();
    this.chipEvents = null;
    this.failed = false;
    this.options = {};
    if (this.departingHome && this.isHomeVisible()) {
      this.stopWaiting();
      return;
    }
    this.clear();
  }

  captureFeed(items: YtFeedItem[]): void {
    this.options = { themedPalette: extractThemedPalette(items), menuLabels: extractMenuLabels(items) };
    this.refresh();
  }

  navigateStart(): void {
    this.navigating = true;
    this.departingHome = this.view !== null;
    this.beginFeed();
  }

  navigateFinish(): void {
    this.navigating = false;
    this.failed = false;
    if (isActivePage(this.context().currentPage)) this.departingHome = false;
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
    // Navigation events can precede the native page switch. Keep the outgoing
    // row in layout until YouTube hides its home browse, including bridge updates.
    if (this.navigating || this.departingHome && this.isHomeVisible()) return;
    this.departingHome = false;
    const context = this.context();
    const bridge = context.bridgeData;
    if (!isActivePage(context.currentPage)
      || !bridge?.settings.enabled || !usesHorizontalTopRow(bridge.settings)) {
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
    // A mounted row keeps its snapshot until a new feed/navigation. Storage
    // messages must not replace focused cards or reset the user's scroll position.
    if (this.view) {
      const grid = this.view.root.parentElement;
      if (grid) this.trackChipActions(grid);
      return;
    }
    if (!isCacheOwnerValid(context)) return;
    const videos = getInjectableVideos(bridge);
    if (videos.length === 0) {
      this.clear();
      return;
    }

    const grid = document.querySelector('ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer');
    const contents = grid?.querySelector(':scope > #contents');
    const native = Array.from(contents?.querySelectorAll(':scope > ytd-rich-item-renderer') ?? [])
      .find(card => card.querySelector(':scope > #content > yt-lockup-view-model h3 a[href]')
        && card.getBoundingClientRect().width > 0);
    if (!(grid instanceof HTMLElement) || !(contents instanceof HTMLElement)
      || !native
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
    this.view.mount();
    this.removal = new MutationObserver(() => {
      if (this.departingHome && !this.isHomeVisible()) {
        this.clear();
        if (!this.navigating) this.refresh();
        return;
      }
      if (this.view && (!this.view.root.isConnected || this.view.root.parentElement !== grid)) {
        this.fail('Native grid removed the extension row; no automatic repair attempted');
      }
    });
    this.removal.observe(grid, { childList: true });
    const home = grid.closest('ytd-browse[page-subtype="home"]');
    if (grid.parentElement && grid.parentElement !== home) this.removal.observe(grid.parentElement, { childList: true });
    if (home) this.removal.observe(home, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  }

  private isHomeVisible(): boolean {
    const home = this.view?.root.closest('ytd-browse[page-subtype="home"]');
    return home instanceof HTMLElement && home.isConnected && !home.hidden;
  }

  private wait(): void {
    if (this.waiting) return;
    this.waiting = new MutationObserver(() => this.refresh());
    this.waiting.observe(document.documentElement, { childList: true, subtree: true,
      attributes: true, attributeFilter: ['hidden'] });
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
    this.departingHome = false;
    this.stopWaiting();
    this.removal?.disconnect();
    this.removal = null;
    this.view?.dispose();
    this.view = null;
  }
}
