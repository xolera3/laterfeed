import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { HorizontalRowView } from './HorizontalRowView';
import { DEFAULT_SETTINGS, type CachedVideo } from '../../shared/types';
import { pickPanelFeedSettings } from './horizontalRowSearch';
import { createNativeCardElement } from '../../adapters/youtube/nativeCardElement';

// Simulate the native boundary, not YouTube's implementation. Browser verification
// is still required to establish that real native cards satisfy this contract.
vi.mock('../../adapters/youtube/nativeCardElement', () => ({
  createNativeCardElement: vi.fn((video: CachedVideo) => {
    const card = document.createElement('article');
    card.dataset.videoId = video.id;
    card.innerHTML = '<yt-lockup-view-model><h3><a href="/watch">Title</a></h3><yt-thumbnail-view-model><img></yt-thumbnail-view-model><yt-lockup-metadata-view-model><button>Menu</button></yt-lockup-metadata-view-model></yt-lockup-view-model>';
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 336));
    Object.defineProperties(card, { scrollWidth: { value: 432 }, scrollHeight: { value: 348 } });
    return card;
  }),
}));

let row: HorizontalRowView;
let viewport: HTMLElement;
let failure: Mock<(reason: unknown) => void>;
let notifyResize: (targets: Element[]) => void;
let native: Element;
let availableWidth: number;
const tick = async () => { await vi.advanceTimersByTimeAsync(20); };

function mountRow(scrollTopRowWithWheel: boolean, searchPanelVisible?: boolean): void {
  const contents = document.getElementById('contents');
  if (!contents) throw new Error('Missing fixture contents');
  const videos = Array.from({ length: 5000 }, (_, index) => ({
    id: `video${index}`, title: 'Saved', thumbnailUrl: 'https://example.com/image.jpg',
    durationText: index % 12 < 2 ? '15:00' : '5:00',
    authorName: index === 4999 ? 'Tail Channel' : undefined,
  }));
  row = new HorizontalRowView(contents, videos, {}, scrollTopRowWithWheel, failure, searchPanelVisible !== undefined
    ? { baseVideos: videos, currentOrder: videos, settings: pickPanelFeedSettings(DEFAULT_SETTINGS),
      visible: searchPanelVisible, onVisibilityChange: vi.fn() }
    : undefined);
  row.mount();
  const element = row.root.querySelector('.ytwl-horizontal-viewport');
  if (!(element instanceof HTMLElement)) throw new Error('Missing viewport');
  viewport = element;
  Object.defineProperty(viewport, 'onscrollend', { configurable: true, value: null });
  viewport.scrollTo = vi.fn((options?: ScrollToOptions | number) => {
    if (typeof options !== 'object') return;
    viewport.scrollLeft = options.left ?? 0;
    viewport.dispatchEvent(new Event('scroll'));
  });
}

function addHomeChips(grid: Element): HTMLButtonElement {
  const header = document.createElement('div');
  header.id = 'header';
  header.innerHTML = '<ytd-feed-filter-chip-bar-renderer><div role="tablist"><button role="tab">All</button></div></ytd-feed-filter-chip-bar-renderer>';
  const tab = header.querySelector('button');
  if (!tab) throw new Error('Missing native chip fixture');
  tab.style.visibility = 'visible';
  vi.spyOn(tab, 'checkVisibility').mockImplementation(() => tab.style.visibility === 'visible');
  vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue(new DOMRect(264, 68, 40, 32));
  grid.prepend(header);
  return tab;
}

function addMasthead(): HTMLButtonElement {
  const container = document.createElement('div');
  container.id = 'masthead-container';
  container.innerHTML = '<ytd-masthead><ytd-topbar-logo-renderer><a href="/">YouTube</a></ytd-topbar-logo-renderer>'
    + '<yt-searchbox role="search"><input role="combobox"></yt-searchbox>'
    + '<div id="end"><div id="buttons"><button>Account</button></div></div></ytd-masthead>';
  for (const control of container.querySelectorAll<HTMLElement>('a, input, button')) {
    vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 32, 32));
    vi.spyOn(control, 'checkVisibility').mockImplementation(() => !control.hidden);
  }
  const action = container.querySelector('button');
  if (!action) throw new Error('Missing masthead action fixture');
  document.body.prepend(container);
  return action;
}

