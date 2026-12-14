import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HorizontalRowSearchPanel, type SearchPanelOptions } from './HorizontalRowSearchPanel';
import { DEFAULT_ROW_SEARCH_QUERY, pickPanelFeedSettings } from './horizontalRowSearch';
import { DEFAULT_SETTINGS } from '../../shared/types';

let root: HTMLElement;
let panel: HorizontalRowSearchPanel;

const callbacks = { changed: vi.fn(), settingsChanged: vi.fn(), opened: vi.fn() };

function find<E extends Element>(selector: string): E {
  const element = root.querySelector<E>(selector);
  if (!element) throw new Error(`Missing search control: ${selector}`);
  return element;
}

function mount(options: { visible?: boolean; hasInProgress?: boolean; settings?: Partial<SearchPanelOptions['settings']> } = {}): void {
  const carousel = document.createElement('div');
  root.append(carousel);
  panel = new HorizontalRowSearchPanel(root, carousel, {
    visible: options.visible ?? true,
    hasInProgress: options.hasInProgress,
    settings: { ...pickPanelFeedSettings(DEFAULT_SETTINGS), ...options.settings },
  }, callbacks);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  root = document.createElement('section');
  document.body.append(root);
});

afterEach(() => {
  panel.dispose();
  root.remove();
  vi.useRealTimers();
});

