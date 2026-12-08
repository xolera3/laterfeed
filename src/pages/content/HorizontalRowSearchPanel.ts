import { DEFAULT_ROW_SEARCH_QUERY, type RowSearchQuery } from './horizontalRowSearch';

const COUNT_ANNOUNCEMENT_DELAY_MS = 220;
const NUMBER_FORMAT = new Intl.NumberFormat('en');

const DURATIONS: ReadonlyArray<readonly [RowSearchQuery['maxMinutes'], string]> = [
  [null, 'Any length'], [10, 'Up to 10 minutes'], [30, 'Up to 30 minutes'],
];
const ORDERS: ReadonlyArray<readonly [RowSearchQuery['order'], string]> = [
  ['current', 'Current order'], ['playlist', 'Playlist order'], ['reverse', 'Reverse playlist order'],
  ['shortest', 'Shortest first'], ['longest', 'Longest first'],
];

const STYLE = `
.ytwl-search-trigger, .ytwl-search-panel {
  color-scheme:light;
  --ytwl-search-ink:var(--yt-sys-color-baseline--text-primary, var(--yt-spec-text-primary, CanvasText));
  --ytwl-search-surface:var(--yt-sys-color-baseline--surface-container, var(--yt-spec-raised-background, Canvas));
  --ytwl-search-border:var(--yt-sys-color-baseline--outline, var(--yt-spec-10-percent-layer, #8885));
  --ytwl-search-button:var(--yt-spec-10-percent-layer, color-mix(in srgb, currentColor 10%, transparent));
  --ytwl-search-hover:var(--yt-sys-color-baseline--button-chip-background-hover, #8884);
  color:var(--ytwl-search-ink);
}
html[dark] .ytwl-search-trigger, html[dark] .ytwl-search-panel { color-scheme:dark; }
.ytwl-search-trigger {
  position:absolute;
  z-index:var(--ytwl-search-trigger-layer, 3);
  left:var(--ytwl-search-trigger-left, 0px);
  top:var(--ytwl-search-trigger-top, -24px);
  display:grid;
  place-items:center;
  box-sizing:border-box;
  width:24px;
  height:24px;
  padding:0;
  border:0;
  border-radius:50%;
  background:transparent;
  cursor:pointer;
}
.ytwl-search-trigger::after {
  content:"";
  width:6px;
  height:6px;
  border-radius:50%;
  background:currentColor;
  opacity:.65;
}
.ytwl-search-trigger:hover,
.ytwl-search-trigger[aria-expanded="true"] {
  background:var(--ytwl-search-hover);
}
.ytwl-search-panel {
  position:absolute;
  z-index:4;
  inset:0 auto auto 0;
  box-sizing:border-box;
  width:min(100%, 520px);
  padding:8px;
  border:1px solid var(--ytwl-search-border);
  border-radius:12px;
  background:var(--ytwl-search-surface);
  box-shadow:0 3px 12px #0003;
  font-size:14px;
  line-height:20px;
  transition:opacity 140ms ease, transform 140ms ease;
}
.ytwl-search-panel[inert] {
  opacity:0;
  transform:translateY(-4px);
  pointer-events:none;
}
.ytwl-search-bar, .ytwl-search-filters, .ytwl-search-footer {
  display:flex;
  flex-wrap:wrap;
  align-items:center;
  gap:6px;
}
.ytwl-search-filters[hidden] { display:none; }
.ytwl-search-filters { padding-top:8px; gap:8px 12px; }
.ytwl-search-filters label {
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:6px;
}
.ytwl-search-footer { justify-content:space-between; margin-top:4px; }
.ytwl-search-status {
  position:absolute;
  width:1px;
  height:1px;
  overflow:hidden;
  clip-path:inset(50%);
  white-space:nowrap;
}
.ytwl-search-panel button,
.ytwl-search-panel input,
.ytwl-search-panel select {
  box-sizing:border-box;
  color:inherit;
  font:inherit;
}
.ytwl-search-panel input[type="search"],
.ytwl-search-panel select {
  min-width:0;
  max-width:100%;
  min-height:32px;
  padding:4px 8px;
  border:1px solid var(--ytwl-search-border);
  border-radius:8px;
  background:var(--ytwl-search-surface);
}
.ytwl-search-panel option {
  color:var(--ytwl-search-ink);
  background:var(--ytwl-search-surface);
}
.ytwl-search-panel input[type="search"] { flex:1 1 152px; }
.ytwl-search-panel button {
  min-height:32px;
  padding:4px 10px;
  border:0;
  border-radius:8px;
  background:var(--ytwl-search-button);
  cursor:pointer;
}
.ytwl-search-panel .ytwl-search-close { width:32px; padding:0; font-size:21px; }
.ytwl-search-panel .ytwl-search-reset { background:transparent; }
.ytwl-search-panel button:hover { background:var(--ytwl-search-hover); }
.ytwl-search-panel .ytwl-search-filters-toggle[aria-expanded="true"] {
  box-shadow:inset 0 0 0 1px currentColor;
}
.ytwl-search-trigger:focus-visible,
.ytwl-search-panel :focus-visible {
  outline:2px solid var(--yt-spec-call-to-action, Highlight);
  outline-offset:2px;
}
@media (prefers-reduced-motion: reduce) {
  .ytwl-search-panel { transition:none; }
}
`;

