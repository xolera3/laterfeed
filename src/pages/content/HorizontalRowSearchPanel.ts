import styleText from './horizontalRowSearch.css?inline';
import {
  DEFAULT_ROW_SEARCH_QUERY,
  collectChannelOptions,
  hasActiveRowQuery,
  type DurationRange,
  type PanelFeedSettings,
  type RowSearchQuery,
  type RowSortOrder,
} from './horizontalRowSearch';
import {
  DurationRangeControl,
  createClockIcon,
  createSmallClearIcon,
  describeDurationRange,
  durationRangesEqual,
  formatDurationRange,
  type DurationChangeMeta,
} from './DurationRangeControl';
import { ChannelPicker } from './ChannelPicker';
import { createLocalSearchForm } from './localSearchForm';
import type { CachedVideo } from '../../shared/types';

const COUNT_ANNOUNCEMENT_DELAY_MS = 220;
const NUMBER_FORMAT = new Intl.NumberFormat('en');
const MENU_GAP = 6;
const MENU_VIEWPORT_GUTTER = 8;

const ORDER_GROUPS: ReadonlyArray<ReadonlyArray<{
  readonly value: RowSortOrder;
  readonly label: string;
  readonly chipLabel: string;
}>> = [
  [
    { value: 'playlist', label: 'Playlist order', chipLabel: 'Playlist' },
    { value: 'reverse', label: 'Reverse order', chipLabel: 'Reverse' },
  ],
  [
    { value: 'shortest', label: 'Shortest first', chipLabel: 'Shortest' },
    { value: 'longest', label: 'Longest first', chipLabel: 'Longest' },
  ],
];

const ORDER_ITEMS = ORDER_GROUPS.flat();

type MenuKind = 'channel' | 'duration' | 'order';
type OpenMenu = { kind: MenuKind; trigger: HTMLButtonElement };

export interface SearchPanelOptions {
  visible: boolean;
  settings: PanelFeedSettings;
  channelVideos: readonly CachedVideo[];
  hasInProgress?: boolean;
  query?: RowSearchQuery;
}

let nextPanelId = 0;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function button(className: string, label: string): HTMLButtonElement {
  const control = element('button', className);
  control.type = 'button';
  control.textContent = label;
  return control;
}

function svgIcon(className: string, viewBox: string, strokeWidth: string): SVGSVGElement {
  const glyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  glyph.setAttribute('class', `ytwl-search-icon ${className}`);
  glyph.setAttribute('aria-hidden', 'true');
  glyph.setAttribute('viewBox', viewBox);
  glyph.setAttribute('fill', 'none');
  glyph.setAttribute('stroke', 'currentColor');
  glyph.setAttribute('stroke-width', strokeWidth);
  glyph.setAttribute('stroke-linecap', 'round');
  glyph.setAttribute('stroke-linejoin', 'round');
  return glyph;
}

function searchIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const glyph = svgIcon('ytwl-search-icon-loupe', '0 0 16 16', '1.25');
  const ring = document.createElementNS(namespace, 'circle');
  ring.setAttribute('cx', '6.75');
  ring.setAttribute('cy', '6.75');
  ring.setAttribute('r', '5.25');
  const handle = document.createElementNS(namespace, 'path');
  handle.setAttribute('d', 'M10.5 10.5l4 4');
  glyph.append(ring, handle);
  return glyph;
}

function clearIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const glyph = svgIcon('ytwl-search-icon-clear', '0 0 14 14', '1.5');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', 'M3.5 3.5l7 7M10.5 3.5l-7 7');
  glyph.append(path);
  return glyph;
}

function chevronIcon(direction: 'up' | 'down'): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const glyph = svgIcon(`ytwl-search-icon-${direction}`, '0 0 16 16', '1.6');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', direction === 'down' ? 'M4 6l4 4 4-4' : 'M4 10l4-4 4 4');
  glyph.append(path);
  return glyph;
}

function toolbarIcon(className: string, pathData: string): SVGSVGElement {
  const glyph = svgIcon(className, '0 0 16 16', '1.4');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', pathData);
  glyph.append(path);
  return glyph;
}

function shuffleIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const glyph = svgIcon('ytwl-search-icon-shuffle', '0 0 16 16', '1.4');
  for (const d of [
    'M2 4.5h2.2l7.6 7H14',
    'M11.8 9.3L14 11.5l-2.2 2.2',
    'M2 11.5h2.2l2.6-2.4m2.4-2.2l2.6-2.4H14',
    'M11.8 2.3L14 4.5l-2.2 2.2',
  ]) {
    const path = document.createElementNS(namespace, 'path');
    path.setAttribute('d', d);
    glyph.append(path);
  }
  return glyph;
}

/** Search controls share the mounted row's lifetime and sit before its scroll viewport. */
export class HorizontalRowSearchPanel {
  readonly trigger = button('ytwl-search-trigger', '');
  private readonly shell = element('div', 'ytwl-search-shell');
  private readonly toolbar = element('div', 'ytwl-search-toolbar');
  private readonly style = document.createElement('style');
  private readonly input = document.createElement('input');
  private readonly clearSearch = button('ytwl-search-clear', '');
  private readonly hide = button('ytwl-search-hide', '');
  private readonly channel = button('ytwl-search-chip ytwl-search-channel', '');
  private readonly channelPicker: ChannelPicker;
  private readonly durationChipGroup = element('div', 'ytwl-search-duration-chip-group');
  private readonly duration = button('ytwl-search-chip ytwl-search-duration', '');
  private readonly durationLabel = element('span', 'ytwl-search-duration-label');
  private readonly durationClear = button('ytwl-search-duration-clear', '');
  private readonly durationControl: DurationRangeControl;
  private readonly inProgressButton = button('ytwl-search-chip ytwl-search-in-progress', 'In progress');
  private readonly overflowInProgress = button('ytwl-search-option ytwl-search-overflow-in-progress', 'In progress');
  private readonly overflowDuration = button('ytwl-search-option ytwl-search-overflow-duration', 'Duration…');
  private readonly overflowChannel = button('ytwl-search-option ytwl-search-overflow-channel', 'Channels…');
  private readonly overflowShuffle = button('ytwl-search-option ytwl-search-overflow-shuffle', 'Shuffle');
  private readonly overflowReset = button('ytwl-search-option ytwl-search-overflow-reset', 'Reset search and filters');
  private readonly orderTrigger = button('ytwl-search-chip ytwl-search-order-trigger', '');
  private readonly sortLabel = element('span', 'ytwl-search-sort-label');
  private readonly shuffle = button('ytwl-search-chip ytwl-search-shuffle', '');
  private readonly shuffleLabel = element('span', 'ytwl-search-shuffle-label');
  private readonly sortStatus = element('span', 'ytwl-search-sr-only');
  private readonly durationMenu = element('div', 'ytwl-search-menu ytwl-search-duration-menu');
  private readonly orderMenu = element('div', 'ytwl-search-menu ytwl-search-order-menu');
  private readonly visibleCount = element('span', 'ytwl-search-count');
  private readonly resetInline = button('ytwl-search-clear-all', 'Reset');
  private readonly status = element('span', 'ytwl-search-sr-only');
  private readonly empty = element('div', 'ytwl-search-empty');
  private readonly abort = new AbortController();
  private readonly orderChoices: Array<{ value: RowSortOrder; control: HTMLButtonElement }> = [];
  private readonly menus: Record<MenuKind, HTMLElement>;
  private feedSettings: PanelFeedSettings;
  private readonly hasInProgress: boolean;
  private channelVideos: readonly CachedVideo[] = [];
  private channelCountQuery: RowSearchQuery | undefined;
  private activeMenu: OpenMenu | null = null;
  private durationRange: DurationRange | null = null;
  private inProgress = false;
  private order: RowSortOrder = DEFAULT_ROW_SEARCH_QUERY.order;
  private countTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    root: HTMLElement,
    carousel: HTMLElement,
    options: SearchPanelOptions,
    private readonly callbacks: {
      changed(query: RowSearchQuery): void;
      settingsChanged(settings: PanelFeedSettings, query: RowSearchQuery): void;
      opened(open: boolean, query: RowSearchQuery): void;
    },
  ) {
    this.feedSettings = { ...options.settings };
    this.hasInProgress = options.hasInProgress ?? true;
    const id = `ytwl-row-search-${++nextPanelId}`;
    const signal = this.abort.signal;
    this.style.textContent = styleText;
    this.trigger.lang = this.shell.lang = this.empty.lang = 'en';
    this.toolbar.id = id;
    this.toolbar.setAttribute('role', 'search');
    this.toolbar.setAttribute('aria-label', 'Saved videos');
    this.trigger.setAttribute('aria-controls', id);
    this.trigger.setAttribute('aria-label', 'Show saved video controls');
    this.trigger.title = 'Show saved video controls';
    this.trigger.append(chevronIcon('down'));

    const search = element('label', 'ytwl-search-field');
    this.input.type = 'search';
    this.input.placeholder = 'Search saved videos';
    this.input.setAttribute('aria-label', 'Search by video title or channel');
    this.input.autocomplete = 'off';
    this.clearSearch.append(clearIcon());
    this.clearSearch.hidden = true;
    this.clearSearch.setAttribute('aria-label', 'Clear search');
    this.clearSearch.title = 'Clear search';
    this.clearSearch.addEventListener('click', () => {
      if (!this.input.value) return;
      this.input.value = '';
      this.notifyChanged();
      this.input.focus({ preventScroll: true });
    }, { signal });
    search.append(searchIcon(), this.input, this.clearSearch);

    const channelLabel = element('span', 'ytwl-search-channel-label');
    channelLabel.textContent = 'Channels';
    this.channel.title = 'Channels';
    const channelCount = element('span', 'ytwl-search-channel-badge');
    channelCount.setAttribute('aria-hidden', 'true');
    const channelIcon = toolbarIcon(
      'ytwl-search-icon-channel',
      'M5 2.5h8a1 1 0 0 1 1 1v6.5M3 5.5h8a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1ZM4 8h6m-6 3h3',
    );
    this.channel.append(channelIcon, channelLabel, channelCount, chevronIcon('down'));
    this.channelPicker = new ChannelPicker(`${id}-channel`, this.channel, channelCount, searchIcon(), signal, () => this.notifyChanged());
    this.menus = { channel: this.channelPicker.menu, duration: this.durationMenu, order: this.orderMenu };
    for (const menu of Object.values(this.menus)) {
      menu.hidden = true;
      menu.popover = 'manual';
    }
    this.setChannelVideos(options.channelVideos);
    this.overflowChannel.setAttribute('aria-controls', this.channelPicker.menu.id);
    this.overflowChannel.addEventListener('click', () => {
      if (this.activeMenu?.kind === 'order') {
        this.setMenu({ kind: 'channel', trigger: this.orderTrigger });
      }
    }, { signal });
    const channelHost = element('div', 'ytwl-search-menu-host ytwl-search-channel-host');
    channelHost.append(this.channel, this.channelPicker.menu);
    channelHost.addEventListener('focusout', event => {
      if (this.activeMenu?.kind === 'channel' && event.relatedTarget instanceof Node && !channelHost.contains(event.relatedTarget)) {
        this.closeMenu();
      }
    }, { signal });

    this.durationControl = new DurationRangeControl({
      signal,
      onChange: (range, meta) => this.setDurationRange(range, meta),
      onToggleMenu: trigger => this.toggleMenu('duration', trigger),
    });

    const inlineDurationHost = element('div', 'ytwl-search-duration-inline');
    inlineDurationHost.append(this.durationControl.inlineElement);

    this.duration.append(createClockIcon(), this.durationLabel, chevronIcon('down'));
    this.durationClear.append(createSmallClearIcon());
    this.durationClear.hidden = true;
    this.durationClear.addEventListener('click', () => {
      if (!this.durationRange) return;
      this.setDurationRange(null, { closeMenu: true });
      this.duration.focus({ preventScroll: true });
    }, { signal });
    this.durationChipGroup.append(this.duration, this.durationClear);

    this.durationMenu.id = `${id}-duration`;
    this.durationMenu.tabIndex = -1;
    this.durationMenu.setAttribute('role', 'group');
    this.durationMenu.setAttribute('aria-label', 'Duration');
    this.durationMenu.append(this.durationControl.popoverElement);
    this.durationControl.moreTrigger.setAttribute('aria-controls', this.durationMenu.id);

    const durationHost = element('div', 'ytwl-search-menu-host ytwl-search-duration-host');
    durationHost.append(inlineDurationHost, this.durationChipGroup, this.durationMenu);

    this.inProgressButton.hidden = !this.hasInProgress;
    this.inProgressButton.title = 'Show started videos';
    this.inProgressButton.addEventListener('click', () => {
      this.inProgress = !this.inProgress;
      this.notifyChanged();
    }, { signal });

    const orderHost = element('div', 'ytwl-search-menu-host ytwl-search-order-host');
    this.sortLabel.textContent = 'Sort';
    const sortIcon = toolbarIcon('ytwl-search-icon-sort', 'M2 4h6M2 8h4.5M2 12h3M12 3v10m-2.5-2.5 2.5 2.5 2.5-2.5');
    const moreIcon = toolbarIcon('ytwl-search-icon-more', 'M2 3.5h12M9 2v3M2 8h12M5 6.5v3M2 12.5h12M10 11v3');
    this.orderTrigger.append(sortIcon, this.sortLabel, chevronIcon('down'), moreIcon);
    this.sortStatus.id = `${id}-order-status`;
    this.orderTrigger.setAttribute('aria-describedby', this.sortStatus.id);
    this.orderMenu.id = `${id}-order`;
    this.orderMenu.setAttribute('role', 'group');
    this.orderMenu.setAttribute('aria-label', 'Sort');
    const orderOptions = element('div', 'ytwl-search-order-options');
    const overflowFilters = element('div', 'ytwl-search-overflow-filters');
    overflowFilters.append(this.overflowDuration);
    if (this.hasInProgress) {
      this.overflowInProgress.addEventListener('click', () => {
        this.inProgress = !this.inProgress;
        this.closeMenu(true);
        this.notifyChanged();
      }, { signal });
      overflowFilters.append(this.overflowInProgress);
    }
    overflowFilters.append(this.overflowChannel);
    this.overflowDuration.addEventListener('click', () => {
      this.setMenu({ kind: 'duration', trigger: this.orderTrigger });
      this.durationMenu.focus({ preventScroll: true });
    }, { signal });
    this.overflowReset.addEventListener('click', () => {
      this.closeMenu();
      this.reset();
    }, { signal });
    orderOptions.append(overflowFilters);
    for (let groupIndex = 0; groupIndex < ORDER_GROUPS.length; groupIndex++) {
      const group = ORDER_GROUPS[groupIndex];
      if (groupIndex > 0) {
        const divider = element('div', 'ytwl-search-order-divider');
        divider.setAttribute('role', 'separator');
        orderOptions.append(divider);
      }
      for (const item of group) {
        const control = button('ytwl-search-option', item.label);
        this.orderChoices.push({ value: item.value, control });
        control.addEventListener('click', () => {
          this.selectOrder(item.value);
        }, { signal });
        orderOptions.append(control);
      }
    }
    const overflowActions = element('div', 'ytwl-search-overflow-actions');
    overflowActions.append(this.overflowShuffle, this.overflowReset);
    orderOptions.append(overflowActions);
    this.orderMenu.append(orderOptions);
    orderHost.append(this.orderTrigger, this.sortStatus, this.orderMenu);

    const settingsGroup = element('div', 'ytwl-search-settings');
    settingsGroup.setAttribute('role', 'group');
    settingsGroup.setAttribute('aria-label', 'Feed settings');
    this.shuffleLabel.textContent = 'Shuffle';
    this.shuffle.append(shuffleIcon(), this.shuffleLabel);
    this.shuffle.setAttribute('aria-label', 'Shuffle saved videos');
    this.shuffle.title = 'Shuffle saved videos';
    const toggleShuffle = (): void => {
      this.updateFeedSettings(
        { videoOrder: this.feedSettings.videoOrder === 'shuffle' ? 'default' : 'shuffle' },
        { resetOrder: true },
      );
    };
    this.shuffle.addEventListener('click', toggleShuffle, { signal });
    this.overflowShuffle.addEventListener('click', () => {
      this.closeMenu(true);
      toggleShuffle();
    }, { signal });
    settingsGroup.append(this.shuffle);

    this.visibleCount.setAttribute('aria-hidden', 'true');
    this.resetInline.hidden = true;
    this.resetInline.setAttribute('aria-label', 'Reset search and filters');
    this.resetInline.title = 'Reset search and filters';
    this.resetInline.addEventListener('click', () => this.reset(), { signal });
    this.status.setAttribute('role', 'status');
    this.hide.setAttribute('aria-label', 'Hide saved video controls');
    this.hide.title = 'Hide saved video controls';
    this.hide.append(chevronIcon('up'));
    this.toolbar.append(
      createLocalSearchForm(search, signal), durationHost, this.inProgressButton, orderHost, channelHost, settingsGroup,
      this.visibleCount, this.resetInline, this.status, this.hide,
    );
    const clip = element('div', 'ytwl-search-clip');
    clip.append(this.toolbar);
    this.shell.append(clip);

    const emptyText = document.createElement('span');
    emptyText.textContent = 'No matching videos';
    const reset = button('ytwl-search-reset', 'Clear search and filters');
    this.empty.append(emptyText, reset);
    this.empty.hidden = true;
    carousel.append(this.empty);
    root.prepend(this.style, this.trigger, this.shell);

    this.bindMenu('channel', this.channel, this.channelPicker.menu);
    this.bindMenu('duration', this.duration, this.durationMenu);
    this.bindMenu('order', this.orderTrigger, this.orderMenu);
    this.setMenu(null);
    this.restoreQuery(options.query ?? DEFAULT_ROW_SEARCH_QUERY, options.settings);
    this.renderVisibility(options.visible);
    const syncTriggerTopEdge = (): void => {
      this.trigger.dataset.atTop = String(window.scrollY <= 1);
    };
    syncTriggerTopEdge();
    window.addEventListener('scroll', syncTriggerTopEdge, { passive: true, signal });
    this.trigger.addEventListener('click', event => {
      this.setOpen(true, event.detail === 0);
    }, { signal });
    this.hide.addEventListener('click', () => this.setOpen(false), { signal });
    this.input.addEventListener('input', () => this.notifyChanged(), { signal });
    reset.addEventListener('click', () => this.reset(), { signal });
    this.toolbar.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (this.activeMenu) {
        event.preventDefault();
        event.stopPropagation();
        this.closeMenu(true);
        return;
      }
      if (document.activeElement === this.input && this.input.value) {
        event.preventDefault();
        event.stopPropagation();
        this.input.value = '';
        this.notifyChanged();
      }
    }, { signal });
  }

  get visible(): boolean {
    return !this.toolbar.inert;
  }

  setCount(matches: number, total: number, showCount: boolean): void {
    if (this.status.classList.replace('ytwl-search-error', 'ytwl-search-sr-only')) this.status.textContent = '';
    const count = matches === 0 ? 'No matching videos' : `${NUMBER_FORMAT.format(matches)} of ${NUMBER_FORMAT.format(total)} videos`;
    // The full count remains available to assistive technology even at narrow widths.
    this.visibleCount.textContent = showCount && matches > 0
      ? `${NUMBER_FORMAT.format(matches)} ${matches === 1 ? 'result' : 'results'}` : '';
    this.empty.hidden = !this.visible || matches > 0;
    clearTimeout(this.countTimer);
    if (!this.visible || !showCount || this.status.textContent === count) {
      if (!showCount) this.status.textContent = '';
      return;
    }
    this.countTimer = setTimeout(() => { this.status.textContent = count; }, COUNT_ANNOUNCEMENT_DELAY_MS);
  }

  restoreQuery(query: RowSearchQuery, settings: PanelFeedSettings): void {
    this.feedSettings = { ...settings };
    this.input.value = query.text;
    this.channelPicker.setSelection(query.channelKeys);
    this.durationRange = query.durationRange;
    this.durationControl.setRange(this.durationRange);
    this.inProgress = query.inProgress;
    this.order = query.order;
    if (this.activeMenu?.kind === 'channel') this.refreshChannelOptions(query);
    this.renderSelection();
  }

  setChannelVideos(videos: readonly CachedVideo[]): void {
    this.channelVideos = videos;
    this.channelCountQuery = undefined;
    this.refreshChannelOptions(this.currentQuery());
  }

  private refreshChannelOptions(query: RowSearchQuery): void {
    const previous = this.channelCountQuery;
    if (previous && previous.text === query.text && previous.inProgress === query.inProgress
      && durationRangesEqual(previous.durationRange, query.durationRange)) return;
    this.channelCountQuery = query;
    this.channelPicker.setOptions(collectChannelOptions(this.channelVideos, query));
    this.overflowChannel.disabled = this.channel.disabled;
    if (this.activeMenu?.kind === 'channel' && !this.channelPicker.menu.hidden) this.positionMenu();
  }

  showReloadError(): void {
    if (!this.visible) {
      this.renderVisibility(true);
      this.input.focus({ preventScroll: true });
    }
    clearTimeout(this.countTimer);
    this.status.classList.replace('ytwl-search-sr-only', 'ytwl-search-error');
    this.status.textContent = 'Could not update saved videos. Try clearing the search.';
  }

  closeMenu(restoreFocus = false): void {
    const trigger = this.activeMenu?.trigger;
    if (!trigger) return;
    this.setMenu(null);
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  resize(width: number): void {
    if (this.activeMenu?.kind === 'channel') {
      // Keep the picker open and restore focus to the trigger visible at the new width.
      const trigger = width > 585 ? this.channel : this.orderTrigger;
      this.setMenu({ kind: 'channel', trigger });
    } else {
      this.closeMenu();
    }
    this.input.placeholder = width <= 850 ? 'Search' : 'Search saved videos';
    // Match the container breakpoint where Reset first joins the Sort menu.
    this.orderTrigger.setAttribute('aria-label', width <= 830 ? 'Sort and controls' : 'Sort');
  }

  dispose(): void {
    this.closeMenu();
    this.abort.abort();
    clearTimeout(this.countTimer);
    this.style.remove();
    this.trigger.remove();
    this.shell.remove();
    this.empty.remove();
  }

  private setDurationRange(range: DurationRange | null, meta: DurationChangeMeta): void {
    const changed = !durationRangesEqual(this.durationRange, range);
    this.durationRange = range ? { ...range } : null;
    this.durationControl.setRange(this.durationRange);
    if (meta.closeMenu && this.activeMenu?.kind === 'duration') {
      this.closeMenu(true);
    }
    if (changed) {
      this.notifyChanged();
    }
  }

  private toggleMenu(kind: MenuKind, trigger: HTMLButtonElement): void {
    this.setMenu(this.activeMenu?.kind === kind ? null : { kind, trigger });
  }

  private selectOrder(value: RowSortOrder): void {
    const wasShuffled = this.feedSettings.videoOrder === 'shuffle';
    if (value === 'playlist') {
      const hasText = Boolean(this.input.value.trim());
      this.order = !hasText || (!wasShuffled && this.order === 'playlist') ? DEFAULT_ROW_SEARCH_QUERY.order : 'playlist';
    } else {
      this.order = value;
    }
    this.closeMenu(true);
    if (wasShuffled) {
      this.updateFeedSettings({ videoOrder: 'default' });
      return;
    }
    this.notifyChanged();
  }

  private bindMenu(kind: MenuKind, trigger: HTMLButtonElement, menu: HTMLElement): void {
    const signal = this.abort.signal;
    trigger.setAttribute('aria-controls', menu.id);
    trigger.addEventListener('click', () => this.toggleMenu(kind, trigger), { signal });
  }

  private readonly closeOnOutsidePointer = (event: PointerEvent): void => {
    if (!this.activeMenu || !(event.target instanceof Node)) return;
    const target = event.target;
    if (!this.activeMenu.trigger.contains(target)
      && !this.durationControl.moreTrigger.contains(target)
      && !this.duration.contains(target)
      && !this.channelPicker.menu.contains(target)
      && !this.durationMenu.contains(target)
      && !this.orderMenu.contains(target)) {
      this.closeMenu();
    }
  };

  private setMenu(menu: OpenMenu | null): void {
    const previous = this.activeMenu;
    this.activeMenu = menu;
    const kind = menu?.kind;
    const trigger = menu?.trigger;
    if (previous && previous.kind !== kind) {
      const closed = this.menus[previous.kind];
      if (closed.matches(':popover-open')) closed.hidePopover();
      closed.hidden = true;
    }
    this.durationControl.setMenuOpen(kind === 'duration');
    if (kind === 'order') {
      const label = this.orderTrigger.getAttribute('aria-label');
      this.orderMenu.setAttribute('aria-label', label ?? 'Sort');
    }
    this.channel.setAttribute('aria-expanded', String(trigger === this.channel));
    this.duration.setAttribute('aria-expanded', String(kind === 'duration'));
    const orderExpanded = trigger === this.orderTrigger;
    this.orderTrigger.setAttribute('aria-expanded', String(orderExpanded));
    this.orderTrigger.setAttribute('aria-controls', (orderExpanded && kind ? this.menus[kind] : this.orderMenu).id);

    if (!kind) {
      document.removeEventListener('pointerdown', this.closeOnOutsidePointer, true);
      window.removeEventListener('scroll', this.onMenuScroll, true);
      window.removeEventListener('resize', this.positionMenu);
      return;
    }

    const opened = this.menus[kind];
    const opening = opened.hidden;
    if (opening) {
      if (kind === 'channel') this.refreshChannelOptions(this.currentQuery());
      opened.hidden = false;
      if (opened.isConnected) opened.showPopover?.();
    }
    if (kind === 'channel' && opening) this.channelPicker.focusOnOpen();
    const signal = this.abort.signal;
    document.addEventListener('pointerdown', this.closeOnOutsidePointer, { capture: true, signal });
    window.addEventListener('scroll', this.onMenuScroll, { capture: true, passive: true, signal });
    window.addEventListener('resize', this.positionMenu, { signal });
    this.positionMenu();
  }

  private readonly onMenuScroll = (event: Event): void => {
    if (this.activeMenu && event.target instanceof Node && this.menus[this.activeMenu.kind].contains(event.target)) return;
    this.positionMenu();
  };

  private readonly positionMenu = (): void => {
    if (!this.activeMenu) return;
    const { kind, trigger } = this.activeMenu;
    const menu = this.menus[kind];
    if (!menu.matches(':popover-open')) return;

    const anchor = trigger.getBoundingClientRect();
    const toolbar = this.toolbar.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    if (anchor.bottom <= 0 || anchor.top >= viewportHeight) {
      this.closeMenu();
      return;
    }
    const width = menu.getBoundingClientRect().width;
    const rtl = getComputedStyle(this.toolbar).direction === 'rtl';
    const alignStart = kind === 'duration' && trigger !== this.orderTrigger;
    const start = alignStart === rtl ? anchor.right - width : anchor.left;
    const minLeft = Math.max(0, toolbar.left);
    const maxLeft = Math.min(viewportWidth, toolbar.right) - width;
    const below = viewportHeight - anchor.bottom - MENU_GAP;
    const above = anchor.top - MENU_GAP;
    const height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
    const openAbove = height + MENU_VIEWPORT_GUTTER > below && above > below;
    menu.style.setProperty('--ytwl-menu-left', `${Math.max(minLeft, Math.min(start, maxLeft))}px`);
    menu.style.setProperty('--ytwl-menu-top', openAbove ? 'auto' : `${anchor.bottom + MENU_GAP}px`);
    menu.style.setProperty('--ytwl-menu-bottom', openAbove ? `${viewportHeight - above}px` : 'auto');
    menu.style.setProperty('--ytwl-menu-max-height', `${Math.max(0, (openAbove ? above : below) - MENU_VIEWPORT_GUTTER)}px`);
  };

  private currentQuery(): RowSearchQuery {
    return {
      text: this.input.value,
      channelKeys: this.channelPicker.selection,
      durationRange: this.durationRange ? { ...this.durationRange } : null,
      inProgress: this.inProgress,
      order: this.order,
    };
  }

  private notifyChanged(): void {
    if (!this.input.value.trim() && this.order === 'playlist') {
      this.order = DEFAULT_ROW_SEARCH_QUERY.order;
    }
    const query = this.currentQuery();
    if (this.activeMenu?.kind === 'channel') this.refreshChannelOptions(query);
    this.renderSelection();
    this.callbacks.changed(query);
  }

  private updateFeedSettings(patch: Partial<PanelFeedSettings>, options: { resetOrder?: boolean } = {}): void {
    this.closeMenu();
    this.feedSettings = { ...this.feedSettings, ...patch };
    if (options.resetOrder) this.order = DEFAULT_ROW_SEARCH_QUERY.order;
    this.renderSelection();
    this.callbacks.settingsChanged({ ...this.feedSettings }, this.currentQuery());
  }

  private renderSelection(): void {
    this.clearSearch.hidden = this.input.value.length === 0;

    const range = this.durationRange;
    const hasDuration = range !== null;
    const durationDescription = hasDuration ? describeDurationRange(range) : 'Duration';
    this.durationLabel.textContent = formatDurationRange(range, 'Duration');
    this.duration.title = durationDescription;
    this.duration.setAttribute('aria-label', durationDescription);
    this.duration.dataset.active = String(hasDuration);
    this.overflowDuration.textContent = formatDurationRange(range, 'Duration') + '…';
    this.overflowDuration.setAttribute('aria-label', hasDuration ? `Duration: ${durationDescription}` : 'Duration');
    this.durationChipGroup.dataset.active = String(hasDuration);
    this.durationClear.hidden = !hasDuration;
    if (hasDuration) {
      this.durationClear.setAttribute('aria-label', `Clear duration filter: ${durationDescription}`);
      this.durationClear.title = `Clear duration (${durationDescription})`;
    } else {
      this.durationClear.removeAttribute('aria-label');
      this.durationClear.removeAttribute('title');
    }

    this.inProgressButton.setAttribute('aria-pressed', String(this.inProgress));
    this.overflowInProgress.setAttribute('aria-pressed', String(this.inProgress));
    const channelCount = this.channelPicker.selection.length;
    this.overflowChannel.disabled = this.channel.disabled;
    this.overflowChannel.textContent = channelCount ? `Channels (${NUMBER_FORMAT.format(channelCount)})…` : 'Channels…';

    const hasText = Boolean(this.input.value.trim());
    const shuffled = this.feedSettings.videoOrder === 'shuffle';
    const isPlaylistActive = !shuffled && (this.order === 'playlist' || (this.order === 'relevance' && !hasText));
    const explicitSort = !shuffled && this.order !== DEFAULT_ROW_SEARCH_QUERY.order
      && !(this.order === 'playlist' && !hasText);
    for (const { control, value } of this.orderChoices) {
      const pressed = value === 'playlist' ? isPlaylistActive : (!shuffled && value === this.order);
      control.setAttribute('aria-pressed', String(pressed));
    }
    this.shuffle.setAttribute('aria-pressed', String(shuffled));
    this.overflowShuffle.setAttribute('aria-pressed', String(shuffled));

    const orderItem = ORDER_ITEMS.find(item => item.value === this.order);
    const orderStatusText = shuffled ? 'Shuffled'
      : this.order === 'relevance' ? (hasText ? 'Best match' : 'Playlist order')
        : (orderItem?.label ?? 'Playlist order');
    this.sortLabel.textContent = explicitSort ? (orderItem?.chipLabel ?? 'Sort') : 'Sort';
    this.sortStatus.textContent = orderStatusText;
    this.orderTrigger.title = orderStatusText;
    this.orderTrigger.dataset.active = String(explicitSort);
    this.toolbar.dataset.shuffled = String(shuffled);
    this.toolbar.dataset.channelFiltered = String(channelCount > 0);
    this.toolbar.dataset.inProgress = String(this.inProgress);
    this.toolbar.dataset.durationFiltered = String(hasDuration);

    this.resetInline.hidden = !hasActiveRowQuery(this.currentQuery());
    this.overflowReset.hidden = this.resetInline.hidden;
  }

  private reset(): void {
    this.input.value = DEFAULT_ROW_SEARCH_QUERY.text;
    this.channelPicker.setSelection(DEFAULT_ROW_SEARCH_QUERY.channelKeys);
    this.durationRange = null;
    this.durationControl.setRange(null);
    this.inProgress = DEFAULT_ROW_SEARCH_QUERY.inProgress;
    this.order = DEFAULT_ROW_SEARCH_QUERY.order;
    this.notifyChanged();
    this.input.focus({ preventScroll: true });
  }

  private renderVisibility(open: boolean): void {
    this.toolbar.inert = !open;
    this.shell.dataset.collapsed = String(!open);
    this.trigger.hidden = open;
    this.trigger.setAttribute('aria-expanded', String(open));
  }

  private setOpen(open: boolean, focusControl = false): void {
    if (this.visible === open) return;
    this.shell.dataset.animate = '';
    this.closeMenu();
    this.renderVisibility(open);
    if (open) {
      if (focusControl) this.hide.focus({ preventScroll: true });
    } else {
      this.durationControl.clearTransientState();
      clearTimeout(this.countTimer);
      this.visibleCount.textContent = '';
      this.status.textContent = '';
      this.status.classList.replace('ytwl-search-error', 'ytwl-search-sr-only');
      this.empty.hidden = true;
      this.trigger.focus({ preventScroll: true });
    }
    this.callbacks.opened(open, this.currentQuery());
  }
}
