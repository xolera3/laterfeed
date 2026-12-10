import styleText from './horizontalRowSearch.css?inline';
import { DEFAULT_ROW_SEARCH_QUERY, type PanelFeedSettings, type RowSearchQuery } from './horizontalRowSearch';

const COUNT_ANNOUNCEMENT_DELAY_MS = 220;
const NUMBER_FORMAT = new Intl.NumberFormat('en');

const DURATIONS: ReadonlyArray<readonly [RowSearchQuery['maxMinutes'], string]> = [
  [null, 'Any length'], [10, '≤ 10 min'], [30, '≤ 30 min'],
];
const ORDERS: ReadonlyArray<readonly [RowSearchQuery['order'], string]> = [
  ['current', 'Current order'],
  ['shortest', 'Shortest first'],
  ['longest', 'Longest first'],
];

type MenuKind = 'duration' | 'sort' | 'more';

export interface SearchPanelOptions {
  visible: boolean;
  settings: PanelFeedSettings;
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

function icon(className: string): HTMLSpanElement {
  const glyph = element('span', `ytwl-search-icon ${className}`);
  glyph.setAttribute('aria-hidden', 'true');
  return glyph;
}

function searchIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const glyph = document.createElementNS(namespace, 'svg');
  glyph.setAttribute('class', 'ytwl-search-icon ytwl-search-icon-loupe');
  glyph.setAttribute('aria-hidden', 'true');
  glyph.setAttribute('viewBox', '0 0 16 16');
  glyph.setAttribute('fill', 'none');
  glyph.setAttribute('stroke', 'currentColor');
  glyph.setAttribute('stroke-width', '1.25');
  glyph.setAttribute('stroke-linecap', 'round');
  const ring = document.createElementNS(namespace, 'circle');
  ring.setAttribute('cx', '6.75');
  ring.setAttribute('cy', '6.75');
  ring.setAttribute('r', '5.25');
  const handle = document.createElementNS(namespace, 'path');
  handle.setAttribute('d', 'M10.5 10.5l4 4');
  glyph.append(ring, handle);
  return glyph;
}

function shuffleIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const glyph = document.createElementNS(namespace, 'svg');
  glyph.setAttribute('class', 'ytwl-search-icon ytwl-search-icon-shuffle');
  glyph.setAttribute('aria-hidden', 'true');
  glyph.setAttribute('viewBox', '0 0 16 16');
  glyph.setAttribute('fill', 'none');
  glyph.setAttribute('stroke', 'currentColor');
  glyph.setAttribute('stroke-width', '1.4');
  glyph.setAttribute('stroke-linecap', 'round');
  glyph.setAttribute('stroke-linejoin', 'round');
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
  private readonly hide = button('ytwl-search-hide', '');
  private readonly duration = button('ytwl-search-chip ytwl-search-duration', '');
  private readonly durationLabel = element('span', 'ytwl-search-duration-label');
  private readonly sort = button('ytwl-search-chip ytwl-search-sort', 'Sort');
  private readonly more = button('ytwl-search-chip ytwl-search-more', '');
  private readonly shuffle = button('ytwl-search-chip ytwl-search-shuffle', '');
  private readonly shuffleLabel = element('span', 'ytwl-search-shuffle-label');
  private readonly sortStatus = element('span', 'ytwl-search-sr-only');
  private readonly durationMenu = element('div', 'ytwl-search-menu ytwl-search-duration-menu');
  private readonly orderMenu = element('div', 'ytwl-search-menu ytwl-search-order-menu');
  private readonly visibleCount = element('span', 'ytwl-search-count');
  private readonly status = element('span', 'ytwl-search-sr-only');
  private readonly empty = element('div', 'ytwl-search-empty');
  private readonly abort = new AbortController();
  private readonly durationChoices: Array<{ value: RowSearchQuery['maxMinutes']; control: HTMLButtonElement }> = [];
  private readonly orderChoices: Array<{ value: RowSearchQuery['order']; control: HTMLButtonElement }> = [];
  private readonly menuTriggers = { duration: this.duration, sort: this.sort, more: this.more };
  private feedSettings: PanelFeedSettings;
  private activeMenu: MenuKind | null = null;
  private maxMinutes: RowSearchQuery['maxMinutes'] = null;
  private order: RowSearchQuery['order'] = 'current';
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

    const search = element('label', 'ytwl-search-field');
    this.input.type = 'search';
    this.input.placeholder = 'Search saved videos';
    this.input.setAttribute('aria-label', 'Search by video title or channel');
    this.input.autocomplete = 'off';
    search.append(searchIcon(), this.input);

    const presets = element('div', 'ytwl-search-presets');
    presets.setAttribute('role', 'group');
    presets.setAttribute('aria-label', 'Duration');
    this.duration.append(icon('ytwl-search-icon-clock'), this.durationLabel);
    this.durationMenu.id = `${id}-duration`;
    this.durationMenu.setAttribute('role', 'group');
    this.durationMenu.setAttribute('aria-label', 'Duration');
    const durationHost = element('div', 'ytwl-search-menu-host ytwl-search-duration-host');
    durationHost.append(this.duration, this.durationMenu);
    for (const [value, label] of DURATIONS) {
      this.durationMenu.append(this.makeDurationChoice(value, label, false));
      if (value !== null) presets.append(this.makeDurationChoice(value, label, true));
    }

    const orderHost = element('div', 'ytwl-search-menu-host ytwl-search-order-host');
    this.sort.append(icon('ytwl-search-icon-down'));
    this.sortStatus.id = `${id}-order-status`;
    this.more.append(icon('ytwl-search-icon-more'));
    this.more.setAttribute('aria-label', 'More controls');
    this.more.title = 'More controls';
    this.sort.setAttribute('aria-describedby', this.sortStatus.id);
    this.more.setAttribute('aria-describedby', this.sortStatus.id);
    this.orderMenu.id = `${id}-order`;
    this.orderMenu.setAttribute('role', 'group');
    this.orderMenu.setAttribute('aria-label', 'Saved video options');
    const orderOptions = element('div', 'ytwl-search-order-options');
    const orderLabel = element('span', 'ytwl-search-order-label');
    orderLabel.textContent = 'Sort';
    orderOptions.append(orderLabel);
    for (const [value, label] of ORDERS) {
      const control = button('ytwl-search-option', label);
      this.orderChoices.push({ value, control });
      control.addEventListener('click', () => {
        this.order = value;
        this.closeMenu(true);
        this.notifyChanged();
      }, { signal });
      orderOptions.append(control);
    }
    this.orderMenu.append(orderOptions);
    orderHost.append(this.sort, this.more, this.sortStatus, this.orderMenu);

    const settingsGroup = element('div', 'ytwl-search-settings');
    settingsGroup.setAttribute('role', 'group');
    settingsGroup.setAttribute('aria-label', 'Feed settings');
    this.shuffleLabel.textContent = 'Shuffle';
    this.shuffle.append(shuffleIcon(), this.shuffleLabel);
    this.shuffle.setAttribute('aria-label', 'Shuffle saved videos');
    this.shuffle.title = 'Shuffle saved videos';
    this.shuffle.addEventListener('click', () => {
      this.updateFeedSettings(
        { videoOrder: this.feedSettings.videoOrder === 'shuffle' ? 'default' : 'shuffle' },
        { resetOrder: true },
      );
    }, { signal });
    settingsGroup.append(this.shuffle);

    this.visibleCount.setAttribute('aria-hidden', 'true');
    this.status.setAttribute('role', 'status');
    this.hide.setAttribute('aria-label', 'Hide saved video controls');
    this.hide.title = 'Hide saved video controls';
    this.hide.append(icon('ytwl-search-icon-up'));
    this.toolbar.append(search, presets, durationHost, orderHost, settingsGroup, this.visibleCount, this.status, this.hide);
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

    this.bindMenu('duration', this.durationMenu);
    this.bindMenu('sort', this.orderMenu);
    this.bindMenu('more', this.orderMenu);
    this.setMenu(null);
    this.renderSelection();
    this.renderVisibility(options.visible);
    this.trigger.addEventListener('click', event => {
      const focusSearch = event.detail === 0 || !matchMedia('(pointer: coarse)').matches;
      this.setOpen(true, focusSearch);
    }, { signal });
    this.hide.addEventListener('click', () => this.setOpen(false), { signal });
    this.input.addEventListener('input', () => this.notifyChanged(), { signal });
    reset.addEventListener('click', () => this.reset(), { signal });
    this.toolbar.addEventListener('keydown', (event) => {
      if (!this.activeMenu || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu(true);
    }, { signal });
  }

  get visible(): boolean {
    return !this.toolbar.inert;
  }

  setCount(matches: number, total: number, filtered: boolean): void {
    const count = matches === 0 ? 'No matching videos' : `${NUMBER_FORMAT.format(matches)} of ${NUMBER_FORMAT.format(total)} videos`;
    // The full count remains available to assistive technology even at narrow widths.
    this.visibleCount.textContent = filtered && matches > 0
      ? `${NUMBER_FORMAT.format(matches)} ${matches === 1 ? 'result' : 'results'}` : '';
    this.empty.hidden = !this.visible || matches > 0;
    clearTimeout(this.countTimer);
    if (!this.visible || !filtered || this.status.textContent === count) {
      if (!filtered) this.status.textContent = '';
      return;
    }
    this.countTimer = setTimeout(() => { this.status.textContent = count; }, COUNT_ANNOUNCEMENT_DELAY_MS);
  }

  closeMenu(restoreFocus = false): void {
    if (!this.activeMenu) return;
    const trigger = this.menuTriggers[this.activeMenu];
    this.setMenu(null);
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  resize(width: number): void {
    this.closeMenu();
    this.input.placeholder = width <= 400 ? 'Search' : 'Search saved videos';
  }

  dispose(): void {
    this.abort.abort();
    clearTimeout(this.countTimer);
    this.style.remove();
    this.trigger.remove();
    this.shell.remove();
    this.empty.remove();
  }

  private makeDurationChoice(value: RowSearchQuery['maxMinutes'], label: string, preset: boolean): HTMLButtonElement {
    const control = button(preset ? 'ytwl-search-chip' : 'ytwl-search-option', label);
    if (value !== null) control.setAttribute('aria-label', `Up to ${value} minutes`);
    this.durationChoices.push({ value, control });
    control.addEventListener('click', () => {
      this.maxMinutes = preset && this.maxMinutes === value ? null : value;
      this.closeMenu(!preset);
      this.notifyChanged();
    }, { signal: this.abort.signal });
    return control;
  }

  private bindMenu(kind: MenuKind, menu: HTMLElement): void {
    const trigger = this.menuTriggers[kind];
    const signal = this.abort.signal;
    trigger.setAttribute('aria-controls', menu.id);
    trigger.addEventListener('click', () => this.setMenu(this.activeMenu === kind ? null : kind), { signal });
  }

  private readonly closeOnOutsidePointer = (event: PointerEvent): void => {
    if (!this.activeMenu || !(event.target instanceof Node)) return;
    const target = event.target;
    if (!this.menuTriggers[this.activeMenu].contains(target)
      && !this.durationMenu.contains(target) && !this.orderMenu.contains(target)) this.closeMenu();
  };

  private setMenu(kind: MenuKind | null): void {
    this.activeMenu = kind;
    this.durationMenu.hidden = kind !== 'duration';
    this.orderMenu.hidden = kind !== 'sort' && kind !== 'more';
    this.orderMenu.dataset.trigger = kind ?? '';
    this.duration.setAttribute('aria-expanded', String(kind === 'duration'));
    this.sort.setAttribute('aria-expanded', String(kind === 'sort'));
    this.more.setAttribute('aria-expanded', String(kind === 'more'));
    if (kind) document.addEventListener('pointerdown', this.closeOnOutsidePointer, { capture: true, signal: this.abort.signal });
    else document.removeEventListener('pointerdown', this.closeOnOutsidePointer, true);
  }

  private currentQuery(): RowSearchQuery {
    return { text: this.input.value, maxMinutes: this.maxMinutes, order: this.order };
  }

  private notifyChanged(): void {
    this.renderSelection();
    this.callbacks.changed(this.currentQuery());
  }

  private updateFeedSettings(patch: Partial<PanelFeedSettings>, options: { resetOrder?: boolean } = {}): void {
    this.closeMenu();
    this.feedSettings = { ...this.feedSettings, ...patch };
    if (options.resetOrder) this.order = 'current';
    this.renderSelection();
    this.callbacks.settingsChanged({ ...this.feedSettings }, this.currentQuery());
  }

  private renderSelection(): void {
    for (const { control, value } of this.durationChoices) control.setAttribute('aria-pressed', String(value === this.maxMinutes));
    for (const { control, value } of this.orderChoices) control.setAttribute('aria-pressed', String(value === this.order));
    this.shuffle.setAttribute('aria-pressed', String(this.feedSettings.videoOrder === 'shuffle'));
    const durationText = this.maxMinutes === null ? 'Duration' : `Up to ${this.maxMinutes} minutes`;
    this.durationLabel.textContent = this.maxMinutes === null ? 'Duration' : `≤ ${this.maxMinutes} min`;
    this.duration.title = durationText;
    this.duration.setAttribute('aria-label', durationText);
    this.duration.dataset.active = String(this.maxMinutes !== null);
    const orderLabel = ORDERS.find(([value]) => value === this.order)?.[1] ?? '';
    this.sortStatus.textContent = orderLabel;
    this.sort.title = orderLabel;
    this.sort.dataset.active = String(this.order !== 'current');
    this.more.dataset.sorted = String(this.order !== 'current');
  }

  private reset(): void {
    this.input.value = DEFAULT_ROW_SEARCH_QUERY.text;
    this.maxMinutes = DEFAULT_ROW_SEARCH_QUERY.maxMinutes;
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

  private setOpen(open: boolean, focusSearch = false): void {
    if (this.visible === open) return;
    this.shell.dataset.animate = '';
    this.closeMenu();
    this.renderVisibility(open);
    if (open) {
      if (focusSearch) this.input.focus({ preventScroll: true });
    } else {
      clearTimeout(this.countTimer);
      this.visibleCount.textContent = '';
      this.status.textContent = '';
      this.empty.hidden = true;
      this.trigger.focus({ preventScroll: true });
    }
    this.callbacks.opened(open, this.currentQuery());
  }
}