beforeEach(() => {
  vi.useFakeTimers();
  const isCardSlot = (el: Element): boolean =>
    el.classList.contains('ytwl-horizontal-card') || el.classList.contains('ytwl-horizontal-sizing-card');
  Object.defineProperties(HTMLDivElement.prototype, {
    getBoundingClientRect: {
      configurable: true,
      value(this: HTMLDivElement) {
        if (isCardSlot(this) && this.firstElementChild) return this.firstElementChild.getBoundingClientRect();
        return Element.prototype.getBoundingClientRect.call(this);
      },
    },
    scrollWidth: {
      configurable: true,
      get(this: HTMLDivElement) {
        return isCardSlot(this) && this.firstElementChild ? this.firstElementChild.scrollWidth : 0;
      },
    },
    scrollHeight: {
      configurable: true,
      get(this: HTMLDivElement) {
        return isCardSlot(this) && this.firstElementChild ? this.firstElementChild.scrollHeight : 0;
      },
    },
  });
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) {
      notifyResize = targets => callback(targets.map(target => ({ target,
        contentRect: target.getBoundingClientRect(), borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [],
      })), this);
    }
    observe() {} unobserve() {} disconnect() {}
  });
  document.body.innerHTML = '<div id="grid"><div id="contents" style="--ytd-rich-grid-item-margin:16px;--ytd-rich-grid-items-per-row:4"><ytd-rich-item-renderer><div id="content"><yt-lockup-view-model><h3><a href="/watch?v=native">Native</a></h3></yt-lockup-view-model></div></ytd-rich-item-renderer></div></div>';
  const contents = document.getElementById('contents');
  const reference = contents?.firstElementChild;
  const grid = contents?.parentElement;
  if (!grid || !contents || !reference) throw new Error('Missing fixture');
  addHomeChips(grid);
  addMasthead();
  native = reference;
  const lockup = native.querySelector('yt-lockup-view-model');
  if (!lockup) throw new Error('Missing native lockup fixture');
  lockup.insertAdjacentHTML('afterbegin', '<yt-thumbnail-view-model><img></yt-thumbnail-view-model>');
  const nativeImage = lockup.querySelector('img');
  if (!nativeImage) throw new Error('Missing native thumbnail fixture');
  vi.spyOn(nativeImage, 'currentSrc', 'get').mockReturnValue('https://example.com/image.jpg');
  vi.spyOn(nativeImage, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(native, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 336));
  const ad = document.createElement('ytd-rich-item-renderer');
  ad.innerHTML = '<div id="content"><ytd-ad-slot-renderer><yt-lockup-view-model></yt-lockup-view-model></ytd-ad-slot-renderer></div>';
  vi.spyOn(ad, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 900));
  contents.prepend(ad);
  availableWidth = 1744;
  Object.defineProperty(contents, 'clientWidth', { get: () => availableWidth });
  failure = vi.fn();
  mountRow(true);
});
afterEach(() => {
  row.dispose();
  Reflect.deleteProperty(HTMLDivElement.prototype, 'getBoundingClientRect');
  Reflect.deleteProperty(HTMLDivElement.prototype, 'scrollWidth');
  Reflect.deleteProperty(HTMLDivElement.prototype, 'scrollHeight');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('custom viewport observable behavior', () => {
  it('keeps the controls hidden when chips are ready but the masthead or thumbnail is still loading', async () => {
    row.dispose();
    const action = document.querySelector<HTMLElement>('#masthead-container #buttons button');
    const image = native.querySelector('img');
    if (!action || !image) throw new Error('Missing Home startup fixtures');
    action.hidden = true;
    vi.spyOn(image, 'complete', 'get').mockReturnValue(false);
    mountRow(true, true);
    await tick();
    expect(row.getDiagnostics().ready).toBe(false);

    action.hidden = false;
    await tick();
    expect(row.getDiagnostics().ready).toBe(false);

    vi.spyOn(image, 'complete', 'get').mockReturnValue(true);
    image.dispatchEvent(new Event('load'));
    await tick();
    expect(row.getDiagnostics().ready).toBe(true);
    expect(failure).not.toHaveBeenCalled();
  });

  it('reveals the healthy row after the probe budget even if the masthead stays unready', async () => {
    row.dispose();
    document.querySelector('#masthead-container #buttons')?.replaceChildren();
    mountRow(true, false);
    await vi.advanceTimersByTimeAsync(2900);
    expect(row.getDiagnostics().ready).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(row.getDiagnostics().ready).toBe(true);
    expect(getComputedStyle(row.root).visibility).toBe('visible');
    expect(failure).not.toHaveBeenCalled();
  });

  it.each([true, false])('waits for visible Home chips before the first paint with search open = %s', async open => {
    row.dispose();
    const grid = document.getElementById('grid');
    if (!grid) throw new Error('Missing grid fixture');
    grid.querySelector('#header')?.remove();
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 300));
    mountRow(true, open);
    const track = row.root.querySelector<HTMLElement>('.ytwl-horizontal-track');
    expect(track?.style.height).toBe('336px');
    await tick();
    expect(row.getDiagnostics().ready).toBe(false);
    expect(getComputedStyle(row.root).visibility).toBe('hidden');

    const chip = addHomeChips(grid);
    chip.style.visibility = 'hidden';
    await tick();
    expect(row.getDiagnostics().ready).toBe(false);

    chip.style.visibility = 'visible';
    await tick();
    expect(getComputedStyle(row.root).visibility).toBe('visible');
    expect(row.getDiagnostics().ready).toBe(true);
    expect(row.root.querySelector('.ytwl-search-shell')?.getAttribute('data-collapsed')).toBe(String(!open));
    expect(row.root.querySelector('.ytwl-search-shell')?.hasAttribute('data-animate')).toBe(false);
    expect(track?.style.height).toBe('336px');
    expect(row.root.querySelector<HTMLButtonElement>('.ytwl-search-trigger')?.hidden).toBe(open);
  });

  it('reveals the row and trigger after the existing deadline if Home has no visible chips', async () => {
    row.dispose();
    document.getElementById('header')?.remove();
    mountRow(true, false);
    await vi.advanceTimersByTimeAsync(2900);
    expect(row.getDiagnostics().ready).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(row.getDiagnostics().ready).toBe(true);
    expect(getComputedStyle(row.root).visibility).toBe('visible');
    expect(row.root.querySelector<HTMLButtonElement>('.ytwl-search-trigger')?.hidden).toBe(false);
    expect(failure).not.toHaveBeenCalled();
  });

  it('updates the visible results in place and restores the original position when hidden', async () => {
    row.dispose();
    const contents = document.getElementById('contents');
    if (!contents) throw new Error('Missing native contents');
    contents.style.paddingTop = '24px';
    mountRow(true, true);
    await tick();
    const root = row.root;
    const track = root.querySelector<HTMLElement>('.ytwl-horizontal-track');
    const trigger = root.querySelector<HTMLButtonElement>('.ytwl-search-trigger');
    const hide = root.querySelector<HTMLButtonElement>('.ytwl-search-hide');
    const field = root.querySelector<HTMLInputElement>('input[type=search]');
    if (!track || !trigger || !hide || !field) throw new Error('Missing search fixture');
    expect(root.style.getPropertyValue('--ytwl-row-native-top-padding')).toBe('24px');
    expect(viewport.style.padding).toBe('12px');
    const height = track.style.height;
    const renderedIds = () => [...track.children].map(card => card.firstElementChild?.getAttribute('data-video-id'));
    viewport.scrollLeft = 100 * 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();

    field.focus();
    field.value = 'no matches';
    field.dispatchEvent(new Event('input'));
    await tick();
    expect(renderedIds()).toEqual([]);
    expect(track.style.height).toBe(height);
    expect(viewport.style.padding).toBe('12px');
    expect(root.querySelector('.ytwl-horizontal-next')).toHaveProperty('hidden', true);
    expect(root.querySelector('.ytwl-search-empty')).toHaveProperty('hidden', false);
    expect(document.activeElement).toBe(field);

    field.value = 'Tail Channel';
    field.dispatchEvent(new Event('input'));
    await tick();
    expect(renderedIds()).toEqual(['video4999']);
    expect(viewport.scrollLeft).toBe(0);
    expect(track.style.height).toBe(height);
    expect(root.querySelector('.ytwl-search-empty')).toHaveProperty('hidden', true);

    hide.click();
    await tick();
    expect(row.root).toBe(root);
    expect(viewport.scrollLeft).toBe(100 * 436);
    expect(renderedIds()).toContain('video100');
    expect(field.value).toBe('Tail Channel');
    trigger.click();
    await tick();
    expect(renderedIds()).toEqual(['video4999']);
    expect(failure).not.toHaveBeenCalled();
  });

  it('reuses live cards across queries that keep the same results', async () => {
    row.dispose();
    mountRow(true, true);
    await tick();
    const first = row.root.querySelector('[data-video-id="video0"]');
    const field = row.root.querySelector<HTMLInputElement>('input[type=search]');
    if (!first || !field) throw new Error('Missing search fixture');
    field.value = 'Saved';
    field.dispatchEvent(new Event('input'));
    await tick();
    expect(row.root.querySelector('[data-video-id="video0"]')).toBe(first);
  });

  it('keeps visible matching cards in place when a duration filter removes earlier cards', async () => {
    row.dispose();
    mountRow(true, true);
    await tick();
    const hide = row.root.querySelector<HTMLButtonElement>('.ytwl-search-hide');
    const duration = row.root.querySelector<HTMLButtonElement>('.ytwl-search-duration-inline [aria-label="Up to 5 minutes"]');
    if (!hide || !duration) throw new Error('Missing filter controls');
    const pitch = 436;
    const initialOffset = 3 * pitch + 32;
    viewport.scrollLeft = initialOffset;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    const firstVisible = row.root.querySelector<HTMLElement>('[data-video-id="video3"]');
    expect(firstVisible?.parentElement?.style.left).toBe(`${3 * pitch}px`);

    duration.click();
    await tick();
    expect(viewport.scrollLeft).toBe(pitch + 32);
    expect(row.root.querySelector('[data-video-id="video3"]')).toBe(firstVisible);
    expect(firstVisible?.parentElement?.style.left).toBe(`${pitch}px`);

    hide.click();
    await tick();
    expect(viewport.scrollLeft).toBe(initialOffset);
    expect(firstVisible?.parentElement?.style.left).toBe(`${3 * pitch}px`);
    expect(failure).not.toHaveBeenCalled();
  });

  it('dynamically shuffles cards, restores playlist order, re-shuffles, and keeps active filters', async () => {
    row.dispose();
    mountRow(true, true);
    await tick();
    const shuffle = row.root.querySelector<HTMLButtonElement>('.ytwl-search-shuffle');
    const duration = row.root.querySelector<HTMLButtonElement>('.ytwl-search-duration-inline [aria-label="Up to 5 minutes"]');
    const track = row.root.querySelector<HTMLElement>('.ytwl-horizontal-track');
    if (!shuffle || !duration || !track) throw new Error('Missing shuffle fixture');
    const renderedIds = () => [...track.children].map(card => card.firstElementChild?.getAttribute('data-video-id'));
    const initialIds = renderedIds();
    expect(initialIds.slice(0, 4)).toEqual(['video0', 'video1', 'video2', 'video3']);

    viewport.scrollLeft = 2 * 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();

    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
    shuffle.click();
    await tick();
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(viewport.scrollLeft).toBe(0);
    const firstShuffleTop = renderedIds()[0];
    expect(firstShuffleTop).toBe('video1');
    expect(renderedIds().slice(0, 4)).not.toEqual(['video0', 'video1', 'video2', 'video3']);

    shuffle.click();
    await tick();
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(renderedIds().slice(0, 4)).toEqual(['video0', 'video1', 'video2', 'video3']);

    // Re-shuffle with a duration filter active produces a different shuffle over filtered results
    duration.click();
    await tick();
    randomSpy.mockReset();
    randomSpy.mockReturnValue(0.5);
    shuffle.click();
    await tick();
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(renderedIds()[0]).not.toBe(firstShuffleTop);
    expect(renderedIds().every(id => Number(id?.replace('video', '')) % 12 >= 2)).toBe(true);
    expect(failure).not.toHaveBeenCalled();
  });

  it.each(['prev', 'next'])('keeps focus in the row when the %s arrow is hidden at the edge', async direction => {
    await tick();
    viewport.scrollLeft = 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    const arrow = row.root.querySelector(`.ytwl-horizontal-${direction}`);
    const track = row.root.querySelector<HTMLElement>('.ytwl-horizontal-track');
    if (!(arrow instanceof HTMLElement) || !track) throw new Error('Missing arrow or track fixture');
    arrow.focus();
    expect(document.activeElement).toBe(arrow);

    const offset = direction === 'prev' ? 0 : parseFloat(track.style.width) - parseFloat(row.root.style.width);
    viewport.scrollLeft = offset;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(arrow.hidden).toBe(true);
    expect(document.activeElement).toBe(viewport);
    expect(viewport.scrollLeft).toBe(offset);
  });

  it('leaves vertical wheel events to the browser when wheel scrolling is disabled', async () => {
    row.dispose();
    mountRow(false);
    await tick();
    const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    viewport.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
    expect(viewport.scrollLeft).toBe(0);
  });

  it('preserves wheel movement even before the asynchronous scroll event arrives', async () => {
    await tick();
    viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, cancelable: true }));
    row.setActive(false);
    viewport.scrollLeft = 0;
    row.setActive(true);
    await tick();
    expect(viewport.scrollLeft).toBe(120);
    expect(failure).not.toHaveBeenCalled();
  });

  it('preserves cached cards, height and scroll position through a hidden page with zero geometry', async () => {
    await tick();
    viewport.scrollLeft = 8 * 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    const card = row.root.querySelector('.ytwl-horizontal-card');
    const height = row.root.querySelector('.ytwl-horizontal-track')?.getAttribute('style');
    row.setActive(false);
    viewport.scrollLeft = 0;
    viewport.dispatchEvent(new Event('scroll'));
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect());
    notifyResize([native]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(row.isAttached).toBe(true);
    expect(row.root.querySelector('.ytwl-horizontal-card')).toBe(card);
    expect(failure).not.toHaveBeenCalled();
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 336));
    row.setActive(true);
    await tick();
    expect(viewport.scrollLeft).toBe(8 * 436);
    expect(row.root.querySelector('.ytwl-horizontal-card')).toBe(card);
    expect(row.root.querySelector('.ytwl-horizontal-track')?.getAttribute('style')).toBe(height);
    expect(failure).not.toHaveBeenCalled();
  });

  it('waits for native geometry on resume and recovers without dropping the cached row', async () => {
    await tick();
    viewport.scrollLeft = 4 * 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    const card = row.root.querySelector('.ytwl-horizontal-card');
    row.setActive(false);
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect());
    row.setActive(true);
    await tick();
    expect(failure).not.toHaveBeenCalled();
    expect(row.isAttached).toBe(true);
    expect(row.root.querySelector('.ytwl-horizontal-card')).toBe(card);

    await vi.advanceTimersByTimeAsync(200);
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 380.5, 300));
    document.getElementById('contents')?.append(document.createElement('div'));
    await tick();
    expect(failure).not.toHaveBeenCalled();
    expect(row.root.querySelectorAll<HTMLElement>('.ytwl-horizontal-card')[0]?.style.width).toBe('380.5px');
    expect(viewport.scrollLeft).toBe(4 * 396.5);
  });

  it('pauses the resumed geometry wait while hidden and fails only after the active deadline', async () => {
    await tick();
    row.setActive(false);
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect());
    row.setActive(true);
    await tick();
    await vi.advanceTimersByTimeAsync(5000);
    row.setActive(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(failure).not.toHaveBeenCalled();

    row.setActive(true);
    await vi.advanceTimersByTimeAsync(14_900);
    expect(failure).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(failure).toHaveBeenCalledWith('native-geometry-unavailable', expect.any(Error));
  });

  it('pauses an incomplete render probe while cached and bounds its resumed attempt', async () => {
    const card = row.root.querySelector('.ytwl-horizontal-card > *');
    const contents = document.getElementById('contents');
    if (!(card instanceof HTMLElement) || !contents) throw new Error('Missing fixture');
    card.querySelector('img')?.remove();
    row.dispose();
    vi.mocked(createNativeCardElement).mockReturnValueOnce(card);
    row = new HorizontalRowView(contents, [{ id: 'saved', title: 'Saved', thumbnailUrl: 'https://example.com/image.jpg' }], {}, true, failure);
    row.mount();
    row.setActive(false);
    await vi.advanceTimersByTimeAsync(4000);
    expect(failure).not.toHaveBeenCalled();
    row.setActive(true);
    await vi.advanceTimersByTimeAsync(3100);
    expect(failure).toHaveBeenCalledTimes(1);
  });

  it('fits taller saved metadata and retains its height after those cards are recycled', async () => {
    await tick();
    const slot = row.root.querySelector('.ytwl-horizontal-card');
    const card = slot?.firstElementChild;
    if (!slot || !card) throw new Error('Missing saved card');
    vi.mocked(card.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 371.4));
    notifyResize([slot]);
    await tick();
    const track = row.root.querySelector('.ytwl-horizontal-track');
    expect(track?.getAttribute('style')).toContain('height: 372px');
    viewport.scrollLeft = 100 * 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(slot.isConnected).toBe(false);
    expect(track?.getAttribute('style')).toContain('height: 372px');
    expect(failure).not.toHaveBeenCalled();
  });

  it('reserves the full card height before showing the row and keeps it when a taller title scrolls into view', async () => {
    const createCard = vi.mocked(createNativeCardElement);
    const build = createCard.getMockImplementation();
    if (!build) throw new Error('Missing native card stub');
    await createCard.withImplementation((video, options) => {
      const card = build(video, options);
      if (card && (video.title.includes('\n') || video.id === 'video100')) {
        vi.mocked(card.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 358));
      }
      return card;
    }, async () => {
      row.dispose();
      mountRow(true, true);
      const track = row.root.querySelector<HTMLElement>('.ytwl-horizontal-track');
      expect(row.root.dataset.ytwlReady).toBe('true');
      expect(track?.style.height).toBe('358px');
      expect(track?.querySelector('[data-video-id="video100"]')).toBeNull();

      viewport.scrollLeft = 100 * 436;
      viewport.dispatchEvent(new Event('scroll'));
      await tick();
      expect(track?.querySelector('[data-video-id="video100"]')?.getBoundingClientRect().height).toBe(358);
      expect(track?.style.height).toBe('358px');
      expect(viewport.style.padding).toBe('12px');
    });
  });

  it('remeasures after native card resizing even when the contents size stays unchanged', async () => {
    await tick();
    viewport.scrollLeft = 4 * 436;
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 380.5, 300));
    notifyResize([native]);
    await tick();
    const cards = row.root.querySelectorAll<HTMLElement>('.ytwl-horizontal-card');
    expect(cards[0]?.style.width).toBe('380.5px');
    expect(row.root.style.width).toBe('1570px');
    expect(viewport.scrollLeft).toBe(4 * 396.5);
  });

  it('allows a smaller row height after a geometry change and uses measured thumbnail height', async () => {
    await tick();
    const slot = row.root.querySelector('.ytwl-horizontal-card');
    const card = slot?.firstElementChild;
    if (!slot || !card) throw new Error('Missing saved card');
    vi.mocked(card.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 400));
    notifyResize([slot]);
    await tick();
    expect(row.root.querySelector('.ytwl-horizontal-track')?.getAttribute('style')).toContain('height: 400px');
    vi.mocked(card.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 380.5, 280));
    const thumbnail = card.querySelector('yt-thumbnail-view-model');
    if (!thumbnail) throw new Error('Missing thumbnail');
    vi.spyOn(thumbnail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 380.5, 200));
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 380.5, 300));
    notifyResize([native]);
    await tick();
    expect(row.root.querySelector('.ytwl-horizontal-track')?.getAttribute('style')).toContain('height: 336px');
    expect(row.root.querySelector<HTMLElement>('.ytwl-horizontal-next')?.style.top).toBe('100px');
  });

  it('updates the available row width without requiring a different native card width', async () => {
    await tick();
    availableWidth = 1600;
    const contents = document.getElementById('contents');
    if (!contents) throw new Error('Missing native contents');
    notifyResize([contents]);
    await tick();
    expect(row.root.style.width).toBe('1584px');
  });

  it('retains bounded cards even after jumping through a large playlist', async () => {
    await tick();
    expect(row.root.querySelectorAll('.ytwl-horizontal-card')).toHaveLength(8);
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    await tick();
    expect(row.root.querySelectorAll('.ytwl-horizontal-card').length).toBeLessThanOrEqual(12);
    expect(row.root.querySelector('[data-video-id="video4999"]')).not.toBeNull();
    expect(row.root.querySelector('.ytwl-horizontal-next')?.hasAttribute('hidden')).toBe(true);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 5000 * 436 - 16 - 1728, behavior: 'instant' });
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    await tick();
    expect(viewport.scrollLeft).toBe(0);
    expect(row.root.querySelector('[data-video-id="video0"]')).not.toBeNull();
    expect(Array.from(row.root.querySelectorAll('.ytwl-horizontal-card')).map(card => card.firstElementChild?.getAttribute('data-video-id')))
      .toEqual(Array.from({ length: 8 }, (_, index) => `video${index}`));
    expect(failure).not.toHaveBeenCalled();
  });

  it('closes a card popup once on scroll and does not reserve space for overscan height', async () => {
    await tick();
    expect(viewport.style.padding).toBe('12px');
    const source = row.root.querySelector('[data-video-id="video0"]');
    const actions: unknown[] = [];
    row.root.addEventListener('yt-action', event => { if (event instanceof CustomEvent) actions.push(event.detail); });
    source?.querySelector('button')?.click();
    if (!source) throw new Error('Missing source card');
    vi.mocked(source.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 420, 900));
    viewport.scrollLeft = 100 * 436;
    viewport.scrollTop = 12;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(source.isConnected).toBe(false);
    expect(row.root.querySelectorAll('.ytwl-horizontal-card')).toHaveLength(12);
    expect(row.root.querySelector('.ytwl-horizontal-track')?.getAttribute('style')).toContain('height: 336px');
    expect(actions).toEqual([expect.objectContaining({ actionName: 'yt-close-popup-action', args: null })]);
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(actions).toHaveLength(1);
    expect(viewport.scrollTop).toBe(0);
    expect(document.querySelector('#contents > ytd-rich-item-renderer')).not.toBeNull();
  });

  it('does not abort horizontal smooth scrolling by writing an unchanged scrollTop', async () => {
    const setTop = vi.fn();
    Object.defineProperty(viewport, 'scrollTop', { configurable: true, get: () => 0, set: setTop });
    await tick();
    row.root.querySelector<HTMLElement>('.ytwl-horizontal-next')?.click();
    await tick();
    expect(viewport.scrollLeft).toBe(4 * 436);
    expect(viewport.scrollTo).toHaveBeenCalledWith({ left: 4 * 436, behavior: 'smooth' });
    expect(setTop).not.toHaveBeenCalled();
  });

  it('ignores repeated paging during animation and accepts the next click after scrollend', async () => {
    await tick();
    vi.mocked(viewport.scrollTo).mockImplementation(() => {});
    const next = row.root.querySelector<HTMLElement>('.ytwl-horizontal-next');
    next?.click();
    viewport.scrollLeft = 200;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    next?.click();
    next?.click();
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(viewport.scrollTo).toHaveBeenCalledTimes(1);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 4 * 436, behavior: 'smooth' });
    viewport.scrollLeft = 4 * 436;
    viewport.dispatchEvent(new Event('scrollend'));
    next?.click();
    expect(viewport.scrollTo).toHaveBeenCalledTimes(2);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 8 * 436, behavior: 'smooth' });
  });

  it('allows Home to interrupt an animation before its first movement', async () => {
    await tick();
    vi.mocked(viewport.scrollTo).mockImplementation(() => {});
    const next = row.root.querySelector<HTMLElement>('.ytwl-horizontal-next');
    next?.click();
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: 'instant' });
    next?.click();
    expect(viewport.scrollTo).toHaveBeenCalledTimes(3);
  });

  it('allows wheel movement and a layout change to interrupt button paging', async () => {
    await tick();
    vi.mocked(viewport.scrollTo).mockImplementation(() => {});
    const next = row.root.querySelector<HTMLElement>('.ytwl-horizontal-next');
    next?.click();
    viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    next?.click();
    expect(viewport.scrollTo).toHaveBeenCalledTimes(2);
    vi.mocked(native.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 380.5, 300));
    notifyResize([native]);
    await tick();
    next?.click();
    expect(viewport.scrollTo).toHaveBeenCalledTimes(3);
  });

  it('pages immediately without a lock when scrollend is unavailable', async () => {
    await tick();
    Reflect.deleteProperty(viewport, 'onscrollend');
    expect('onscrollend' in viewport).toBe(false);
    const next = row.root.querySelector<HTMLElement>('.ytwl-horizontal-next');
    next?.click();
    next?.click();
    expect(viewport.scrollTo).toHaveBeenCalledTimes(2);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 8 * 436, behavior: 'instant' });
  });

  it('respects reduced motion without locking subsequent clicks', async () => {
    await tick();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const next = row.root.querySelector<HTMLElement>('.ytwl-horizontal-next');
    next?.click();
    next?.click();
    expect(viewport.scrollTo).toHaveBeenCalledTimes(2);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({ left: 8 * 436, behavior: 'instant' });
  });

  it('does not wait for scrollend when an edge adjustment is below browser precision', async () => {
    await tick();
    const maximum = 5000 * 436 - 16 - 1728;
    viewport.scrollLeft = maximum - 0.25;
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(viewport.scrollTo).not.toHaveBeenCalled();
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(viewport.scrollTo).toHaveBeenCalledWith({ left: maximum - 0.25 - 436, behavior: 'smooth' });
  });

  it('does not trap vertical wheel movement at either edge or zoom input', async () => {
    await tick();
    const event = (deltaY: number, ctrlKey = false) => {
      const wheel = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
      // happy-dom's WheelEvent constructor drops MouseEvent modifier options.
      Object.defineProperty(wheel, 'ctrlKey', { value: ctrlKey });
      return wheel;
    };
    const up = event(-100);
    viewport.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(false);
    const down = event(100);
    viewport.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    const zoom = event(100, true);
    viewport.dispatchEvent(zoom);
    expect(zoom.defaultPrevented).toBe(false);
    viewport.scrollLeft = 5000 * 436 - 16 - 1728;
    const end = event(100);
    viewport.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(false);
    row.dispose();
    const afterDispose = event(-100);
    viewport.dispatchEvent(afterDispose);
    expect(afterDispose.defaultPrevented).toBe(false);
  });

  it('removes videos from the mounted row and search state without resurrecting them on scroll', async () => {
    row.dispose();
    mountRow(true, true);
    await tick();
    const track = row.root.querySelector<HTMLElement>('.ytwl-horizontal-track')!;
    const renderedIds = () => [...track.children].map(card => card.firstElementChild?.getAttribute('data-video-id'));
    expect(renderedIds().slice(0, 3)).toEqual(['video0', 'video1', 'video2']);

    row.videoRemoved('video0');
    await tick();
    expect(renderedIds().slice(0, 3)).toEqual(['video1', 'video2', 'video3']);

    // Scrolling away and back must not resurrect the removed card
    viewport.scrollLeft = 20 * 436;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    viewport.scrollLeft = 0;
    viewport.dispatchEvent(new Event('scroll'));
    await tick();
    expect(renderedIds()).not.toContain('video0');

    // Active search count also updates when a matching video is removed
    const field = row.root.querySelector<HTMLInputElement>('input[type=search]')!;
    field.value = 'Tail Channel';
    field.dispatchEvent(new Event('input'));
    await tick();
    expect(row.root.querySelector('.ytwl-search-count')?.textContent).toBe('1 result');
    row.videoRemoved('video4999');
    await tick();
    expect(row.root.querySelector('.ytwl-search-empty')).toHaveProperty('hidden', false);
  });

  it('reveals immediately with Wiz-style masthead and chip bar without Polymer tags', async () => {
    row.dispose();
    document.getElementById('masthead-container')!.innerHTML = '<div class="wiz-masthead"><a href="/">YouTube</a>'
      + '<div role="search"><input role="combobox"></div><div id="end"><button>Account</button></div></div>';
    for (const control of document.querySelectorAll<HTMLElement>('#masthead-container a, #masthead-container input, #masthead-container button')) {
      vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 32, 32));
      vi.spyOn(control, 'checkVisibility').mockReturnValue(true);
    }
    const header = document.getElementById('header')!;
    header.innerHTML = '<yt-chip-bar-view-model><div role="tablist"><button role="tab">All</button></div></yt-chip-bar-view-model>';
    const tab = header.querySelector<HTMLElement>('[role="tab"]')!;
    vi.spyOn(tab, 'checkVisibility').mockReturnValue(true);
    vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue(new DOMRect(264, 68, 40, 32));

    mountRow(true, true);
    await tick();
    expect(row.getDiagnostics().ready).toBe(true);
    expect(getComputedStyle(row.root).visibility).toBe('visible');
  });

  it('preserves slot layout, inert sizing and popup handling when a CoW card wipes host attributes on connect', async () => {
    const tag = 'ytd-rich-item-cow-stub';
    if (!customElements.get(tag)) {
      customElements.define(tag, class extends HTMLElement {
        connectedCallback() {
          for (const attr of [...this.attributes]) {
            if (attr.name !== 'slot' && attr.name !== 'data-sourcecode-loc' && attr.name !== 'hidden') {
              this.removeAttribute(attr.name);
            }
          }
          this.className = 'ytdRichItemRendererHost';
          this.innerHTML = '<yt-lockup-view-model><h3><a href="/watch">Title</a></h3><yt-thumbnail-view-model><img></yt-thumbnail-view-model><yt-lockup-metadata-view-model><button>Menu</button></yt-lockup-metadata-view-model></yt-lockup-view-model>';
        }
      });
    }
    const createCard = vi.mocked(createNativeCardElement);
    await createCard.withImplementation((video) => {
      const card = document.createElement(tag);
      card.dataset.videoId = video.id;
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 420, 348));
      Object.defineProperties(card, { scrollWidth: { value: 432 }, scrollHeight: { value: 360 } });
      return card;
    }, async () => {
      row.dispose();
      mountRow(true, true);
      await tick();

      expect(row.getDiagnostics().ready).toBe(true);
      const sizingSlot = row.root.querySelector<HTMLElement>('.ytwl-horizontal-sizing-card');
      expect(sizingSlot?.inert).toBe(true);
      expect(sizingSlot?.style.width).toBe('420px');
      expect(sizingSlot?.firstElementChild?.className).toBe('ytdRichItemRendererHost');

      const slots = row.root.querySelectorAll<HTMLElement>('.ytwl-horizontal-card');
      expect(slots.length).toBeGreaterThan(0);
      expect(slots[0]?.style.width).toBe('420px');
      expect(slots[1]?.style.left).toBe('436px');
      expect(slots[0]?.firstElementChild?.className).toBe('ytdRichItemRendererHost');
      expect(slots[0]?.firstElementChild?.getAttribute('style')).toBeNull();

      const actions: unknown[] = [];
      row.root.addEventListener('yt-action', event => { if (event instanceof CustomEvent) actions.push(event.detail); });
      slots[0]?.querySelector<HTMLElement>('yt-lockup-metadata-view-model button')?.click();
      viewport.scrollLeft = 436;
      viewport.dispatchEvent(new Event('scroll'));
      await tick();
      expect(actions).toEqual([expect.objectContaining({ actionName: 'yt-close-popup-action', args: null })]);
      expect(failure).not.toHaveBeenCalled();
    });
  });
});
