import { normalizeSearchText, searchWords, type ChannelOption } from './horizontalRowSearch';
import { createLocalSearchForm } from './localSearchForm';

const numberFormat = new Intl.NumberFormat('en');

interface ChannelRow {
  label: HTMLLabelElement;
  checkbox: HTMLInputElement;
  key: string;
  searchName: string;
}

/** Picker search and selection stay independent of the counts supplied by the toolbar. */
export class ChannelPicker {
  readonly menu = document.createElement('div');
  private readonly input = document.createElement('input');
  private readonly clear = document.createElement('button');
  private readonly list = document.createElement('div');
  private readonly empty = document.createElement('div');
  private options: readonly ChannelOption[] = [];
  private rows: ChannelRow[] | undefined;
  private selected: readonly string[] = [];

  constructor(
    id: string,
    private readonly trigger: HTMLButtonElement,
    private readonly triggerCount: HTMLElement,
    searchIcon: SVGSVGElement,
    signal: AbortSignal,
    private readonly changed: () => void,
  ) {
    this.menu.id = id;
    this.menu.className = 'ytwl-search-menu ytwl-search-channel-menu';
    this.menu.setAttribute('role', 'group');
    this.menu.setAttribute('aria-label', 'Filter by channel');
    this.menu.hidden = true;

    const header = document.createElement('div');
    header.className = 'ytwl-search-channel-header';
    const field = document.createElement('label');
    field.className = 'ytwl-search-channel-field';
    this.input.className = 'ytwl-search-channel-input';
    this.input.type = 'search';
    this.input.autocomplete = 'off';
    this.input.placeholder = 'Search channels';
    this.input.setAttribute('aria-label', 'Search channels');
    this.clear.className = 'ytwl-search-channel-clear';
    this.clear.type = 'button';
    this.clear.textContent = 'Clear all';
    this.clear.setAttribute('aria-label', 'Clear channel selection');
    field.append(searchIcon, this.input);
    header.append(createLocalSearchForm(field, signal), this.clear);

    this.list.className = 'ytwl-search-channel-list';
    this.empty.className = 'ytwl-search-channel-empty';
    this.empty.setAttribute('role', 'status');
    this.menu.append(header, this.list);

    this.input.addEventListener('input', () => this.filterRows(), { signal });
    this.clear.addEventListener('click', () => {
      this.input.focus({ preventScroll: true });
      this.setSelection([]);
      this.changed();
    }, { signal });
    this.list.addEventListener('change', event => {
      const checkbox = event.target;
      if (!(checkbox instanceof HTMLInputElement)) return;
      // The browser already toggled this checkbox. Only external changes need a full sync.
      this.updateSelection(checkbox.checked
        ? [...this.selected, checkbox.value]
        : this.selected.filter(key => key !== checkbox.value));
      this.changed();
    }, { signal });
    this.list.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return;
      const checkbox = event.target;
      if (!(checkbox instanceof HTMLInputElement) || checkbox.type !== 'checkbox') return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) checkbox.click();
    }, { signal });
    this.menu.addEventListener('keydown', event => {
      if (event.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
      const visible = this.rows?.filter(row => !row.label.hidden) ?? [];
      const down = event.key === 'ArrowDown';
      const index = visible.findIndex(row => row.checkbox === event.target);
      let next: HTMLInputElement | undefined;
      if (event.target === this.input && down) next = visible[0]?.checkbox;
      else if (index === 0 && !down) next = this.input;
      else if (index >= 0) next = visible[index + (down ? 1 : -1)]?.checkbox;
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      next.focus();
    }, { signal });
  }

  get selection(): readonly string[] {
    return this.selected;
  }

  setSelection(keys: readonly string[]): void {
    const selected = new Set(keys);
    for (const { key, checkbox } of this.rows ?? []) checkbox.checked = selected.has(key);
    this.updateSelection(keys);
  }

  private updateSelection(keys: readonly string[]): void {
    this.selected = keys;
    this.clear.disabled = keys.length === 0;
    this.renderTrigger();
  }

  setOptions(options: readonly ChannelOption[]): void {
    this.options = options;
    this.renderTrigger();
    if (this.menu.hidden) this.rows = undefined;
    else this.renderRows();
  }

  focusOnOpen(): void {
    this.input.value = '';
    if (this.rows) this.filterRows();
    else this.renderRows();
    this.list.scrollTop = 0;
    this.input.focus({ preventScroll: true });
  }

  private renderTrigger(): void {
    const count = this.selected.length;
    const name = count === 1 ? this.options.find(option => option.key === this.selected[0])?.name : undefined;
    const summary = count > 0 ? `Channels (${numberFormat.format(count)})` : 'Channels';
    this.triggerCount.textContent = count > 999 ? '999+' : String(count);
    this.triggerCount.hidden = count === 0;
    this.trigger.setAttribute('aria-label', name ? `Channels: ${name}` : summary);
    this.trigger.dataset.active = String(count > 0);
    this.trigger.disabled = this.options.length === 0 && count === 0;
  }

  private renderRows(): void {
    const focusedKey = this.rows?.find(({ checkbox }) => checkbox === document.activeElement)?.key;
    const scrollTop = this.list.scrollTop;
    const selected = new Set(this.selected);
    const rows = this.options.map(({ key, name, count }): ChannelRow => {
      const label = document.createElement('label');
      label.className = 'ytwl-search-channel-option';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = key;
      checkbox.checked = selected.has(key);
      const title = document.createElement('span');
      title.className = 'ytwl-search-channel-name';
      title.textContent = name;
      const number = document.createElement('span');
      number.className = 'ytwl-search-channel-count';
      number.textContent = numberFormat.format(count);
      checkbox.setAttribute('aria-label', name);
      checkbox.setAttribute('aria-description', `${number.textContent} matching ${count === 1 ? 'video' : 'videos'}`);
      label.append(checkbox, title, number);
      return { label, checkbox, key, searchName: normalizeSearchText(name) };
    });
    this.rows = rows;
    this.list.replaceChildren(...rows.map(row => row.label), this.empty);
    this.filterRows();
    this.list.scrollTop = scrollTop;
    if (focusedKey) {
      const focused = rows.find(row => row.key === focusedKey && !row.label.hidden);
      (focused?.checkbox ?? this.input).focus({ preventScroll: true });
    }
  }

  private filterRows(): void {
    const words = searchWords(this.input.value);
    let hasMatches = false;
    for (const { label, searchName } of this.rows ?? []) {
      const hidden = !words.every(word => searchName.includes(word));
      if (label.hidden !== hidden) label.hidden = hidden;
      hasMatches ||= !hidden;
    }
    this.empty.textContent = hasMatches ? '' : (words.length ? 'No matching channels' : 'No channels available');
    this.list.scrollTop = 0;
  }
}