let nextPanelId = 0;

function createButton(className: string, text: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  return button;
}

function createSelect<T>(
  caption: string,
  options: ReadonlyArray<readonly [T, string]>,
): { label: HTMLLabelElement; select: HTMLSelectElement } {
  const label = document.createElement('label');
  const select = document.createElement('select');
  for (const [value, text] of options) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = text;
    select.append(option);
  }
  label.append(caption, select);
  return { label, select };
}

/** Search controls share the mounted row's lifetime and sit outside its scrollable viewport. */
export class HorizontalRowSearchPanel {
  readonly trigger = createButton('ytwl-search-trigger', '');
  private readonly panel = document.createElement('div');
  private readonly style = document.createElement('style');
  private readonly input = document.createElement('input');
  private readonly filtersToggle = createButton('ytwl-search-filters-toggle', 'Filters');
  private readonly filters = document.createElement('div');
  private readonly duration = createSelect('Duration', DURATIONS);
  private readonly order = createSelect('Order', ORDERS);
  private readonly watched = document.createElement('input');
  private readonly visibleCount = document.createElement('span');
  private readonly status = document.createElement('span');
  private readonly abort = new AbortController();
  private countTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    root: HTMLElement,
    canIncludeWatched: boolean,
    private readonly callbacks: {
      changed(query: RowSearchQuery): void;
      opened(open: boolean, query: RowSearchQuery): void;
    },
  ) {
    const id = `ytwl-row-search-${++nextPanelId}`;
    this.panel.id = id;
    this.panel.className = 'ytwl-search-panel';
    this.panel.lang = 'en';
    this.panel.setAttribute('role', 'search');
    this.panel.setAttribute('aria-label', 'Saved videos');
    this.panel.inert = true;
    this.style.textContent = STYLE;

    this.trigger.lang = 'en';
    this.trigger.setAttribute('aria-controls', id);
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('aria-label', 'Open search and filters');
    this.trigger.title = 'Open search and filters';

    this.input.type = 'search';
    this.input.placeholder = 'Search saved videos';
    this.input.setAttribute('aria-label', 'Search by video title or channel');
    this.input.autocomplete = 'off';

    const close = createButton('ytwl-search-close', '×');
    close.setAttribute('aria-label', 'Hide search and filters');
    const bar = document.createElement('div');
    bar.className = 'ytwl-search-bar';
    bar.append(this.input, this.filtersToggle, close);

    this.filters.id = `${id}-filters`;
    this.filters.className = 'ytwl-search-filters';
    this.filtersToggle.setAttribute('aria-controls', this.filters.id);
    this.setFiltersOpen(false);
    this.filters.append(this.duration.label, this.order.label);
    if (canIncludeWatched) {
      this.watched.type = 'checkbox';
      const label = document.createElement('label');
      label.append(this.watched, 'Include watched');
      this.filters.append(label);
    }

    const reset = createButton('ytwl-search-reset', 'Reset');
    this.visibleCount.className = 'ytwl-search-count';
    this.visibleCount.setAttribute('aria-hidden', 'true');
    this.status.className = 'ytwl-search-status';
    this.status.setAttribute('role', 'status');
    const footer = document.createElement('div');
    footer.className = 'ytwl-search-footer';
    footer.append(this.visibleCount, this.status, reset);
    this.panel.append(bar, this.filters, footer);
    root.prepend(this.style, this.trigger, this.panel);

    const signal = this.abort.signal;
    this.trigger.addEventListener('click', () => this.setOpen(this.panel.inert), { signal });
    close.addEventListener('click', () => this.setOpen(false), { signal });
    this.filtersToggle.addEventListener('click', () => this.setFiltersOpen(this.filters.hidden), { signal });
    this.input.addEventListener('input', () => this.notifyChanged(), { signal });
    this.filters.addEventListener('change', () => this.notifyChanged(), { signal });
    reset.addEventListener('click', () => this.reset(), { signal });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || this.panel.inert) return;
      event.preventDefault();
      event.stopPropagation();
      if (!this.filters.hidden &&
          (document.activeElement === this.filtersToggle || this.filters.contains(document.activeElement))) {
        this.setFiltersOpen(false);
        this.filtersToggle.focus({ preventScroll: true });
        return;
      }
      this.setOpen(false);
    };
    this.panel.addEventListener('keydown', escape, { signal });
    this.trigger.addEventListener('keydown', escape, { signal });
  }

  setCount(matches: number, total: number): void {
    const count = matches === 0
      ? 'No matching videos'
      : `${NUMBER_FORMAT.format(matches)} of ${NUMBER_FORMAT.format(total)} videos`;
    if (this.visibleCount.textContent !== count) this.visibleCount.textContent = count;
    clearTimeout(this.countTimer);
    if (this.panel.inert || this.status.textContent === count) return;
    this.countTimer = setTimeout(() => {
      this.status.textContent = count;
    }, COUNT_ANNOUNCEMENT_DELAY_MS);
  }

  reset(): void {
    const defaults = DEFAULT_ROW_SEARCH_QUERY;
    this.input.value = defaults.text;
    this.duration.select.value = String(defaults.maxMinutes);
    this.order.select.value = defaults.order;
    this.watched.checked = defaults.includeWatched;
    this.notifyChanged();
    if (!this.panel.inert) this.input.focus({ preventScroll: true });
  }

  dispose(): void {
    this.abort.abort();
    clearTimeout(this.countTimer);
    this.style.remove();
    this.trigger.remove();
    this.panel.remove();
  }

  private currentQuery(): RowSearchQuery {
    const maxMinutes = DURATIONS.find(([value]) => String(value) === this.duration.select.value)?.[0];
    const order = ORDERS.find(([value]) => value === this.order.select.value)?.[0];
    return {
      text: this.input.value,
      maxMinutes: maxMinutes ?? DEFAULT_ROW_SEARCH_QUERY.maxMinutes,
      order: order ?? DEFAULT_ROW_SEARCH_QUERY.order,
      includeWatched: this.watched.checked,
    };
  }

  private notifyChanged(): void {
    this.callbacks.changed(this.currentQuery());
  }

  private setFiltersOpen(open: boolean): void {
    this.filters.hidden = !open;
    this.filtersToggle.setAttribute('aria-expanded', String(open));
  }

  private setOpen(open: boolean): void {
    const restoreFocus = this.panel.contains(document.activeElement);
    const label = open ? 'Hide search and filters' : 'Open search and filters';
    this.trigger.setAttribute('aria-expanded', String(open));
    this.trigger.setAttribute('aria-label', label);
    this.trigger.title = label;
    if (!open && restoreFocus) this.trigger.focus({ preventScroll: true });
    this.panel.inert = !open;
    if (open) this.input.focus({ preventScroll: true });
    else {
      this.setFiltersOpen(false);
      clearTimeout(this.countTimer);
      this.visibleCount.textContent = '';
      this.status.textContent = '';
    }
    this.callbacks.opened(open, this.currentQuery());
  }
}
