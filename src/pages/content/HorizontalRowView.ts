import { createNativeCardElement } from '../../adapters/youtube/nativeCardElement';
import { readNativeGridGeometry } from '../../adapters/youtube/nativeGrid';
import {
  observeSearchTriggerEnvironment,
  positionHorizontalSearchTrigger,
  resetHorizontalSearchTrigger,
} from '../../adapters/youtube/horizontalSearchTrigger';
import {
  HOME_READINESS_TIMEOUT_MS,
  isHomeControlsReady,
  observeHomeReadinessTargets,
} from '../../adapters/youtube/homeReadiness';
import type { CreateCardOptions } from '../../adapters/youtube/cardCreator';
import type { CachedVideo } from '../../shared/types';
import { HorizontalRowSearchPanel } from './HorizontalRowSearchPanel';
import {
  createRowSearch,
  DEFAULT_ROW_SEARCH_QUERY,
  hasActiveRowQuery,
  isInProgressVideo,
  resolvePanelPresentation,
  type PanelFeedSettings,
  type RowSearchQuery,
} from './horizontalRowSearch';
import { horizontalWheelDelta, horizontalWindow } from './horizontalWindow';
import { createHorizontalArrow, closeNativePopup, type HorizontalArrow } from '../../adapters/youtube/horizontalControls';
import type { HorizontalRowFailureReason } from './feedLogging';
import { logger } from '../../shared/logger';

const log = logger.withContext('Row');
const GEOMETRY_WAIT_TIMEOUT_MS = 15_000;

function hasRenderedCard(card: HTMLElement | undefined): boolean {
  const lockup = card?.querySelector('yt-lockup-view-model');
  const title = lockup?.querySelector('h3 a[href]');
  return Boolean(title?.textContent && lockup?.querySelector('yt-thumbnail-view-model img') && lockup.querySelector('button'));
}

interface SearchSource {
  baseVideos: readonly CachedVideo[];
  currentOrder: readonly CachedVideo[];
  settings: PanelFeedSettings;
  visible: boolean;
  onVisibilityChange: (visible: boolean) => void;
  onSettingsChange?: (settings: PanelFeedSettings, currentOrder: readonly CachedVideo[]) => void;
}

const STYLE = `
.ytwl-horizontal-row { position:relative; display:flow-root; flex:none; margin:0 auto 12px; visibility:hidden; }
.ytwl-horizontal-carousel {
  position:relative;
  display:flow-root;
  margin-block-start:max(var(--ytwl-row-native-top-padding, 0px), var(--ytwl-row-trigger-lane, 0px),
    calc(var(--ytwl-row-card-outset, 0px) + 12px));
}
.ytwl-horizontal-viewport { overflow-x:auto; overflow-y:hidden; scrollbar-width:none; direction:ltr; }
.ytwl-horizontal-viewport::-webkit-scrollbar { display:none; }
.ytwl-horizontal-track { position:relative; }
.ytwl-horizontal-card,.ytwl-horizontal-sizing-card { position:absolute !important; top:0; margin:0 !important; min-width:0 !important; max-width:none !important; }
.ytwl-horizontal-sizing-card { visibility:hidden !important; }
.ytwl-horizontal-arrow { position:absolute; z-index:2; width:40px; height:40px; transform:translateY(-50%); }
.ytwl-horizontal-arrow[hidden] { display:none !important; }
.ytwl-horizontal-arrow-fallback { border:1px solid var(--yt-spec-10-percent-layer,#555); border-radius:50%; background:var(--yt-spec-raised-background,#212121); color:var(--yt-spec-text-primary,#fff); cursor:pointer; font:28px/1 Arial; padding:0; box-shadow:0 2px 6px #0003; }
.ytwl-horizontal-arrow:focus-visible,.ytwl-horizontal-viewport:focus-visible { outline:2px solid var(--yt-spec-call-to-action,#3ea6ff); outline-offset:2px; }
.ytwl-horizontal-prev { left:-18px; }
.ytwl-horizontal-next { right:-18px; }
`;

