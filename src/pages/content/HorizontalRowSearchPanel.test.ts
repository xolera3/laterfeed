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

function mount(options: Partial<Omit<SearchPanelOptions, 'settings'>> & { settings?: Partial<SearchPanelOptions['settings']> } = {}): void {
  const carousel = document.createElement('div');
  root.append(carousel);
  panel = new HorizontalRowSearchPanel(root, carousel, {
    ...options,
    visible: options.visible ?? true,
    channelVideos: options.channelVideos ?? [],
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

  it('keeps video and channel searches in separate local search forms', () => {
    mount();
    const videoForm = find<HTMLInputElement>('.ytwl-search-field input').form;
    const channelForm = find<HTMLInputElement>('.ytwl-search-channel-input').form;
    expect(videoForm).not.toBe(channelForm);

    for (const form of [videoForm, channelForm]) {
      expect(form?.getAttribute('action')).toBe('/search');
      expect(form?.autocomplete).toBe('off');
      expect(form?.dispatchEvent(new Event('submit', { cancelable: true }))).toBe(false);
    }
    expect(callbacks.changed).not.toHaveBeenCalled();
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

  it('searches a stable list of channel counts and keeps selection, scroll, and focus in the picker', () => {
    const video = (id: string, authorId: string, authorName: string) => ({ id, title: id, thumbnailUrl: '', authorId, authorName });
    mount({ channelVideos: [video('a', 'one', 'Zeta'), video('b', 'one', 'Zeta'), video('c', 'two', 'Alpha')] });
    const trigger = find<HTMLButtonElement>('.ytwl-search-channel');
    const triggerLabel = find<HTMLElement>('.ytwl-search-channel-label');
    const triggerCount = find<HTMLElement>('.ytwl-search-channel-badge');
    const menu = find<HTMLElement>('.ytwl-search-channel-menu');
    const input = find<HTMLInputElement>('.ytwl-search-channel-input');
    const list = find<HTMLElement>('.ytwl-search-channel-list');
    trigger.click();
    expect(document.activeElement).toBe(input);
    const [first, second] = list.querySelectorAll('label');
    expect([first.textContent, second.textContent]).toEqual(['Zeta2', 'Alpha1']);

    input.value = 'ALP';
    input.dispatchEvent(new Event('input'));
    expect(first.hidden).toBe(true);
    expect(second.hidden).toBe(false);
    expect(callbacks.changed).not.toHaveBeenCalled();

    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    const checkbox = second.querySelector('input')!;
    expect(document.activeElement).toBe(checkbox);
    list.scrollTop = 12;
    const enter = { bubbles: true, cancelable: true, key: 'Enter' };
    checkbox.dispatchEvent(new KeyboardEvent('keydown', enter));
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, channelKeys: ['id:two'] });
    expect(triggerLabel.textContent).toBe('Channels');
    expect(triggerCount.textContent).toBe('1');
    expect(trigger.getAttribute('aria-label')).toBe('Channels: Alpha');
    expect(menu.hidden).toBe(false);
    expect(second.querySelector('input')).toBe(checkbox);
    expect(list.scrollTop).toBe(12);
    expect(document.activeElement).toBe(checkbox);
    expect(input.value).toBe('ALP');
    checkbox.dispatchEvent(new KeyboardEvent('keydown', { ...enter, repeat: true }));
    expect(callbacks.changed).toHaveBeenCalledTimes(1);
    checkbox.dispatchEvent(new KeyboardEvent('keydown', enter));
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    checkbox.dispatchEvent(new KeyboardEvent('keydown', enter));

    checkbox.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    expect(input.value).toBe('');
    first.querySelector('input')!.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, channelKeys: ['id:two', 'id:one'] });
    find<HTMLButtonElement>('.ytwl-search-channel-clear').click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(triggerCount.hidden).toBe(true);
    expect(menu.hidden).toBe(false);
    expect(document.activeElement).toBe(input);
    find<HTMLInputElement>('.ytwl-search-field input').focus();
    expect(menu.hidden).toBe(true);
  });

  it('counts and orders channels by the current text, duration and progress filters', () => {
    const video = (title: string, authorName: string, durationText: string, percentDurationWatched = 0) => ({
      id: title, title, authorName, durationText, percentDurationWatched, thumbnailUrl: '',
    });
    const settings = pickPanelFeedSettings(DEFAULT_SETTINGS);
    const query = { ...DEFAULT_ROW_SEARCH_QUERY, text: 'Rust', channelKeys: ['name:Alpha'], order: 'reverse' } as const;
    mount({
      channelVideos: [
        video('Rust tools', 'Alpha', '6:00'),
        video('Rust systems', 'Alpha', '40:00', 10),
        video('Gardening', 'Alpha', '4:00', 20),
        video('Rust intro', 'Zeta', '5:00', 30),
        video('Testing Rust', 'Zeta', '7:00', 70),
      ],
    });
    const trigger = find<HTMLButtonElement>('.ytwl-search-channel');
    const input = find<HTMLInputElement>('.ytwl-search-field input');
    const options = () => Array.from(root.querySelectorAll('.ytwl-search-channel-option'), label => label.textContent);
    trigger.click();
    expect(options()).toEqual(['Alpha3', 'Zeta2']);
    panel.closeMenu();
    input.value = 'Rust';
    input.dispatchEvent(new Event('input'));
    trigger.click();
    expect(options()).toEqual(['Alpha2', 'Zeta2']);

    panel.restoreQuery({ ...query, durationRange: { minMinutes: 0, maxMinutes: 10 } }, settings);
    expect(options()).toEqual(['Zeta2', 'Alpha1']);
    const alpha = find<HTMLInputElement>('input[value="name:Alpha"]');
    expect(alpha.checked).toBe(true);
    alpha.focus();
    panel.restoreQuery({ ...query, durationRange: { minMinutes: 0, maxMinutes: 10 }, inProgress: true }, settings);
    expect(options()).toEqual(['Zeta2', 'Alpha0']);
    const updatedAlpha = find<HTMLInputElement>('input[value="name:Alpha"]');
    expect(document.activeElement).toBe(updatedAlpha);
    expect(updatedAlpha.checked).toBe(true);
    updatedAlpha.click();
    expect(callbacks.changed).toHaveBeenLastCalledWith(expect.objectContaining({ channelKeys: [] }));
    expect(options()).toEqual(['Zeta2', 'Alpha0']);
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
    const sort = find<HTMLButtonElement>('.ytwl-search-order-trigger');
    const menu = find<HTMLElement>('.ytwl-search-order-menu');
    expect(find<HTMLButtonElement>('.ytwl-search-in-progress').hidden).toBe(true);
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect([...menu.querySelectorAll('.ytwl-search-order-options > button')].map(control => control.textContent)).toEqual([
      'Playlist order', 'Reverse order', 'Shortest first', 'Longest first',
    ]);
    const playlistOrder = [...menu.querySelectorAll('button')].find(control => control.textContent === 'Playlist order')!;
    expect(playlistOrder.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('false');
    expect(sort.title).toBe('Playlist order');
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

  it('deactivates Playlist order while text search auto-ranks and lets users toggle strict playlist order', () => {
    mount();
    const input = find<HTMLInputElement>('input[type="search"]');
    const sort = find<HTMLButtonElement>('.ytwl-search-order-trigger');
    const menu = find<HTMLElement>('.ytwl-search-order-menu');
    const playlistOrder = [...menu.querySelectorAll('button')].find(control => control.textContent === 'Playlist order');
    if (!playlistOrder) throw new Error('Missing Playlist order option');
    const clear = find<HTMLButtonElement>('.ytwl-search-clear');
    const selectPlaylistOrder = (): void => {
      sort.click();
      expect(menu.hidden).toBe(false);
      playlistOrder.focus();
      expect(document.activeElement).toBe(playlistOrder);
      playlistOrder.click();
      expect(menu.hidden).toBe(true);
      expect(document.activeElement).toBe(sort);
    };

    // Selecting Playlist order with an empty search keeps the default query.
    selectPlaylistOrder();
    expect(playlistOrder.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('false');
    expect(sort.title).toBe('Playlist order');
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);

    // Typing text switches to relevance ranking.
    input.value = 'BB';
    input.dispatchEvent(new Event('input'));
    expect(playlistOrder.getAttribute('aria-pressed')).toBe('false');
    expect(sort.dataset.active).toBe('false');
    expect(sort.textContent).toBe('Sort');
    expect(sort.title).toBe('Best match');
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'BB' });

    // Selecting Playlist order activates strict playlist order.
    selectPlaylistOrder();
    expect(playlistOrder.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('true');
    expect(sort.textContent).toBe('Playlist');
    expect(sort.title).toBe('Playlist order');
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'BB', order: 'playlist' });

    // Selecting Playlist order again restores relevance ranking and retains the search text.
    selectPlaylistOrder();
    expect(playlistOrder.getAttribute('aria-pressed')).toBe('false');
    expect(sort.dataset.active).toBe('false');
    expect(sort.textContent).toBe('Sort');
    expect(sort.title).toBe('Best match');
    expect(callbacks.changed).toHaveBeenLastCalledWith({ ...DEFAULT_ROW_SEARCH_QUERY, text: 'BB', order: 'relevance' });

    // Clearing the search resets the order to the default.
    selectPlaylistOrder();
    clear.click();
    expect(playlistOrder.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('false');
    expect(sort.title).toBe('Playlist order');
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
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
    const sort = find<HTMLButtonElement>('.ytwl-search-order-trigger');
    const menu = find<HTMLElement>('.ytwl-search-order-menu');

    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(sort.dataset.active).toBe('false');
    expect([...menu.querySelectorAll('.ytwl-search-order-options > button')]
      .every(control => control.getAttribute('aria-pressed') === 'false')).toBe(true);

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
      DEFAULT_ROW_SEARCH_QUERY,
    );

    // Clicking Shuffle again restores Playlist order cleanly
    shuffle.click();
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(callbacks.settingsChanged).toHaveBeenLastCalledWith(
      { ...pickPanelFeedSettings(DEFAULT_SETTINGS), videoOrder: 'default' },
      DEFAULT_ROW_SEARCH_QUERY,
    );
  });

  it('keeps Channels immediately before Shuffle in toolbar order', () => {
    mount();
    const channelHost = find('.ytwl-search-channel-host');
    expect(channelHost.previousElementSibling).toBe(find('.ytwl-search-order-host'));
    expect(channelHost.nextElementSibling).toBe(find('.ytwl-search-settings'));
  });

  it('uses the same filter state for actions in the overflow menu and restores focus', () => {
    mount();
    panel.resize(310);
    const orderTrigger = find<HTMLButtonElement>('.ytwl-search-order-trigger');
    const orderMenu = find<HTMLElement>('.ytwl-search-order-menu');
    const duration = find<HTMLButtonElement>('.ytwl-search-overflow-duration');
    const durationMenu = find<HTMLElement>('.ytwl-search-duration-menu');
    const shuffle = find<HTMLButtonElement>('.ytwl-search-overflow-shuffle');
    const reset = find<HTMLButtonElement>('.ytwl-search-overflow-reset');
    const inProgress = find<HTMLButtonElement>('.ytwl-search-overflow-in-progress');

    orderTrigger.click();
    duration.click();
    expect(orderTrigger.getAttribute('aria-controls')).toBe(durationMenu.id);
    expect(orderTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(durationMenu);
    find<HTMLButtonElement>('.ytwl-duration-popover-chip').click();
    expect(durationMenu.hidden).toBe(true);
    expect(document.activeElement).toBe(orderTrigger);
    expect(orderTrigger.getAttribute('aria-controls')).toBe(orderMenu.id);
    expect(find('.ytwl-search-duration').getAttribute('data-active')).toBe('true');

    orderTrigger.click();
    shuffle.click();
    expect(find('.ytwl-search-shuffle').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(orderTrigger);
    orderTrigger.click();
    inProgress.click();
    expect(find('.ytwl-search-in-progress').getAttribute('aria-pressed')).toBe('true');
    panel.resize(540);
    expect(document.activeElement).toBe(orderTrigger);
    orderTrigger.click();
    expect(orderMenu.getAttribute('aria-label')).toBe('Sort and controls');
    reset.click();
    expect(reset.hidden).toBe(true);
    expect(document.activeElement).toBe(find('.ytwl-search-field input'));
    expect(callbacks.changed).toHaveBeenLastCalledWith(DEFAULT_ROW_SEARCH_QUERY);
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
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
