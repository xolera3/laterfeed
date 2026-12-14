import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  observeSearchTriggerEnvironment,
  positionHorizontalSearchTrigger,
  resetHorizontalSearchTrigger,
} from './horizontalSearchTrigger';

function mockRect(element: Element, rect: DOMRect): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
}

function mockVisible(element: Element, visible = true): void {
  Object.defineProperty(element, 'checkVisibility', { configurable: true, value: () => visible });
}

describe('horizontalSearchTrigger', () => {
  let grid: HTMLElement;
  let bar: HTMLElement;
  let clip: HTMLElement;
  let leftArrow: HTMLElement;
  let root: HTMLElement;
  let trigger: HTMLButtonElement;

  beforeEach(() => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    document.body.innerHTML = `
      <ytd-rich-grid-renderer>
        <div id="header">
          <ytd-feed-filter-chip-bar-renderer at-start="">
            <div id="left-arrow"><button id="left-arrow-button"></button></div>
            <div id="scroll-container" style="overflow-x: hidden">
              <div role="tablist"><button role="tab">All</button></div>
            </div>
          </ytd-feed-filter-chip-bar-renderer>
        </div>
        <section class="ytwl-horizontal-row">
          <button class="ytwl-search-trigger"></button>
        </section>
      </ytd-rich-grid-renderer>
    `;
    grid = document.querySelector('ytd-rich-grid-renderer')!;
    bar = grid.querySelector('ytd-feed-filter-chip-bar-renderer')!;
    clip = grid.querySelector('#scroll-container')!;
    leftArrow = grid.querySelector('#left-arrow')!;
    root = grid.querySelector('section')!;
    trigger = grid.querySelector('.ytwl-search-trigger')!;

    const tab = grid.querySelector('[role="tab"]')!;
    mockVisible(tab, true);
    mockRect(tab, new DOMRect(264, 68, 40, 32));
    mockVisible(leftArrow, false);
    mockRect(leftArrow, new DOMRect(240, 56, 40, 56));
    mockRect(bar, new DOMRect(240, 56, 1400, 56));
    mockRect(clip, new DOMRect(264, 56, 1352, 56));
    mockRect(root, new DOMRect(264, 112, 1352, 300));
    mockRect(trigger, new DOMRect(0, 0, 24, 24));

    document.elementsFromPoint = vi.fn(() => [bar]);
    document.elementFromPoint = vi.fn(() => trigger);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('parks in the chip bar gap when adjacent and unobstructed, and resets all custom properties', () => {
    positionHorizontalSearchTrigger(root, trigger);
    expect(root.style.getPropertyValue('--ytwl-search-trigger-left')).toBe('-24px');
    expect(root.style.getPropertyValue('--ytwl-search-trigger-top')).toBe('-40px');
    expect(root.style.getPropertyValue('--ytwl-search-trigger-layer')).toBe('3');

    resetHorizontalSearchTrigger(root);
    expect(root.style.getPropertyValue('--ytwl-search-trigger-left')).toBe('');
    expect(root.style.getPropertyValue('--ytwl-search-trigger-top')).toBe('');
    expect(root.style.getPropertyValue('--ytwl-search-trigger-layer')).toBe('');
  });

  it('stays in the row lane when a banner or doodle separates the chip bar from the row', () => {
    mockRect(root, new DOMRect(264, 312, 1352, 300));
    positionHorizontalSearchTrigger(root, trigger);
    expect(root.style.getPropertyValue('--ytwl-search-trigger-top')).toBe('');
    expect(root.style.getPropertyValue('--ytwl-search-trigger-left')).toBe('');
  });

  it('stays in the row lane when the chip bar left-arrow is visible', () => {
    mockVisible(leftArrow, true);
    positionHorizontalSearchTrigger(root, trigger);
    expect(root.style.getPropertyValue('--ytwl-search-trigger-top')).toBe('');
    expect(root.style.getPropertyValue('--ytwl-search-trigger-left')).toBe('');
  });

  it('notifies on chip-bar at-start attribute changes and scroll-edge transitions', async () => {
    const abort = new AbortController();
    const invalidated = vi.fn();
    const env = observeSearchTriggerEnvironment(root, abort.signal, invalidated);

    bar.removeAttribute('at-start');
    await Promise.resolve();
    expect(invalidated).toHaveBeenCalledTimes(1);

    Object.defineProperty(window, 'scrollY', { configurable: true, value: 120 });
    window.dispatchEvent(new Event('scroll'));
    expect(invalidated).toHaveBeenCalledTimes(2);

    // Sync catches up with scroll changes that happened while paused
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    env.sync();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 80 });
    window.dispatchEvent(new Event('scroll'));
    expect(invalidated).toHaveBeenCalledTimes(3);

    abort.abort();
    bar.setAttribute('at-start', '');
    await Promise.resolve();
    expect(invalidated).toHaveBeenCalledTimes(3);
  });
});