describe('saved-video search controls', () => {
  it('starts in the supplied state and reports only explicit visibility changes', () => {
    mount({ visible: false });
    const toolbar = find<HTMLElement>('[role="search"]');
    const input = find<HTMLInputElement>('input[type="search"]');
    const hide = find<HTMLButtonElement>('.ytwl-search-hide');

    expect(toolbar.inert).toBe(true);
    expect(panel.trigger.hidden).toBe(false);
    expect(callbacks.opened).not.toHaveBeenCalled();
    panel.trigger.click();
    expect(panel.trigger.hidden).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(callbacks.opened).toHaveBeenLastCalledWith(true, DEFAULT_ROW_SEARCH_QUERY);

    input.value = 'Search terms';
    input.dispatchEvent(new Event('input'));
    hide.click();
    expect(toolbar.inert).toBe(true);
    expect(document.activeElement).toBe(panel.trigger);
    expect(callbacks.opened).toHaveBeenLastCalledWith(false, { ...DEFAULT_ROW_SEARCH_QUERY, text: 'Search terms' });
    panel.trigger.click();
    expect(input.value).toBe('Search terms');
    expect(callbacks.opened).toHaveBeenLastCalledWith(true, { ...DEFAULT_ROW_SEARCH_QUERY, text: 'Search terms' });
  });

  it('clears search via custom clear button or Escape when focused in the input', () => {
    mount();
    const input = find<HTMLInputElement>('input[type="search"]');
    const clear = find<HTMLButtonElement>('.ytwl-search-clear');

    expect(clear.hidden).toBe(true);
    input.value = 'rust';
    input.dispatchEvent(new Event('input'));
    expect(clear.hidden).toBe(false);

    clear.click();
    expect(input.value).toBe('');
    expect(clear.hidden).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);

    input.value = 'postgres';
    input.dispatchEvent(new Event('input'));
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    expect(input.value).toBe('');
    expect(clear.hidden).toBe(true);
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
  });

  it('selects, extends, shrinks, and clears duration spans with plain clicks, plus drag and narrow popover sync', () => {
    mount();
    const inlineTrack = find<HTMLElement>('.ytwl-search-duration-inline .ytwl-duration-track');
    const inlineBlocks = [...inlineTrack.querySelectorAll<HTMLButtonElement>('.ytwl-duration-block')];
    const inlineValue = find<HTMLButtonElement>('.ytwl-search-duration-inline .ytwl-duration-value');
    const durationChip = find<HTMLButtonElement>('.ytwl-search-duration');
    const menu = find<HTMLElement>('.ytwl-search-duration-menu');

    expect(inlineBlocks).toHaveLength(6);
    expect(inlineValue.hidden).toBe(true);

    // Plain click on block 1 (5–10m)
    inlineBlocks[1].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 5, maxMinutes: 10 },
    });
    expect(inlineValue.hidden).toBe(false);
    expect(inlineValue.textContent).toBe('5–10m');
    expect(durationChip.textContent).toBe('5–10m');

    // Plain click on block 3 (20–30m) extends range to 5–30m (no Shift required)
    inlineBlocks[3].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 5, maxMinutes: 30 },
    });
    expect(durationChip.textContent).toBe('5–30m');

    // Plain click on start edge (block 1) shrinks left edge to 10–30m
    inlineBlocks[1].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 10, maxMinutes: 30 },
    });
    expect(durationChip.textContent).toBe('10–30m');

    // Narrow menu stays in sync and clicking active value clears filter
    durationChip.click();
    expect(menu.hidden).toBe(false);
    const menuBlocks = [...menu.querySelectorAll<HTMLButtonElement>('.ytwl-duration-block')];
    expect(menuBlocks[2].getAttribute('aria-pressed')).toBe('true');
    expect(menuBlocks[3].getAttribute('aria-pressed')).toBe('true');
    inlineValue.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(durationChip.textContent).toBe('Duration');

    // Pointer drag across blocks 0..2 still works and selects ≤ 20m
    vi.spyOn(inlineTrack, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 144, 28));
    inlineBlocks[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 5 }));
    inlineTrack.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 60 }));
    inlineTrack.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 60 }));
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 0, maxMinutes: 20 },
    });
    expect(durationChip.textContent).toBe('≤ 20m');

    // Plain click on interior block 1 narrows to 5–10m; clicking it again toggles off
    inlineBlocks[1].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 5, maxMinutes: 10 },
    });
    inlineBlocks[1].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
  });

  it('commits pointer clicks and drags once across microtask checkpoints, handles pointercancel, and clears hover on Escape/hide', async () => {
    mount();
    const inlineControl = find<HTMLElement>('.ytwl-search-duration-inline .ytwl-duration-control');
    const inlineTrack = find<HTMLElement>('.ytwl-search-duration-inline .ytwl-duration-track');
    const inlineBlocks = [...inlineTrack.querySelectorAll<HTMLButtonElement>('.ytwl-duration-block')];
    const inlineTooltip = find<HTMLElement>('.ytwl-search-duration-inline .ytwl-duration-tooltip');
    const inlineValue = find<HTMLButtonElement>('.ytwl-search-duration-inline .ytwl-duration-value');
    const durationChip = find<HTMLButtonElement>('.ytwl-search-duration');
    const menu = find<HTMLElement>('.ytwl-search-duration-menu');
    const menuControl = menu.querySelector<HTMLElement>('.ytwl-duration-control')!;
    const menuBlocks = [...menu.querySelectorAll<HTMLButtonElement>('.ytwl-duration-block')];
    const menuTooltip = menu.querySelector<HTMLElement>('.ytwl-duration-tooltip')!;

    // Real browser pointer click: pointerdown -> pointerup -> microtask checkpoint -> click (detail: 1)
    inlineBlocks[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }));
    inlineTrack.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    await Promise.resolve();
    inlineBlocks[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(callbacks.changed).toHaveBeenCalledTimes(1);
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 10, maxMinutes: 20 },
    });

    // Clear the macrotask click-suppression guard before starting drag checks
    vi.runOnlyPendingTimers();
    callbacks.changed.mockClear();

    // Drag previews visually during pointermove and commits once on pointerup
    vi.spyOn(inlineTrack, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 144, 28));
    inlineBlocks[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 5 }));
    inlineTrack.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, clientX: 35 }));
    inlineTrack.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, clientX: 60 }));
    expect(callbacks.changed).not.toHaveBeenCalled();
    expect(inlineValue.textContent).toBe('≤ 20m');
    inlineTrack.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: 60 }));
    await Promise.resolve();
    inlineBlocks[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(callbacks.changed).toHaveBeenCalledTimes(1);
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 0, maxMinutes: 20 },
    });

    // Cancelled drag restores previous committed selection without firing onChange
    callbacks.changed.mockClear();
    inlineBlocks[4].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: 105 }));
    inlineTrack.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 3, clientX: 135 }));
    expect(inlineValue.textContent).toBe('30m+');
    inlineTrack.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 3 }));
    expect(callbacks.changed).not.toHaveBeenCalled();
    expect(inlineValue.textContent).toBe('≤ 20m');

    // Keyboard focus reveals tooltip and blur hides it
    inlineBlocks[4].focus();
    expect(inlineControl.dataset.hovering).toBe('true');
    expect(inlineTooltip.hidden).toBe(false);
    expect(inlineTooltip.textContent).toBe('≤ 1h');
    inlineBlocks[4].blur();
    expect(inlineControl.dataset.hovering).toBe('false');
    expect(inlineTooltip.hidden).toBe(true);

    // Closing duration menu via Escape clears menu hover state
    durationChip.click();
    menuBlocks[3].dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
    expect(menuControl.dataset.hovering).toBe('true');
    expect(menuTooltip.hidden).toBe(false);
    menuBlocks[3].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    expect(menu.hidden).toBe(true);
    expect(menuControl.dataset.hovering).toBe('false');
    expect(menuTooltip.hidden).toBe(true);

    // Hiding the toolbar clears inline hover state
    inlineBlocks[1].dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
    expect(inlineControl.dataset.hovering).toBe('true');
    find<HTMLButtonElement>('.ytwl-search-hide').click();
    expect(inlineControl.dataset.hovering).toBe('false');
    expect(inlineTooltip.hidden).toBe(true);
  });

  it('shows visually separated Sort options without text headers, updates the Sort label, and closes on Escape', () => {
    mount({ hasInProgress: false });
    const sort = find<HTMLButtonElement>('.ytwl-search-sort');
    const menu = find<HTMLElement>('.ytwl-search-order-menu');
    expect(find<HTMLButtonElement>('.ytwl-search-in-progress').hidden).toBe(true);
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect([...menu.querySelectorAll('button')].map(control => control.textContent)).toEqual([
      'Playlist order', 'Reverse order', 'Shortest first', 'Longest first',
    ]);
    sort.click();
    [...menu.querySelectorAll('button')].find(control => control.textContent === 'Shortest first')?.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'shortest' });
    expect(sort.textContent).toBe('Shortest');
    expect(sort.title).toBe('Shortest first');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(sort);

    sort.click();
    expect(menu.hidden).toBe(false);
    sort.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    expect(menu.hidden).toBe(true);
    expect(panel.visible).toBe(true);
  });

  it('toggles In progress and exposes a universal inline Reset button whenever any filter or sort is active', () => {
    mount({ hasInProgress: true });
    const inProgress = find<HTMLButtonElement>('.ytwl-search-in-progress');
    const resetInline = find<HTMLButtonElement>('.ytwl-search-clear-all');
    const input = find<HTMLInputElement>('input[type="search"]');

    expect(inProgress.hidden).toBe(false);
    expect(resetInline.hidden).toBe(true);

    inProgress.click();
    expect(inProgress.getAttribute('aria-pressed')).toBe('true');
    expect(resetInline.hidden).toBe(false);
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, inProgress: true });

    input.value = 'rust';
    input.dispatchEvent(new Event('input'));
    resetInline.click();
    expect(inProgress.getAttribute('aria-pressed')).toBe('false');
    expect(input.value).toBe('');
    expect(resetInline.hidden).toBe(true);
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
  });

  it('keeps Shuffle and explicit Sort mutually exclusive so both are never active together', () => {
    mount({ settings: { videoOrder: 'shuffle' } });
    const shuffle = find<HTMLButtonElement>('.ytwl-search-shuffle');
    const sort = find<HTMLButtonElement>('.ytwl-search-sort');
    const menu = find<HTMLElement>('.ytwl-search-order-menu');

    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('false');
    expect([...menu.querySelectorAll('button')].every(control => control.getAttribute('aria-pressed') === 'false')).toBe(true);

    // Selecting an explicit sort turns Shuffle OFF and switches back to base order for sorting
    sort.click();
    [...menu.querySelectorAll('button')].find(control => control.textContent === 'Reverse order')?.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(sort.dataset.active).toBe('true');
    expect(sort.textContent).toBe('Reverse');
    expect(callbacks.settingsChanged).toHaveBeenLastCalledWith(
      { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'default' },
      { ...DEFAULT_ROW_SEARCH_QUERY, order: 'reverse' },
    );

    // Clicking Shuffle turns Shuffle back ON and clears explicit Sort
    shuffle.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('false');
    expect(sort.textContent).toBe('Sort');
    expect(callbacks.settingsChanged).toHaveBeenLastCalledWith(
      { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'shuffle' },
      { ...DEFAULT_ROW_SEARCH_QUERY, order: 'playlist' },
    );

    // Clicking Shuffle again restores Playlist order cleanly
    shuffle.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(callbacks.settingsChanged).toHaveBeenLastCalledWith(
      { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'default' },
      { ...DEFAULT_ROW_SEARCH_QUERY, order: 'playlist' },
    );
  });

  it('keeps Shuffle state when clearing search and filters', () => {
    mount({ settings: { videoOrder: 'default' } });
    const shuffle = find<HTMLButtonElement>('.ytwl-search-shuffle');
    const input = find<HTMLInputElement>('input[type="search"]');
    shuffle.click();
    input.value = 'No match';
    input.dispatchEvent(new Event('input'));
    find<HTMLButtonElement>('.ytwl-search-reset').click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
  });

  it('shows the count immediately, announces the latest count once and lets users recover from empty results', () => {
    mount();
    const status = find<HTMLElement>('[role="status"]');
    const count = find<HTMLElement>('.ytwl-search-count');
    const input = find<HTMLInputElement>('input[type="search"]');
    const empty = find<HTMLElement>('.ytwl-search-empty');
    panel.setCount(100, 4761, true);
    expect(count.textContent).toBe('100 results');
    vi.advanceTimersByTime(180);
    panel.setCount(0, 4761, true);
    expect(empty.hidden).toBe(false);
    vi.advanceTimersByTime(100);
    expect(status.textContent).toBe('');
    vi.advanceTimersByTime(220);
    expect(status.textContent).toBe('No matching videos');

    input.value = 'No match';
    input.dispatchEvent(new Event('input'));
    find<HTMLButtonElement>('.ytwl-search-reset').click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });
});
