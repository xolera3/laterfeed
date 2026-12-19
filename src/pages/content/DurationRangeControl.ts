import type { DurationRange } from './horizontalRowSearch';

interface DurationPreset {
  readonly id: string;
  readonly label: string;
  readonly ariaLabel: string;
  readonly range: DurationRange;
}

/** Discrete stop values in minutes (`null` = open-ended ∞). */
const DURATION_STOPS: readonly (number | null)[] = [0, 5, 10, 20, 30, 60, 120, null];
const MAX_STOP_INDEX = DURATION_STOPS.length - 1;

/** Primary 1-click presets shown inline on wide desktop toolbars. */
const INLINE_DURATION_PRESETS: readonly DurationPreset[] = [
  { id: 'under-5', label: '≤5m', ariaLabel: 'Up to 5 minutes', range: { minMinutes: 0, maxMinutes: 5 } },
  { id: 'under-10', label: '≤10m', ariaLabel: 'Up to 10 minutes', range: { minMinutes: 0, maxMinutes: 10 } },
  { id: 'under-20', label: '≤20m', ariaLabel: 'Up to 20 minutes', range: { minMinutes: 0, maxMinutes: 20 } },
  { id: 'under-30', label: '≤30m', ariaLabel: 'Up to 30 minutes', range: { minMinutes: 0, maxMinutes: 30 } },
  { id: 'over-60', label: '1h+', ariaLabel: 'Over 1 hour', range: { minMinutes: 60, maxMinutes: null } },
];

/** Full quick-preset grid shown in the duration popover (wide & narrow). */
const POPOVER_DURATION_PRESETS: readonly DurationPreset[] = [
  { id: 'under-5', label: '≤ 5m', ariaLabel: 'Up to 5 minutes', range: { minMinutes: 0, maxMinutes: 5 } },
  { id: 'under-10', label: '≤ 10m', ariaLabel: 'Up to 10 minutes', range: { minMinutes: 0, maxMinutes: 10 } },
  { id: 'under-20', label: '≤ 20m', ariaLabel: 'Up to 20 minutes', range: { minMinutes: 0, maxMinutes: 20 } },
  { id: 'under-30', label: '≤ 30m', ariaLabel: 'Up to 30 minutes', range: { minMinutes: 0, maxMinutes: 30 } },
  { id: 'under-60', label: '≤ 1h', ariaLabel: 'Up to 1 hour', range: { minMinutes: 0, maxMinutes: 60 } },
  { id: 'over-30', label: '30m+', ariaLabel: '30 minutes or longer', range: { minMinutes: 30, maxMinutes: null } },
  { id: 'over-60', label: '1h+', ariaLabel: 'Over 1 hour', range: { minMinutes: 60, maxMinutes: null } },
  { id: 'over-120', label: '2h+', ariaLabel: 'Over 2 hours', range: { minMinutes: 120, maxMinutes: null } },
];