/** Own scrolling and a bounded DOM window; YouTube owns each card's internals. */
export class HorizontalRowView {
  readonly root = document.createElement('section');
  private readonly viewport = document.createElement('div');
  private readonly track = document.createElement('div');
  private readonly sizingCard: HTMLElement;
  private readonly previous = createHorizontalArrow('left', 'Previous saved videos');
  private readonly next = createHorizontalArrow('right', 'Next saved videos');
  private readonly abort = new AbortController();
  private readonly cards = new Map<number, HTMLElement>();
  private readonly resize: ResizeObserver;
  private readonly searchPanel: HorizontalRowSearchPanel | null;
  private videos: readonly CachedVideo[];
  private runSearch?: ReturnType<typeof createRowSearch>;
  private searchUpdate: RowSearchQuery | null | undefined;
  private appliedSearch: RowSearchQuery | null = null;
  private searchReordered = false;
  private ordinaryOffset: number | null = null;
  private needsTriggerPosition = true;
  private triggerEnv: { sync(): void } | null = null;
  private probe: MutationObserver | null = null;
  private probeObserved = new WeakSet<Node>();
  private probeTimer: ReturnType<typeof setTimeout> | undefined;
  private geometryObserver: MutationObserver | null = null;
  private geometryTimer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private width = 0;
  private gap = 0;
  private columns = 1;
  private rowWidth = 0;
  private rowHeight = 0;
  private nativeTopPadding = 0;
  private cardOutset = 0;
  private nativeReference: Element | null = null;
  private menuMayBeOpen = false;
  private ready = false;
  private disposed = false;
  private needsMeasure = false;
  private scrolling = false;
  private active = true;
  private offset = 0;
  private readonly onProbeImageSettled = (event: Event): void => {
    if (event.target instanceof HTMLImageElement && this.nativeReference?.contains(event.target)) this.schedule();
  };

