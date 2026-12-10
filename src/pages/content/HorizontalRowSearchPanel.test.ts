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

function mount(options: { visible?: boolean; settings?: Partial<SearchPanelOptions['settings']> } = {}): void {
  const carousel = document.createElement('div');
  root.append(carousel);
  panel = new HorizontalRowSearchPanel(root, carousel, {
    visible: options.visible ?? true,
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

  it('keeps one duration selection across preset and menu controls', () => {
    mount();
    const ten = find<HTMLButtonElement>('.ytwl-search-presets [aria-label="Up to 10 minutes"]');
    const duration = find<HTMLButtonElement>('.ytwl-search-duration');
    const menu = find<HTMLElement>('.ytwl-search-duration-menu');

    expect(panel.visible).toBe(true);
    expect(panel.trigger.hidden).toBe(true);
    ten.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, maxMinutes: 10 });
    duration.click();
    expect(menu.hidden).toBe(false);
    expect(menu.querySelector('[aria-label="Up to 10 minutes"]')?.getAttribute('aria-pressed')).toBe('true');
    find<HTMLButtonElement>('.ytwl-search-duration-menu [aria-label="Up to 30 minutes"]').click();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(duration);
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, maxMinutes: 30 });
    const thirty = find<HTMLButtonElement>('.ytwl-search-presets [aria-label="Up to 30 minutes"]');
    expect(thirty.getAttribute('aria-pressed')).toBe('true');
    thirty.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
  });

  it('selects an order without changing the Sort label and closes the menu on Escape', () => {
    mount();
    const sort = find<HTMLButtonElement>('.ytwl-search-sort');
    const menu = find<HTMLElement>('.ytwl-search-order-menu');
    expect([...menu.querySelectorAll('button')].map(control => control.textContent)).toEqual([
      'Current order', 'Shortest first', 'Longest first',
    ]);
    sort.click();
    [...menu.querySelectorAll('button')].find(control => control.textContent === 'Shortest first')?.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'shortest' });
    expect(sort.textContent).toBe('Sort');
    expect(sort.title).toBe('Shortest first');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(sort);

    sort.click();
    expect(menu.hidden).toBe(false);
    sort.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    expect(menu.hidden).toBe(true);
    expect(panel.visible).toBe(true);
  });

  it('toggles Shuffle settings cleanly, resets Sort to current order, and omits Include watched', () => {
    mount({ settings: { videoOrder: 'shuffle' } });
    const shuffle = find<HTMLButtonElement>('.ytwl-search-shuffle');
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();

    // Select a duration sort first, then toggle Shuffle OFF -> Sort resets to current order
    find<HTMLButtonElement>('.ytwl-search-sort').click();
    [...find<HTMLElement>('.ytwl-search-order-menu').querySelectorAll('button')]
      .find(control => control.textContent === 'Shortest first')?.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, order: 'shortest' });

    shuffle.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(callbacks.settingsChanged).toHaveBeenLastCalledWith(
      { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'default' },
      { ...DEFAULT_ROW_SEARCH_QUERY, order: 'current' },
    );

    shuffle.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(callbacks.settingsChanged).toHaveBeenLastCalledWith(
      { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'shuffle' },
      { ...DEFAULT_ROW_SEARCH_QUERY, order: 'current' },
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