function formatStopCompact(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function formatStopTick(stop: number | null): string {
  if (stop === null) return '∞';
  if (stop === 0) return '0';
  return formatStopCompact(stop);
}

function formatStopSpoken(stop: number | null, bound: 'min' | 'max'): string {
  if (stop === null) return 'No maximum';
  if (stop === 0) return bound === 'min' ? 'No minimum' : '0 minutes';
  if (stop >= 60 && stop % 60 === 0) {
    const hours = stop / 60;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return `${stop} minutes`;
}

export function durationRangesEqual(a: DurationRange | null, b: DurationRange | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.minMinutes === b.minMinutes && a.maxMinutes === b.maxMinutes;
}

export function formatDurationRange(range: DurationRange | null, emptyLabel = 'Any'): string {
  if (!range) return emptyLabel;
  if (range.minMinutes === 0 && range.maxMinutes !== null) {
    return `≤ ${formatStopCompact(range.maxMinutes)}`;
  }
  if (range.minMinutes > 0 && range.maxMinutes === null) {
    return `${formatStopCompact(range.minMinutes)}+`;
  }
  if (range.maxMinutes !== null) {
    if (range.minMinutes < 60 && range.maxMinutes < 60) {
      return `${range.minMinutes}–${range.maxMinutes}m`;
    }
    if (range.minMinutes >= 60 && range.minMinutes % 60 === 0
      && range.maxMinutes >= 60 && range.maxMinutes % 60 === 0) {
      return `${range.minMinutes / 60}–${range.maxMinutes / 60}h`;
    }
    return `${formatStopCompact(range.minMinutes)}–${formatStopCompact(range.maxMinutes)}`;
  }
  return emptyLabel;
}

export function describeDurationRange(range: DurationRange | null): string {
  if (!range) return 'Any duration';
  if (range.minMinutes === 0 && range.maxMinutes !== null) {
    return `Up to ${formatStopSpoken(range.maxMinutes, 'max')}`;
  }
  if (range.minMinutes > 0 && range.maxMinutes === null) {
    if (range.minMinutes >= 60 && range.minMinutes % 60 === 0) {
      return `Over ${formatStopSpoken(range.minMinutes, 'min')}`;
    }
    return `${formatStopSpoken(range.minMinutes, 'min')} or longer`;
  }
  if (range.maxMinutes !== null) {
    if (range.minMinutes < 60 && range.maxMinutes < 60) {
      return `${range.minMinutes} to ${range.maxMinutes} minutes`;
    }
    if (range.minMinutes >= 60 && range.minMinutes % 60 === 0
      && range.maxMinutes >= 60 && range.maxMinutes % 60 === 0) {
      return `${range.minMinutes / 60} to ${range.maxMinutes / 60} hours`;
    }
    return `${formatStopSpoken(range.minMinutes, 'min')} to ${formatStopSpoken(range.maxMinutes, 'max')}`;
  }
  return 'Any duration';
}

function stopIndexFromMinutes(minutes: number | null, fallback: number): number {
  if (minutes === null) return MAX_STOP_INDEX;
  const exact = DURATION_STOPS.indexOf(minutes);
  if (exact !== -1) return exact;
  let closest = fallback;
  let smallestDelta = Number.POSITIVE_INFINITY;
  for (let index = 0; index < MAX_STOP_INDEX; index++) {
    const value = DURATION_STOPS[index];
    if (value === null) continue;
    const delta = Math.abs(value - minutes);
    if (delta < smallestDelta) {
      smallestDelta = delta;
      closest = index;
    }
  }
  return closest;
}

function stopsFromRange(range: DurationRange | null): readonly [minIndex: number, maxIndex: number] {
  if (!range) return [0, MAX_STOP_INDEX];
  const minIndex = Math.min(MAX_STOP_INDEX - 1, stopIndexFromMinutes(range.minMinutes, 0));
  const rawMax = stopIndexFromMinutes(range.maxMinutes, MAX_STOP_INDEX);
  const maxIndex = Math.max(minIndex + 1, rawMax);
  return [minIndex, maxIndex];
}

function rangeFromStops(minIndex: number, maxIndex: number): DurationRange | null {
  if (minIndex <= 0 && maxIndex >= MAX_STOP_INDEX) return null;
  const minMinutes = DURATION_STOPS[minIndex] ?? 0;
  const maxMinutes = DURATION_STOPS[maxIndex] ?? null;
  return { minMinutes, maxMinutes };
}

export function createClockIcon(className = 'ytwl-search-icon ytwl-search-icon-clock'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '10');
  circle.setAttribute('cy', '10');
  circle.setAttribute('r', '7.25');
  const hands = document.createElementNS(ns, 'path');
  hands.setAttribute('d', 'M10 6v4.2l2.8 1.6');
  svg.append(circle, hands);
  return svg;
}

export function createSmallClearIcon(className = 'ytwl-duration-value-clear'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 14 14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3.75 3.75l6.5 6.5M10.25 3.75l-6.5 6.5');
  svg.append(path);
  return svg;
}

function createChevronIcon(className: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M4 6l4 4 4-4');
  svg.append(path);
  return svg;
}

type ThumbRole = 'min' | 'max';

export interface DurationChangeMeta {
  readonly closeMenu: boolean;
}

interface DurationRangeControlOptions {
  signal: AbortSignal;
  onChange: (range: DurationRange | null, meta: DurationChangeMeta) => void;
  onToggleMenu: (trigger: HTMLButtonElement) => void;
}

/**
 * YouTube-native duration filter with 1-click inline presets and a shared popover
 * offering extended presets plus a dual-thumb stepped custom range slider.
 */
export class DurationRangeControl {
  readonly inlineElement: HTMLDivElement;
  readonly popoverElement: HTMLDivElement;
  readonly moreTrigger: HTMLButtonElement;

  private readonly onChange: (range: DurationRange | null, meta: DurationChangeMeta) => void;
  private readonly inlinePresets: Array<{ preset: DurationPreset; button: HTMLButtonElement }> = [];
  private readonly customGroup: HTMLDivElement;
  private readonly moreLabel: HTMLSpanElement;
  private readonly customClearButton: HTMLButtonElement;

  private readonly popoverSummary: HTMLSpanElement;
  private readonly popoverClearButton: HTMLButtonElement;
  private readonly popoverPresets: Array<{ preset: DurationPreset; button: HTMLButtonElement }> = [];
  private readonly sliderReadout: HTMLSpanElement;
  private readonly sliderTrack: HTMLDivElement;
  private readonly sliderFill: HTMLDivElement;
  private readonly minThumb: HTMLButtonElement;
  private readonly maxThumb: HTMLButtonElement;
  private readonly sliderTicks: HTMLButtonElement[] = [];

  private range: DurationRange | null = null;
  private draftStops: readonly [number, number] | null = null;
  private activeThumb: ThumbRole | null = null;
  private dragPointerId: number | null = null;
  private lastFocusedThumb: ThumbRole = 'max';

  constructor(options: DurationRangeControlOptions) {
    this.onChange = options.onChange;
    const { signal } = options;

    // 1. Inline segmented preset strip (desktop)
    this.inlineElement = document.createElement('div');
    this.inlineElement.className = 'ytwl-duration-control';
    this.inlineElement.setAttribute('role', 'group');
    this.inlineElement.setAttribute('aria-label', 'Duration');
    this.inlineElement.append(createClockIcon('ytwl-search-icon ytwl-duration-clock'));

    const presetStrip = document.createElement('div');
    presetStrip.className = 'ytwl-duration-presets';
    for (const preset of INLINE_DURATION_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ytwl-duration-preset';
      btn.textContent = preset.label;
      btn.setAttribute('aria-label', preset.ariaLabel);
      btn.title = preset.ariaLabel;
      btn.addEventListener('click', () => {
        const next = durationRangesEqual(this.range, preset.range) ? null : { ...preset.range };
        this.commitRange(next, { closeMenu: true });
      }, { signal });
      this.inlinePresets.push({ preset, button: btn });
      presetStrip.append(btn);
    }

    const divider = document.createElement('span');
    divider.className = 'ytwl-duration-divider';
    divider.setAttribute('aria-hidden', 'true');

    this.customGroup = document.createElement('div');
    this.customGroup.className = 'ytwl-duration-custom-group';

    this.moreTrigger = document.createElement('button');
    this.moreTrigger.type = 'button';
    this.moreTrigger.className = 'ytwl-duration-more';
    this.moreLabel = document.createElement('span');
    this.moreLabel.className = 'ytwl-duration-more-label';
    this.moreTrigger.append(this.moreLabel, createChevronIcon('ytwl-search-icon ytwl-duration-chevron'));
    this.moreTrigger.addEventListener('click', () => {
      options.onToggleMenu(this.moreTrigger);
    }, { signal });

    this.customClearButton = document.createElement('button');
    this.customClearButton.type = 'button';
    this.customClearButton.className = 'ytwl-duration-custom-clear';
    this.customClearButton.append(createSmallClearIcon());
    this.customClearButton.hidden = true;
    this.customClearButton.addEventListener('click', () => {
      if (!this.range) return;
      this.commitRange(null, { closeMenu: true });
      this.moreTrigger.focus({ preventScroll: true });
    }, { signal });

    this.customGroup.append(this.moreTrigger, this.customClearButton);
    this.inlineElement.append(presetStrip, divider, this.customGroup);

    // 2. Shared duration popover (presets grid + custom dual-thumb stepped slider)
    this.popoverElement = document.createElement('div');
    this.popoverElement.className = 'ytwl-duration-popover';

    const header = document.createElement('div');
    header.className = 'ytwl-duration-popover-header';
    this.popoverSummary = document.createElement('span');
    this.popoverSummary.className = 'ytwl-duration-popover-summary';
    this.popoverClearButton = document.createElement('button');
    this.popoverClearButton.type = 'button';
    this.popoverClearButton.className = 'ytwl-duration-popover-clear';
    this.popoverClearButton.textContent = 'Clear';
    this.popoverClearButton.addEventListener('click', () => {
      if (!this.range) return;
      this.commitRange(null, { closeMenu: false });
      this.minThumb.focus({ preventScroll: true });
    }, { signal });
    header.append(this.popoverSummary, this.popoverClearButton);

    const grid = document.createElement('div');
    grid.className = 'ytwl-duration-popover-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Duration presets');
    for (const preset of POPOVER_DURATION_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ytwl-duration-popover-chip';
      btn.textContent = preset.label;
      btn.setAttribute('aria-label', preset.ariaLabel);
      btn.title = preset.ariaLabel;
      btn.addEventListener('click', () => {
        const next = durationRangesEqual(this.range, preset.range) ? null : { ...preset.range };
        this.commitRange(next, { closeMenu: true });
      }, { signal });
      this.popoverPresets.push({ preset, button: btn });
      grid.append(btn);
    }

    const menuDivider = document.createElement('div');
    menuDivider.className = 'ytwl-search-order-divider';
    menuDivider.setAttribute('role', 'separator');

    const sliderSection = document.createElement('div');
    sliderSection.className = 'ytwl-duration-slider-section';

    const sliderHeader = document.createElement('div');
    sliderHeader.className = 'ytwl-duration-slider-header';
    const sliderTitle = document.createElement('span');
    sliderTitle.className = 'ytwl-duration-slider-title';
    sliderTitle.textContent = 'Custom range';
    this.sliderReadout = document.createElement('span');
    this.sliderReadout.className = 'ytwl-duration-slider-readout';
    sliderHeader.append(sliderTitle, this.sliderReadout);

    this.sliderTrack = document.createElement('div');
    this.sliderTrack.className = 'ytwl-duration-slider-track';

    const rail = document.createElement('div');
    rail.className = 'ytwl-duration-slider-rail';
    this.sliderFill = document.createElement('div');
    this.sliderFill.className = 'ytwl-duration-slider-fill';
    rail.append(this.sliderFill);

    for (let index = 0; index < DURATION_STOPS.length; index++) {
      const dot = document.createElement('span');
      dot.className = 'ytwl-duration-slider-dot';
      dot.style.left = `${(index / MAX_STOP_INDEX) * 100}%`;
      dot.setAttribute('aria-hidden', 'true');
      rail.append(dot);
    }

    this.minThumb = this.createThumb('min', signal);
    this.maxThumb = this.createThumb('max', signal);
    this.sliderTrack.append(rail, this.minThumb, this.maxThumb);

    this.sliderTrack.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const targetIndex = this.stopIndexFromClientX(event.clientX);
      if (targetIndex === null) return;
      const [minIndex, maxIndex] = stopsFromRange(this.range);
      let role: ThumbRole;
      if (event.target === this.minThumb) {
        role = 'min';
      } else if (event.target === this.maxThumb) {
        role = 'max';
      } else {
        role = this.chooseThumbForStop(targetIndex, minIndex, maxIndex);
      }

      this.activeThumb = role;
      this.lastFocusedThumb = role;
      this.dragPointerId = event.pointerId;
      this.sliderTrack.dataset.dragging = 'true';
      const nextStops = this.clampThumbMove(role, targetIndex, minIndex, maxIndex);
      this.draftStops = nextStops;
      this.render();
      (role === 'min' ? this.minThumb : this.maxThumb).focus({ preventScroll: true });

      try {
        this.sliderTrack.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic or already-cancelled pointer events have no active pointer to capture.
      }
    }, { signal });

    this.sliderTrack.addEventListener('pointermove', (event) => {
      if (this.dragPointerId !== event.pointerId || !this.activeThumb || !this.draftStops) return;
      const targetIndex = this.stopIndexFromClientX(event.clientX);
      if (targetIndex === null) return;
      const [minIndex, maxIndex] = this.draftStops;
      const nextStops = this.clampThumbMove(this.activeThumb, targetIndex, minIndex, maxIndex);
      if (nextStops[0] === minIndex && nextStops[1] === maxIndex) return;
      this.draftStops = nextStops;
      this.render();
    }, { signal });

    this.sliderTrack.addEventListener('pointerup', (event) => {
      if (this.dragPointerId !== event.pointerId) return;
      const committed = this.draftStops;
      this.clearDrag(event.pointerId);
      if (committed) {
        this.commitRange(rangeFromStops(committed[0], committed[1]), { closeMenu: false });
      }
    }, { signal });

    this.sliderTrack.addEventListener('pointercancel', (event) => {
      if (this.dragPointerId !== event.pointerId) return;
      this.clearDrag(event.pointerId);
    }, { signal });

    this.sliderTrack.addEventListener('lostpointercapture', (event) => {
      if (this.dragPointerId !== event.pointerId) return;
      this.clearDrag(event.pointerId);
    }, { signal });

    const ticks = document.createElement('div');
    ticks.className = 'ytwl-duration-slider-ticks';
    for (let index = 0; index < DURATION_STOPS.length; index++) {
      const stop = DURATION_STOPS[index];
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'ytwl-duration-slider-tick';
      tick.textContent = formatStopTick(stop);
      tick.style.left = `${(index / MAX_STOP_INDEX) * 100}%`;
      tick.setAttribute('aria-label', `Set duration bound to ${formatStopSpoken(stop, index === 0 ? 'min' : 'max')}`);
      tick.addEventListener('click', () => {
        const [minIndex, maxIndex] = stopsFromRange(this.range);
        const role = this.chooseThumbForStop(index, minIndex, maxIndex);
        this.lastFocusedThumb = role;
        const [nextMin, nextMax] = this.clampThumbMove(role, index, minIndex, maxIndex);
        this.commitRange(rangeFromStops(nextMin, nextMax), { closeMenu: false });
      }, { signal });
      this.sliderTicks.push(tick);
      ticks.append(tick);
    }

    sliderSection.append(sliderHeader, this.sliderTrack, ticks);
    this.popoverElement.append(header, grid, menuDivider, sliderSection);

    this.render();
  }

  setRange(range: DurationRange | null): void {
    if (this.draftStops === null && durationRangesEqual(this.range, range)) return;
    this.range = range ? { ...range } : null;
    this.draftStops = null;
    this.render();
  }

  setMenuOpen(open: boolean): void {
    this.moreTrigger.setAttribute('aria-expanded', String(open));
    this.inlineElement.dataset.menuOpen = String(open);
    if (!open) this.clearTransientState();
  }

  clearTransientState(): void {
    if (this.dragPointerId !== null) {
      this.clearDrag(this.dragPointerId);
    } else if (this.draftStops !== null) {
      this.draftStops = null;
      this.render();
    }
  }

  private createThumb(role: ThumbRole, signal: AbortSignal): HTMLButtonElement {
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = `ytwl-duration-slider-thumb ytwl-duration-slider-thumb-${role}`;
    thumb.setAttribute('role', 'slider');
    thumb.setAttribute('aria-label', role === 'min' ? 'Minimum duration' : 'Maximum duration');
    thumb.setAttribute('aria-valuemin', '0');
    thumb.setAttribute('aria-valuemax', String(MAX_STOP_INDEX));

    thumb.addEventListener('focus', () => {
      this.lastFocusedThumb = role;
      this.renderThumbPriority();
    }, { signal });

    thumb.addEventListener('keydown', (event) => {
      const [minIndex, maxIndex] = stopsFromRange(this.range);
      let nextMin = minIndex;
      let nextMax = maxIndex;

      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
        if (role === 'min') nextMin = Math.max(0, minIndex - 1);
        else nextMax = Math.max(minIndex + 1, maxIndex - 1);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        if (role === 'min') nextMin = Math.min(maxIndex - 1, minIndex + 1);
        else nextMax = Math.min(MAX_STOP_INDEX, maxIndex + 1);
      } else if (event.key === 'Home') {
        if (role === 'min') nextMin = 0;
        else nextMax = minIndex + 1;
      } else if (event.key === 'End') {
        if (role === 'min') nextMin = maxIndex - 1;
        else nextMax = MAX_STOP_INDEX;
      } else {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (nextMin === minIndex && nextMax === maxIndex) return;
      this.commitRange(rangeFromStops(nextMin, nextMax), { closeMenu: false });
    }, { signal });

    return thumb;
  }

  private chooseThumbForStop(target: number, minIndex: number, maxIndex: number): ThumbRole {
    if (target <= minIndex) return 'min';
    if (target >= maxIndex) return 'max';
    const distMin = target - minIndex;
    const distMax = maxIndex - target;
    return distMin < distMax ? 'min' : 'max';
  }

  private clampThumbMove(
    role: ThumbRole,
    target: number,
    minIndex: number,
    maxIndex: number,
  ): readonly [number, number] {
    if (role === 'min') {
      return [Math.max(0, Math.min(maxIndex - 1, target)), maxIndex];
    }
    return [minIndex, Math.min(MAX_STOP_INDEX, Math.max(minIndex + 1, target))];
  }

  private stopIndexFromClientX(clientX: number): number | null {
    const rect = this.sliderTrack.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * MAX_STOP_INDEX);
  }

  private clearDrag(pointerId: number): void {
    this.dragPointerId = null;
    this.activeThumb = null;
    this.draftStops = null;
    delete this.sliderTrack.dataset.dragging;
    try {
      if (this.sliderTrack.hasPointerCapture?.(pointerId)) {
        this.sliderTrack.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore stale pointer release after synthetic or cancelled pointer events.
    }
    this.render();
  }

  private commitRange(next: DurationRange | null, meta: DurationChangeMeta): void {
    const unchanged = durationRangesEqual(this.range, next);
    this.range = next ? { ...next } : null;
    this.draftStops = null;
    this.render();
    if (!unchanged) {
      this.onChange(this.range ? { ...this.range } : null, meta);
    } else if (meta.closeMenu) {
      this.onChange(this.range ? { ...this.range } : null, meta);
    }
  }

  private renderThumbPriority(): void {
    this.minThumb.dataset.priority = String(this.lastFocusedThumb === 'min');
    this.maxThumb.dataset.priority = String(this.lastFocusedThumb === 'max');
  }

  private render(): void {
    const stops = this.draftStops ?? stopsFromRange(this.range);
    const displayedRange = this.draftStops ? rangeFromStops(stops[0], stops[1]) : this.range;
    const active = displayedRange !== null;

    this.inlineElement.dataset.active = String(active);

    let matchedInline = false;
    for (const { preset, button } of this.inlinePresets) {
      const selected = durationRangesEqual(displayedRange, preset.range);
      if (selected) matchedInline = true;
      button.setAttribute('aria-pressed', String(selected));
    }

    const showCustomBadge = active && !matchedInline;
    this.customGroup.dataset.active = String(showCustomBadge);
    this.moreLabel.textContent = showCustomBadge ? formatDurationRange(displayedRange) : '';
    this.moreLabel.hidden = !showCustomBadge;
    this.customClearButton.hidden = !showCustomBadge;

    if (showCustomBadge) {
      const description = describeDurationRange(displayedRange);
      this.moreTrigger.setAttribute('aria-label', `Edit duration filter: ${description}`);
      this.moreTrigger.title = `${description} — edit range`;
      this.customClearButton.setAttribute('aria-label', `Clear duration filter: ${description}`);
      this.customClearButton.title = `Clear duration (${description})`;
    } else {
      this.moreTrigger.setAttribute('aria-label', 'More durations and custom range');
      this.moreTrigger.title = 'More durations and custom range';
      this.customClearButton.removeAttribute('aria-label');
      this.customClearButton.removeAttribute('title');
    }

    // Popover header & quick preset chips
    this.popoverSummary.textContent = describeDurationRange(displayedRange);
    this.popoverClearButton.hidden = !active;
    for (const { preset, button } of this.popoverPresets) {
      button.setAttribute('aria-pressed', String(durationRangesEqual(displayedRange, preset.range)));
    }

    // Dual-thumb stepped slider
    const [minIndex, maxIndex] = stops;
    const minPct = (minIndex / MAX_STOP_INDEX) * 100;
    const maxPct = (maxIndex / MAX_STOP_INDEX) * 100;

    this.sliderReadout.textContent = displayedRange ? formatDurationRange(displayedRange) : '0 – ∞';
    this.sliderFill.style.transform = `translateX(${minPct}%) scaleX(${(maxPct - minPct) / 100})`;
    this.sliderFill.dataset.active = String(active);

    this.minThumb.style.left = `${minPct}%`;
    this.minThumb.setAttribute('aria-valuenow', String(minIndex));
    this.minThumb.setAttribute('aria-valuetext', formatStopSpoken(DURATION_STOPS[minIndex] ?? 0, 'min'));
    this.minThumb.dataset.dragging = String(this.activeThumb === 'min');

    this.maxThumb.style.left = `${maxPct}%`;
    this.maxThumb.setAttribute('aria-valuenow', String(maxIndex));
    this.maxThumb.setAttribute('aria-valuetext', formatStopSpoken(DURATION_STOPS[maxIndex] ?? null, 'max'));
    this.maxThumb.dataset.dragging = String(this.activeThumb === 'max');
    this.renderThumbPriority();

    for (let index = 0; index < this.sliderTicks.length; index++) {
      const tick = this.sliderTicks[index];
      const isEndpoint = active && (index === minIndex || index === maxIndex);
      const inSpan = active && index >= minIndex && index <= maxIndex;
      tick.dataset.endpoint = String(isEndpoint);
      tick.dataset.inSpan = String(inSpan);
    }
  }
}
