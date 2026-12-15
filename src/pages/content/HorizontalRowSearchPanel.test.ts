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
    panel.trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(panel.trigger.hidden).toBe(true);
    expect(document.activeElement).not.toBe(input);
    expect(callbacks.opened).toHaveBeenLastCalledWith(true, DEFAULT_ROW_SEARCH_QUERY);

    input.value = 'Search terms';
    input.dispatchEvent(new Event('input'));
    hide.click();
    expect(toolbar.inert).toBe(true);
    expect(document.activeElement).toBe(panel.trigger);
    expect(callbacks.opened).toHaveBeenLastCalledWith(false, { ...DEFAULT_ROW_SEARCH_QUERY, text: 'Search terms' });
    panel.trigger.click();
    expect(document.activeElement).toBe(hide);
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

  it('applies inline duration presets in one click, syncs narrow chip/clear, and opens the shared popover for extra presets', () => {
    mount();
    const inlinePresets = [...root.querySelectorAll<HTMLButtonElement>('.ytwl-search-duration-inline .ytwl-duration-preset')];
    const moreTrigger = find<HTMLButtonElement>('.ytwl-search-duration-inline .ytwl-duration-more');
    const customClear = find<HTMLButtonElement>('.ytwl-search-duration-inline .ytwl-duration-custom-clear');
    const durationChip = find<HTMLButtonElement>('.ytwl-search-duration');
    const durationClear = find<HTMLButtonElement>('.ytwl-search-duration-clear');
    const menu = find<HTMLElement>('.ytwl-search-duration-menu');

    expect(inlinePresets.map(button => button.textContent)).toEqual(['≤5m', '≤10m', '≤20m', '≤30m', '1h+']);
    expect(customClear.hidden).toBe(true);
    expect(durationClear.hidden).toBe(true);

    // 1-click inline upper-bound preset (≤ 20m)
    inlinePresets[2].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 0, maxMinutes: 20 },
    });
    expect(inlinePresets[2].getAttribute('aria-pressed')).toBe('true');
    expect(customClear.hidden).toBe(true);
    expect(durationChip.textContent).toBe('≤ 20m');
    expect(durationClear.hidden).toBe(false);

    // 1-click switches directly to another inline preset (1h+)
    inlinePresets[4].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 60, maxMinutes: null },
    });
    expect(inlinePresets[2].getAttribute('aria-pressed')).toBe('false');
    expect(inlinePresets[4].getAttribute('aria-pressed')).toBe('true');
    expect(durationChip.textContent).toBe('1h+');

    // Clicking active inline preset toggles it off
    inlinePresets[4].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(durationChip.textContent).toBe('Duration');
    expect(durationClear.hidden).toBe(true);

    // Selecting a popover-only preset (2h+) closes menu, returns focus to trigger, and shows inline custom badge + clear
    moreTrigger.click();
    expect(menu.hidden).toBe(false);
    expect(moreTrigger.getAttribute('aria-expanded')).toBe('true');
    const popoverOver2h = [...menu.querySelectorAll<HTMLButtonElement>('.ytwl-duration-popover-chip')]
      .find(button => button.textContent === '2h+');
    expect(popoverOver2h).toBeDefined();
    popoverOver2h!.click();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(moreTrigger);
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 120, maxMinutes: null },
    });
    expect(moreTrigger.textContent).toBe('2h+');
    expect(customClear.hidden).toBe(false);
    expect(durationChip.textContent).toBe('2h+');

    // Inline custom clear resets in 1 click without opening the popover
    customClear.click();
    expect(menu.hidden).toBe(true);
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(customClear.hidden).toBe(true);
    expect(moreTrigger.textContent).toBe('');

    // Narrow chip opens the same popover and narrow clear resets directly
    durationChip.click();
    expect(menu.hidden).toBe(false);
    const popoverUnder1h = [...menu.querySelectorAll<HTMLButtonElement>('.ytwl-duration-popover-chip')]
      .find(button => button.textContent === '≤ 1h');
    popoverUnder1h!.click();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(durationChip);
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 0, maxMinutes: 60 },
    });
    expect(durationChip.textContent).toBe('≤ 1h');

    durationClear.click();
    expect(menu.hidden).toBe(true);
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(durationChip.textContent).toBe('Duration');
  });

  it('supports dual-thumb custom duration slider drag, cancel, ticks, keyboard, and Escape focus restore', () => {
    mount();
    const moreTrigger = find<HTMLButtonElement>('.ytwl-search-duration-inline .ytwl-duration-more');
    const menu = find<HTMLElement>('.ytwl-search-duration-menu');
    const summary = find<HTMLElement>('.ytwl-duration-popover-summary');
    const readout = find<HTMLElement>('.ytwl-duration-slider-readout');
    const track = find<HTMLElement>('.ytwl-duration-slider-track');
    const minThumb = find<HTMLButtonElement>('.ytwl-duration-slider-thumb-min');
    const maxThumb = find<HTMLButtonElement>('.ytwl-duration-slider-thumb-max');
    const ticks = [...menu.querySelectorAll<HTMLButtonElement>('.ytwl-duration-slider-tick')];

    moreTrigger.click();
    expect(menu.hidden).toBe(false);
    expect(summary.textContent).toBe('Any duration');
    expect(readout.textContent).toBe('0 – ∞');
    expect(ticks.map(tick => tick.textContent)).toEqual(['0', '5m', '10m', '20m', '30m', '1h', '2h', '∞']);

    // Drag min thumb from 0 -> 10m (stop 2) previews live and commits once on pointerup without closing popover
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 210, 28));
    minThumb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0 }));
    track.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 60 }));
    expect(callbacks.changed).not.toHaveBeenCalled();
    expect(readout.textContent).toBe('10m+');
    expect(summary.textContent).toBe('10 minutes or longer');
    track.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 60 }));
    expect(menu.hidden).toBe(false);
    expect(callbacks.changed).toHaveBeenCalledTimes(1);
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 10, maxMinutes: null },
    });

    // Drag max thumb from ∞ -> 30m (stop 4) produces bounded 10–30m range
    callbacks.changed.mockClear();
    maxThumb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 210 }));
    track.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, clientX: 120 }));
    expect(callbacks.changed).not.toHaveBeenCalled();
    expect(readout.textContent).toBe('10–30m');
    expect(summary.textContent).toBe('10 to 30 minutes');
    track.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, clientX: 120 }));
    expect(callbacks.changed).toHaveBeenCalledTimes(1);
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 10, maxMinutes: 30 },
    });
    expect(moreTrigger.textContent).toBe('10–30m');

    // Cancelled drag restores previous committed selection without firing onChange
    callbacks.changed.mockClear();
    maxThumb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: 120 }));
    track.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 3, clientX: 180 }));
    expect(readout.textContent).toBe('10m–2h');
    track.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 3 }));
    expect(callbacks.changed).not.toHaveBeenCalled();
    expect(readout.textContent).toBe('10–30m');

    // Keyboard stepping adjusts bounds cleanly and formats mixed/hour ranges
    maxThumb.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' }));
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 10, maxMinutes: 60 },
    });
    expect(readout.textContent).toBe('10m–1h');

    // Clicking a tick label moves the closer thumb (stop 5 = 1h -> stop 6 = 2h via maxThumb)
    ticks[6].click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({
      ...DEFAULT_ROW_SEARCH_QUERY,
      durationRange: { minMinutes: 10, maxMinutes: 120 },
    });
    expect(readout.textContent).toBe('10m–2h');

    // Popover Clear resets to Any duration while keeping popover open
    find<HTMLButtonElement>('.ytwl-duration-popover-clear').click();
    expect(menu.hidden).toBe(false);
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(summary.textContent).toBe('Any duration');

    // Escape closes popover and restores focus to the trigger that opened it
    maxThumb.focus();
    maxThumb.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(moreTrigger);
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