  constructor(
    private readonly contents: HTMLElement,
    private ordinaryVideos: readonly CachedVideo[],
    private readonly options: CreateCardOptions,
    scrollTopRowWithWheel: boolean,
    private readonly onFailure: (reason: HorizontalRowFailureReason, error?: unknown) => void,
    private searchSource?: SearchSource,
  ) {
    this.videos = ordinaryVideos;
    // Let YouTube lay out a wrapped title and both metadata rows at the same
    // width as the saved cards. Reuse the first card's thumbnail source without archive controls.
    const sizingCard = createNativeCardElement({
      ...ordinaryVideos[0],
      title: 'Video title\n'.repeat(8).trimEnd(),
      authorName: 'Channel',
      viewCountText: 'Views',
      publishedTimeText: 'Date',
    }, { ...options, archivePlaylistId: '' });
    if (!sizingCard) throw new Error('Native rich item data property unavailable');
    this.sizingCard = sizingCard;
    sizingCard.classList.add('ytwl-horizontal-sizing-card');
    sizingCard.inert = true;
    this.root.className = 'ytwl-horizontal-row';
    this.root.setAttribute('aria-label', 'Saved videos');
    this.viewport.className = 'ytwl-horizontal-viewport';
    this.viewport.tabIndex = 0;
    this.viewport.setAttribute('aria-label', 'Saved videos');
    this.track.className = 'ytwl-horizontal-track';
    this.previous.element.classList.add('ytwl-horizontal-arrow', 'ytwl-horizontal-prev');
    this.next.element.classList.add('ytwl-horizontal-arrow', 'ytwl-horizontal-next');
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.viewport.append(this.track);
    const carousel = document.createElement('div');
    carousel.className = 'ytwl-horizontal-carousel';
    carousel.append(this.viewport, sizingCard, this.previous.element, this.next.element);
    this.root.append(style, carousel);
    if (searchSource?.visible) this.appliedSearch = DEFAULT_ROW_SEARCH_QUERY;
    this.searchPanel = searchSource ? new HorizontalRowSearchPanel(this.root, carousel, {
      visible: searchSource.visible,
      settings: searchSource.settings,
      hasInProgress: searchSource.baseVideos.some(isInProgressVideo),
    }, {
      changed: query => this.updateSearch(query),
      settingsChanged: (settings, query) => this.updateSettings(settings, query),
      opened: (open, query) => {
        this.needsTriggerPosition = true;
        this.updateSearch(open ? query : null);
        searchSource.onVisibilityChange(open);
      },
    }) : null;
    const signal = this.abort.signal;
    this.viewport.addEventListener('scroll', () => {
      if (!this.active) return;
      this.offset = this.viewport.scrollLeft;
      if (this.menuMayBeOpen) {
        this.menuMayBeOpen = false;
        closeNativePopup(this.root);
      }
      // Assigning even an unchanged scrollTop aborts a horizontal smooth scroll.
      if (this.viewport.scrollTop !== 0) this.viewport.scrollTop = 0;
      this.schedule();
    }, { passive: true, signal });
    this.viewport.addEventListener('scrollend', (event) => {
      if (event.target === this.viewport) this.scrolling = false;
    }, { passive: true, signal });
    if (scrollTopRowWithWheel) {
      this.viewport.addEventListener('wheel', (event) => {
        if (!this.active) return;
        const delta = horizontalWheelDelta(event, this.viewport.scrollLeft,
          this.maximumOffset(), this.rowWidth);
        if (delta === null) return;
        event.preventDefault();
        this.scrolling = false;
        this.viewport.scrollLeft += delta;
        this.offset = this.viewport.scrollLeft;
      }, { passive: false, signal });
    }
    this.previous.element.addEventListener('click', () => this.move(-this.columns), { signal });
    this.next.element.addEventListener('click', () => this.move(this.columns), { signal });
    this.viewport.addEventListener('keydown', (event) => {
      if (event.target !== this.viewport || event.ctrlKey || event.metaKey || event.altKey) return;
      const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, Home: -this.videos.length, End: this.videos.length };
      const amount = moves[event.key];
      if (amount === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      this.move(amount, event.key !== 'Home' && event.key !== 'End');
    }, { signal });
    this.root.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('.ytwl-horizontal-card yt-lockup-metadata-view-model button')) this.menuMayBeOpen = true;
    }, { signal });
    this.resize = new ResizeObserver((entries) => {
      this.needsMeasure ||= entries.some(entry => entry.target === this.contents || entry.target === this.nativeReference);
      this.schedule();
    });
  }

  mount(): void {
    const grid = this.contents.parentElement;
    if (!grid) throw new Error('Native grid detached before mount');
    // RULE EXCEPTION: Extension-owned sibling of #contents; never move native items
    // or participate in YouTube's stamper/reflow collection (ADR 0004).
    grid.insertBefore(this.root, this.contents);
    if (this.searchPanel) {
      this.triggerEnv = observeSearchTriggerEnvironment(this.root, this.abort.signal, () => {
        this.needsTriggerPosition = true;
        this.schedule();
      });
    }
    log.event('row-mounted-hidden', { eligibleCount: this.videos.length });
    this.resize.observe(this.contents);
    this.resize.observe(this.sizingCard);
    if (!this.measure()) throw new Error('Native card geometry unavailable');
    const card = this.addCard(0);
    this.startProbe(card);
    this.renderFrame();
  }

  get isAttached(): boolean {
    return this.root.isConnected && this.contents.isConnected
      && this.root.parentElement === this.contents.parentElement;
  }

  getDiagnostics() {
    return { ready: this.ready, active: this.active, attached: this.isAttached, cardCount: this.cards.size };
  }

  /** Keep the cached DOM and its geometry, but do no work on a hidden page. */
  setActive(active: boolean): void {
    if (this.disposed) return;
    if (this.active === active) {
      if (active && this.needsMeasure) this.schedule();
      return;
    }
    this.active = active;
    log.event(active ? 'row-resumed' : 'row-paused');
    this.scrolling = false;
    this.menuMayBeOpen = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (!active) {
      this.searchPanel?.closeMenu();
      this.resize.disconnect();
      this.stopProbe();
      this.stopGeometryWait();
      return;
    }
    this.resize.observe(this.contents);
    this.resize.observe(this.sizingCard);
    if (this.nativeReference?.isConnected) this.resize.observe(this.nativeReference);
    for (const card of this.cards.values()) this.resize.observe(card);
    this.viewport.scrollLeft = this.offset;
    this.needsMeasure = true;
    this.needsTriggerPosition = true;
    this.triggerEnv?.sync();
    if (!this.ready) {
      const card = this.cards.get(0);
      if (card) this.startProbe(card);
    }
    this.schedule();
  }

  private startProbe(card: HTMLElement): void {
    this.stopProbe();
    this.probeObserved = new WeakSet();
    this.probe = new MutationObserver(() => this.schedule());
    const cardMutations = { childList: true, subtree: true };
    this.probe.observe(card, cardMutations);
    this.probe.observe(this.sizingCard, cardMutations);
    const grid = this.contents.parentElement;
    if (this.searchPanel && grid) {
      this.probe.observe(grid, { childList: true });
      this.contents.addEventListener('load', this.onProbeImageSettled, true);
      this.contents.addEventListener('error', this.onProbeImageSettled, true);
    }
    this.probeTimer = setTimeout(() => {
      this.stopProbe();
      if (!hasRenderedCard(card) || !hasRenderedCard(this.sizingCard)) {
        this.onFailure('card-readiness-timeout');
        return;
      }
      // Native header/thumbnail readiness is a bounded first-paint sync; once our own cards
      // are healthy, reveal the row instead of omitting it on slow or altered native chrome.
      this.schedule();
    }, HOME_READINESS_TIMEOUT_MS);
  }

  private canRevealSearchControls(): boolean {
    if (!this.searchPanel || !this.probe) return true;
    const grid = this.contents.parentElement;
    if (!grid) return false;
    observeHomeReadinessTargets(this.probe, this.probeObserved, grid, this.nativeReference);
    return isHomeControlsReady(grid, this.nativeReference);
  }

  private stopProbe(): void {
    this.probe?.disconnect();
    this.probe = null;
    clearTimeout(this.probeTimer);
    this.contents.removeEventListener('load', this.onProbeImageSettled, true);
    this.contents.removeEventListener('error', this.onProbeImageSettled, true);
  }

  private measure(): boolean {
    const geometry = readNativeGridGeometry(this.contents);
    if (!geometry) return false;
    const { reference: native, width, height, gap, columns, rowWidth, topPadding } = geometry;
    if (this.nativeReference !== native) {
      if (this.nativeReference) this.resize.unobserve(this.nativeReference);
      this.nativeReference = native;
      this.resize.observe(native);
    }
    if (geometry.direction === 'rtl') throw new Error('RTL layout not supported by the saved row');
    if (this.nativeTopPadding !== topPadding) {
      this.nativeTopPadding = topPadding;
      this.root.style.setProperty('--ytwl-row-native-top-padding', `${topPadding}px`);
    }
    const previousPitch = this.width + this.gap;
    if (this.width === width && this.gap === gap && this.columns === columns && this.rowWidth === rowWidth) return true;
    this.needsTriggerPosition = true;
    this.searchPanel?.resize(rowWidth);
    const position = previousPitch > 0 ? this.viewport.scrollLeft / previousPitch : 0;
    if (previousPitch > 0 && this.ordinaryOffset !== null) this.ordinaryOffset *= (width + gap) / previousPitch;
    this.width = width;
    this.gap = gap;
    this.columns = columns;
    this.rowWidth = rowWidth;
    this.rowHeight = 0;
    this.cardOutset = 0;
    this.root.style.width = `${this.rowWidth}px`;
    this.sizeTrack();
    // Reserve space until the saved-card renderer supplies its measurements.
    this.track.style.height = `${Math.ceil(height)}px`;
    this.position(this.sizingCard, 0);
    for (const [index, card] of this.cards) this.position(card, index);
    this.scrolling = false;
    this.viewport.scrollLeft = position * (width + gap);
    this.offset = this.viewport.scrollLeft;
    return true;
  }

  private position(card: HTMLElement, index: number): void {
    card.style.setProperty('width', `${this.width}px`, 'important');
    card.style.left = `${index * (this.width + this.gap)}px`;
  }

  private addCard(index: number): HTMLElement {
    const card = createNativeCardElement(this.videos[index], this.options);
    if (!card) throw new Error('Native rich item data property unavailable');
    card.classList.add('ytwl-horizontal-card');
    this.position(card, index);
    let before: HTMLElement | null = null;
    let nextIndex = Infinity;
    for (const [existing, element] of this.cards) {
      if (existing > index && existing < nextIndex) {
        before = element;
        nextIndex = existing;
      }
    }
    this.cards.set(index, card);
    this.track.insertBefore(card, before);
    this.resize.observe(card);
    return card;
  }

  private waitForGeometry(): void {
    if (this.disposed || !this.active || this.geometryObserver) return;
    this.geometryObserver = new MutationObserver(() => this.schedule());
    this.geometryObserver.observe(this.contents.parentElement ?? this.contents, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    this.geometryTimer = setTimeout(() => {
      if (this.disposed || !this.active || !this.needsMeasure) return;
      this.stopGeometryWait();
      this.onFailure('native-geometry-unavailable', new Error('Native grid geometry no longer available'));
    }, GEOMETRY_WAIT_TIMEOUT_MS);
  }

  private stopGeometryWait(): void {
    this.geometryObserver?.disconnect();
    this.geometryObserver = null;
    clearTimeout(this.geometryTimer);
    this.geometryTimer = undefined;
  }

  private schedule(): void {
    if (this.frame || this.disposed || !this.active) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      try {
        this.renderFrame();
      } catch (error) {
        this.onFailure('row-render-failed', error);
      }
    });
  }

  private renderFrame(): void {
    if (!this.root.isConnected) throw new Error('YouTube removed the custom row');
    if (this.needsMeasure) {
      if (!this.measure()) {
        this.waitForGeometry();
        return;
      }
      this.needsMeasure = false;
      this.stopGeometryWait();
    }

    const revealing = !this.ready;
    if (revealing && (!hasRenderedCard(this.cards.get(0)) || !hasRenderedCard(this.sizingCard))) return;
    this.applySearch();
    this.renderWindow();
    if (revealing) {
      if (!this.canRevealSearchControls()) return;
      // Make the button hit-testable and resolve its position before this frame paints.
      this.root.style.visibility = 'visible';
    }
    if (this.needsTriggerPosition && this.searchPanel) {
      this.needsTriggerPosition = false;
      this.triggerEnv?.sync();
      if (!this.searchPanel.visible) positionHorizontalSearchTrigger(this.root, this.searchPanel.trigger);
      else resetHorizontalSearchTrigger(this.root);
    }
    if (revealing) {
      this.ready = true;
      this.root.dataset.ytwlReady = 'true';
      this.stopProbe();
      log.event('row-ready-for-display', { cardCount: this.cards.size, videoCount: this.videos.length }, 'info');
    }
  }

  private updateSearch(query: RowSearchQuery | null): void {
    this.searchUpdate = query;
    this.schedule();
  }

  private updateSettings(settings: PanelFeedSettings, query: RowSearchQuery): void {
    const source = this.searchSource;
    if (!source) return;
    const previousVideoOrder = source.settings.videoOrder;
    const orderChanged = settings.videoOrder !== previousVideoOrder;
    const currentOrder = resolvePanelPresentation(source.baseVideos, settings, {
      currentOrder: source.currentOrder,
      videoOrder: previousVideoOrder,
    });
    this.searchSource = { ...source, currentOrder, settings };
    this.ordinaryVideos = currentOrder;
    this.runSearch = undefined;
    if (orderChanged) {
      this.ordinaryOffset = null;
      this.searchReordered = true;
    }
    source.onSettingsChange?.(settings, currentOrder);
    this.searchUpdate = this.searchPanel?.visible ? query : null;
    this.schedule();
  }

  private applySearch(): void {
    const query = this.searchUpdate;
    const source = this.searchSource;
    if (query === undefined || !source) return;
    this.searchUpdate = undefined;
    const reordered = this.searchReordered;
    this.searchReordered = false;
    const text = query?.text.trim();
    const previous = this.appliedSearch;
    const preservePosition = !reordered && query !== null && previous !== null &&
      text === previous.text.trim() && query.order === previous.order;
    this.appliedSearch = query;

    if (query && hasActiveRowQuery(query)) {
      this.ordinaryOffset ??= this.viewport.scrollLeft;
      this.runSearch ??= createRowSearch(this.ordinaryVideos);
      const { videos, total } = this.runSearch(query);
      this.replaceVideos(videos, preservePosition ? this.filteredOffset(videos) : 0);
      this.searchPanel?.setCount(videos.length, total, Boolean(text) || query.durationRange !== null || query.inProgress);
      return;
    }

    const offset = reordered ? 0
      : preservePosition ? this.filteredOffset(this.ordinaryVideos)
      : this.ordinaryOffset ?? this.viewport.scrollLeft;
    this.replaceVideos(this.ordinaryVideos, offset);
    this.ordinaryOffset = null;
    if (query) this.searchPanel?.setCount(this.videos.length, this.videos.length, false);
  }

  private filteredOffset(videos: readonly CachedVideo[]): number {
    const offset = this.viewport.scrollLeft;
    if (offset === 0) return 0;

    const pitch = this.width + this.gap;
    // Skip the card to the left when the viewport starts in the gap after it.
    const first = Math.floor((offset + this.gap) / pitch);
    const end = Math.min(this.videos.length, Math.ceil((offset + this.rowWidth) / pitch));
    for (let index = first; index < end; index++) {
      const match = videos.indexOf(this.videos[index]);
      if (match === -1) continue;
      const inset = index === first ? offset - first * pitch : 0;
      return Math.max(0, match * pitch + inset);
    }
    return 0;
  }

  private replaceVideos(videos: readonly CachedVideo[], offset: number): void {
    if (videos === this.videos && offset === this.viewport.scrollLeft) return;

    const previousVideos = this.videos;
    this.videos = videos;
    this.sizeTrack();
    this.scrolling = false;
    this.viewport.scrollLeft = Math.min(offset, this.maximumOffset());
    this.offset = this.viewport.scrollLeft;

    if (videos === previousVideos) return;
    if (this.menuMayBeOpen) {
      this.menuMayBeOpen = false;
      closeNativePopup(this.root);
    }

    // Match only live cards. A record's identity within a mounted snapshot
    // survives sorting and allows repeated video IDs in a playlist.
    const focus = document.activeElement;
    const hadCardFocus = focus instanceof HTMLElement && this.track.contains(focus);
    const reusable = [...this.cards].map(([index, card]) => ({ video: previousVideos[index], card }));
    this.cards.clear();
    const { start, end } = this.cardWindow();
    let before = this.track.firstElementChild;
    for (let index = start; index < end; index++) {
      const match = reusable.findIndex(({ video }) => video === videos[index]);
      if (match === -1) continue;
      const [{ card }] = reusable.splice(match, 1);
      this.position(card, index);
      if (card !== before) this.track.insertBefore(card, before);
      before = card.nextElementSibling;
      this.cards.set(index, card);
    }
    for (const { card } of reusable) {
      this.resize.unobserve(card);
      card.remove();
    }
    if (hadCardFocus && focus !== document.activeElement) {
      (this.track.contains(focus) ? focus : this.viewport).focus({ preventScroll: true });
    }
  }

  private cardWindow() {
    return horizontalWindow(this.videos.length, this.viewport.scrollLeft, this.width + this.gap, this.columns);
  }

  private renderWindow(): void {
    const { start, end } = this.cardWindow();
    for (const [index, card] of this.cards) {
      if (index >= start && index < end || card.contains(document.activeElement)) continue;
      card.remove();
      this.resize.unobserve(card);
      this.cards.delete(index);
    }
    for (let index = start; index < end; index++) {
      if (!this.cards.has(index)) this.addCard(index);
    }
    // Batch layout reads before changing height/padding; read each card once.
    const sizes = [this.sizingCard, ...this.cards.values()].map(card => ({
      bounds: card.getBoundingClientRect(), scrollWidth: card.scrollWidth, scrollHeight: card.scrollHeight,
    }));
    // Reserve for full metadata before the first paint. Keep larger observed
    // sizes if a renderer variation needs extra space at this width.
    this.rowHeight = Math.ceil(Math.max(this.rowHeight, ...sizes.map(({ bounds }) => bounds.height)));
    const thumbnail = this.cards.values().next().value?.querySelector('yt-thumbnail-view-model');
    const thumbnailBounds = thumbnail?.getBoundingClientRect();
    const thumbnailTop = thumbnailBounds
      ? thumbnailBounds.top - this.track.getBoundingClientRect().top + thumbnailBounds.height / 2
      : null;
    const inset = Math.ceil(Math.max(this.cardOutset, ...sizes.map(({ bounds, scrollWidth, scrollHeight }) => Math.max(
      scrollWidth - bounds.width, scrollHeight - bounds.height,
    ))));
    this.track.style.height = `${this.rowHeight}px`;
    if (thumbnailTop !== null) {
      this.previous.element.style.top = this.next.element.style.top = `${thumbnailTop}px`;
    }
    // Native feedback extends outside the card's layout box. Reserve its measured
    // overflow in our viewport instead of clipping or changing YouTube's internals.
    this.cardOutset = inset;
    this.root.style.setProperty('--ytwl-row-card-outset', `${inset}px`);
    this.viewport.style.padding = `${inset}px`;
    this.viewport.style.margin = `${-inset}px`;
    this.setArrowDisabled(this.previous, this.viewport.scrollLeft <= 1);
    this.setArrowDisabled(this.next, this.viewport.scrollLeft >= this.maximumOffset() - 1);
  }

  private setArrowDisabled(arrow: HorizontalArrow, disabled: boolean): void {
    if (disabled && arrow.element.contains(document.activeElement)) {
      this.viewport.focus({ preventScroll: true });
    }
    arrow.setDisabled(disabled);
  }

  private maximumOffset(): number {
    return Math.max(0, this.trackWidth - this.rowWidth);
  }

  private get trackWidth(): number {
    return Math.max(0, this.videos.length * (this.width + this.gap) - this.gap);
  }

  private sizeTrack(): void {
    this.track.style.width = `${this.trackWidth}px`;
  }

  private move(amount: number, smooth = true): void {
    if (!this.active) return;
    if (smooth && this.scrolling) return;
    const left = Math.max(0, Math.min(this.maximumOffset(), this.viewport.scrollLeft + amount * (this.width + this.gap)));
    if (Math.abs(left - this.viewport.scrollLeft) <= 1 && !this.scrolling) return;
    // Ignore repeated paging until the browser finishes the current animation.
    // Without scrollend support, use immediate paging instead of a timed lock.
    this.scrolling = smooth && 'onscrollend' in this.viewport && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.viewport.scrollTo({ left, behavior: this.scrolling ? 'smooth' : 'instant' });
    this.offset = this.viewport.scrollLeft;
  }

  videoRemoved(videoId: string): void {
    if (this.disposed) return;
    const nextOrdinary = this.ordinaryVideos.filter(video => video.id !== videoId);
    const changedOrdinary = nextOrdinary.length !== this.ordinaryVideos.length;
    if (this.searchSource) {
      const nextBase = this.searchSource.baseVideos.filter(video => video.id !== videoId);
      const nextOrder = this.searchSource.currentOrder.filter(video => video.id !== videoId);
      if (nextBase.length !== this.searchSource.baseVideos.length || nextOrder.length !== this.searchSource.currentOrder.length) {
        this.searchSource = { ...this.searchSource, baseVideos: nextBase, currentOrder: nextOrder };
        this.runSearch = undefined;
      }
    }
    if (!changedOrdinary) return;
    this.ordinaryVideos = nextOrdinary;
    if (this.searchSource && this.searchPanel?.visible) {
      this.searchUpdate = this.appliedSearch ?? DEFAULT_ROW_SEARCH_QUERY;
    } else {
      this.replaceVideos(nextOrdinary, this.filteredOffset(nextOrdinary));
    }
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.searchPanel?.dispose();
    this.resize.disconnect();
    this.stopProbe();
    this.stopGeometryWait();
    cancelAnimationFrame(this.frame);
    this.root.remove();
    this.cards.clear();
  }
}
