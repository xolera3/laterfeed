import { createNativeCardElement } from '../../adapters/youtube/nativeCardElement';
import { readNativeGridGeometry } from '../../adapters/youtube/nativeGrid';
import type { CreateCardOptions } from '../../adapters/youtube/cardCreator';
import type { CachedVideo } from '../../shared/types';
import { horizontalWheelDelta, horizontalWindow } from './horizontalWindow';
import { createHorizontalArrow, closeNativePopup, type HorizontalArrow } from '../../adapters/youtube/horizontalControls';
import type { HorizontalRowFailureReason } from './feedLogging';
import { logger } from '../../shared/logger';

const log = logger.withContext('Row');
const GEOMETRY_WAIT_TIMEOUT_MS = 15_000;

function createCardSlot(card: HTMLElement): HTMLElement {
  const slot = document.createElement('div');
  slot.className = 'ytwl-horizontal-card';
  slot.append(card);
  return slot;
}

const STYLE = `
.ytwl-horizontal-row { position:relative; flex:none; margin:24px auto 12px; visibility:hidden; }
.ytwl-horizontal-viewport { overflow-x:auto; overflow-y:hidden; scrollbar-width:none; direction:ltr; }
.ytwl-horizontal-viewport::-webkit-scrollbar { display:none; }
.ytwl-horizontal-track { position:relative; }
.ytwl-horizontal-card { position:absolute; top:0; margin:0; min-width:0; max-width:none; }
.ytwl-horizontal-card > ytd-rich-item-renderer { width:100% !important; margin:0 !important; min-width:0 !important; max-width:none !important; }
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
  private readonly previous = createHorizontalArrow('left', 'Previous saved videos');
  private readonly next = createHorizontalArrow('right', 'Next saved videos');
  private readonly abort = new AbortController();
  private readonly cards = new Map<number, HTMLElement>();
  private readonly resize: ResizeObserver;
  private probe: MutationObserver | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | undefined;
  private geometryObserver: MutationObserver | null = null;
  private geometryTimer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private width = 0;
  private gap = 0;
  private columns = 1;
  private rowWidth = 0;
  private rowHeight = 0;
  private nativeReference: Element | null = null;
  private menuMayBeOpen = false;
  private ready = false;
  private disposed = false;
  private needsMeasure = false;
  private scrolling = false;
  private active = true;
  private offset = 0;

  constructor(
    private readonly contents: HTMLElement,
    private readonly videos: CachedVideo[],
    private readonly options: CreateCardOptions,
    scrollTopRowWithWheel: boolean,
    private readonly onFailure: (reason: HorizontalRowFailureReason, error?: unknown) => void,
  ) {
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
    this.root.append(style, this.viewport, this.previous.element, this.next.element);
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
    log.event('row-mounted-hidden', { eligibleCount: this.videos.length });
    this.resize.observe(this.contents);
    if (!this.measure()) throw new Error('Native card geometry unavailable');
    const card = this.addCard(0);
    this.startProbe(card);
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
      this.resize.disconnect();
      this.probe?.disconnect();
      clearTimeout(this.probeTimer);
      this.stopGeometryWait();
      return;
    }
    this.resize.observe(this.contents);
    if (this.nativeReference?.isConnected) this.resize.observe(this.nativeReference);
    for (const card of this.cards.values()) this.resize.observe(card);
    this.viewport.scrollLeft = this.offset;
    this.needsMeasure = true;
    if (!this.ready) {
      const card = this.cards.get(0);
      if (card) this.startProbe(card);
    }
    this.schedule();
  }

  private startProbe(card: HTMLElement): void {
    this.probe?.disconnect();
    clearTimeout(this.probeTimer);
    this.probe = new MutationObserver(() => this.checkProbe(card));
    this.probe.observe(card, { childList: true, subtree: true });
    this.probeTimer = setTimeout(() => {
      if (!this.ready) this.onFailure('card-readiness-timeout');
    }, 3000);
    this.checkProbe(card);
  }

  private checkProbe(card: HTMLElement): void {
    if (this.disposed || !this.active || this.ready) return;
    const lockup = card.querySelector('yt-lockup-view-model');
    const link = lockup?.querySelector('h3 a[href]');
    const image = lockup?.querySelector('yt-thumbnail-view-model img');
    if (!link?.textContent || !image || !lockup?.querySelector('button')) return;
    this.ready = true;
    this.probe?.disconnect();
    clearTimeout(this.probeTimer);
    this.root.style.visibility = 'visible';
    log.event('row-ready-for-display', { cardCount: this.cards.size, videoCount: this.videos.length }, 'info');
    this.schedule();
  }

  private measure(): boolean {
    const geometry = readNativeGridGeometry(this.contents);
    if (!geometry) return false;
    const { reference: native, width, height, gap, columns, rowWidth } = geometry;
    if (this.nativeReference !== native) {
      if (this.nativeReference) this.resize.unobserve(this.nativeReference);
      this.nativeReference = native;
      this.resize.observe(native);
    }
    if (geometry.direction === 'rtl') throw new Error('RTL layout not supported by the saved row');
    const previousPitch = this.width + this.gap;
    if (this.width === width && this.gap === gap && this.columns === columns && this.rowWidth === rowWidth) return true;
    const position = previousPitch > 0 ? this.viewport.scrollLeft / previousPitch : 0;
    this.width = width;
    this.gap = gap;
    this.columns = columns;
    this.rowWidth = rowWidth;
    this.rowHeight = 0;
    this.root.style.width = `${this.rowWidth}px`;
    this.track.style.width = `${this.videos.length * (width + gap) - gap}px`;
    // Reserve space while the first saved card renders. Once ready, its own
    // content supplies the height; unrelated native titles cannot size our row.
    this.track.style.height = `${Math.ceil(height)}px`;
    for (const [index, card] of this.cards) this.position(card, index);
    this.scrolling = false;
    this.viewport.scrollLeft = position * (width + gap);
    this.offset = this.viewport.scrollLeft;
    return true;
  }

  private position(card: HTMLElement, index: number): void {
    card.style.width = `${this.width}px`;
    card.style.left = `${index * (this.width + this.gap)}px`;
  }

  private addCard(index: number): HTMLElement {
    const card = createNativeCardElement(this.videos[index], this.options);
    if (!card) throw new Error('Native rich item data property unavailable');
    const slot = createCardSlot(card);
    this.position(slot, index);
    let before: HTMLElement | null = null;
    let nextIndex = Infinity;
    for (const [existing, element] of this.cards) {
      if (existing > index && existing < nextIndex) {
        before = element;
        nextIndex = existing;
      }
    }
    this.cards.set(index, slot);
    this.track.insertBefore(slot, before);
    this.resize.observe(slot);
    return slot;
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
        if (!this.root.isConnected) throw new Error('YouTube removed the custom row');
        if (this.needsMeasure) {
          if (!this.measure()) {
            this.waitForGeometry();
            return;
          }
          this.needsMeasure = false;
          this.stopGeometryWait();
        }
        if (this.ready) this.renderWindow();
      } catch (error) {
        this.onFailure('row-render-failed', error);
      }
    });
  }

  private renderWindow(): void {
    const { start, end } = horizontalWindow(this.videos.length, this.viewport.scrollLeft, this.width + this.gap, this.columns);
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
    const cards = Array.from(this.cards.values(), card => ({
      card, bounds: card.getBoundingClientRect(), scrollWidth: card.scrollWidth, scrollHeight: card.scrollHeight,
    }));
    // Retain the largest observed height for this geometry. Recycling cards
    // must not shrink the row; a width/column change starts a fresh measurement.
    this.rowHeight = Math.max(this.rowHeight, Math.ceil(Math.max(...cards.map(({ bounds }) => bounds.height))));
    const thumbnail = cards[0]?.card.querySelector('yt-thumbnail-view-model');
    const thumbnailBounds = thumbnail?.getBoundingClientRect();
    const thumbnailTop = thumbnailBounds
      ? thumbnailBounds.top - this.track.getBoundingClientRect().top + thumbnailBounds.height / 2
      : null;
    const inset = Math.ceil(Math.max(0, ...cards.map(({ bounds, scrollWidth, scrollHeight }) => Math.max(
      scrollWidth - bounds.width, scrollHeight - bounds.height,
    ))));
    this.track.style.height = `${this.rowHeight}px`;
    if (thumbnailTop !== null) {
      this.previous.element.style.top = this.next.element.style.top = `${thumbnailTop}px`;
    }
    // Native feedback extends outside the card's layout box. Reserve its measured
    // overflow in our viewport instead of clipping or changing YouTube's internals.
    this.viewport.style.padding = `${inset}px`;
    this.viewport.style.margin = `${-inset}px`;
    this.setArrowDisabled(this.previous, this.viewport.scrollLeft <= 1);
    this.setArrowDisabled(this.next, this.viewport.scrollLeft >= this.maximumOffset() - 1);
    this.root.dataset.ytwlReady = 'true';
  }

  private setArrowDisabled(arrow: HorizontalArrow, disabled: boolean): void {
    if (disabled && arrow.element.contains(document.activeElement)) {
      this.viewport.focus({ preventScroll: true });
    }
    arrow.setDisabled(disabled);
  }

  private maximumOffset(): number {
    return Math.max(0, this.videos.length * (this.width + this.gap) - this.gap - this.rowWidth);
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

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.resize.disconnect();
    this.probe?.disconnect();
    clearTimeout(this.probeTimer);
    this.stopGeometryWait();
    cancelAnimationFrame(this.frame);
    this.root.remove();
    this.cards.clear();
  }
}
