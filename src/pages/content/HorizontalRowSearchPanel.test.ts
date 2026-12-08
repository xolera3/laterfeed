import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HorizontalRowSearchPanel } from './HorizontalRowSearchPanel';
import { DEFAULT_ROW_SEARCH_QUERY } from './horizontalRowSearch';

let root: HTMLElement;
let panel: HorizontalRowSearchPanel;

const callbacks = { changed: vi.fn(), opened: vi.fn() };

function find<E extends Element>(selector: string): E {
  const element = root.querySelector<E>(selector);
  if (!element) throw new Error(`Missing search control: ${selector}`);
  return element;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  root = document.createElement('section');
  document.body.append(root);
  panel = new HorizontalRowSearchPanel(root, true, callbacks);
});

afterEach(() => {
  panel.dispose();
  root.remove();
  vi.useRealTimers();
});

describe('saved-video search controls', () => {
  it('moves focus into search and restores the same query after closing', () => {
    const overlay = find<HTMLElement>('[role="search"]');
    const input = find<HTMLInputElement>('input[type="search"]');
    const filters = find<HTMLButtonElement>('.ytwl-search-filters-toggle');
    const [duration, order] = root.querySelectorAll('select');
    const watched = find<HTMLInputElement>('input[type="checkbox"]');

    expect(overlay.inert).toBe(true);
    panel.trigger.click();
    expect(panel.trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(callbacks.opened).toHaveBeenLastCalledWith(true, DEFAULT_ROW_SEARCH_QUERY);

    input.value = 'Search terms';
    input.dispatchEvent(new Event('input'));
    filters.click();
    duration.value = '10';
    order.value = 'shortest';
    watched.click();
    const query = { text: 'Search terms', maxMinutes: 10, order: 'shortest', includeWatched: true };
    expect(callbacks.changed).toHaveBeenLastCalledWith(query);

    const escape = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    document.body.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    expect(overlay.inert).toBe(false);
    input.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(overlay.inert).toBe(true);
    expect(document.activeElement).toBe(panel.trigger);
    expect(callbacks.opened).toHaveBeenLastCalledWith(false, query);

    panel.trigger.click();
    expect(callbacks.opened).toHaveBeenLastCalledWith(true, query);
    expect(document.activeElement).toBe(input);
  });

  it('shows the count immediately, announces the latest count once, and returns focus on reset', () => {
    const status = find<HTMLElement>('[role="status"]');
    const count = find<HTMLElement>('.ytwl-search-count');
    const input = find<HTMLInputElement>('input[type="search"]');
    panel.trigger.click();
    panel.setCount(100, 4761);
    expect(count.textContent).toBe('100 of 4,761 videos');
    vi.advanceTimersByTime(180);
    panel.setCount(0, 4761);
    expect(count.textContent).toBe('No matching videos');
    vi.advanceTimersByTime(100);
    expect(status.textContent).toBe('');
    vi.advanceTimersByTime(220);
    expect(status.textContent).toBe('No matching videos');
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);

    input.value = 'No match';
    input.dispatchEvent(new Event('input'));
    const reset = find<HTMLButtonElement>('.ytwl-search-reset');
    reset.focus();
    reset.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('offers the watched override only when there is a watched filter in effect', () => {
    panel.dispose();
    panel = new HorizontalRowSearchPanel(root, false, callbacks);
    panel.trigger.click();
    find<HTMLButtonElement>('.ytwl-search-filters-toggle').click();
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    expect(callbacks.opened).toHaveBeenLastCalledWith(true, DEFAULT_ROW_SEARCH_QUERY);
  });
});
