import type { DurationRange } from './horizontalRowSearch';

interface DurationSegment {
  readonly minMinutes: number;
  readonly maxMinutes: number | null;
  readonly ariaLabel: string;
}

const DURATION_SEGMENTS: readonly DurationSegment[] = [
  { minMinutes: 0, maxMinutes: 5, ariaLabel: 'Up to 5 minutes' },
  { minMinutes: 5, maxMinutes: 10, ariaLabel: '5 to 10 minutes' },
  { minMinutes: 10, maxMinutes: 20, ariaLabel: '10 to 20 minutes' },
  { minMinutes: 20, maxMinutes: 30, ariaLabel: '20 to 30 minutes' },
  { minMinutes: 30, maxMinutes: 60, ariaLabel: '30 to 60 minutes' },
  { minMinutes: 60, maxMinutes: null, ariaLabel: 'Over 1 hour' },
];

export type BlockRange = readonly [start: number, end: number];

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

function createSmallClearIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ytwl-duration-value-clear');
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

export function durationRangeFromBlocks(blocks: BlockRange | null): DurationRange | null {
  if (!blocks) return null;
  const [start, end] = blocks;
  if (start <= 0 && end >= DURATION_SEGMENTS.length - 1) return null;
  const first = DURATION_SEGMENTS[start];
  const last = DURATION_SEGMENTS[end];
  if (!first || !last) return null;
  return { minMinutes: first.minMinutes, maxMinutes: last.maxMinutes };
}

export function formatDurationRange(range: DurationRange | null, emptyLabel = 'Any'): string {
  if (!range) return emptyLabel;
  if (range.minMinutes === 0 && range.maxMinutes !== null) {
    return range.maxMinutes === 60 ? '≤ 1h' : `≤ ${range.maxMinutes}m`;
  }
  if (range.minMinutes > 0 && range.maxMinutes === null) {
    return range.minMinutes === 60 ? '1h+' : `${range.minMinutes}m+`;
  }
  if (range.maxMinutes !== null) {
    return `${range.minMinutes}–${range.maxMinutes}m`;
  }
  return emptyLabel;
}

export function describeDurationRange(range: DurationRange | null): string {
  if (!range) return 'Any duration';
  if (range.minMinutes === 0 && range.maxMinutes !== null) {
    return range.maxMinutes === 60 ? 'Up to 1 hour' : `Up to ${range.maxMinutes} minutes`;
  }
  if (range.minMinutes > 0 && range.maxMinutes === null) {
    return range.minMinutes === 60 ? 'Over 1 hour' : `${range.minMinutes} minutes or longer`;
  }
  if (range.maxMinutes !== null) {
    return `${range.minMinutes} to ${range.maxMinutes} minutes`;
  }
  return 'Any duration';
}

function nextBlocksOnClick(current: BlockRange | null, index: number): BlockRange | null {
  if (!current) return [index, index];
  const [start, end] = current;
  if (start === index && end === index) return null;
  if (index < start) {
    return index === 0 && end === DURATION_SEGMENTS.length - 1 ? null : [index, end];
  }
  if (index > end) {
    return start === 0 && index === DURATION_SEGMENTS.length - 1 ? null : [start, index];
  }
  if (index === start) return [start + 1, end];
  if (index === end) return [start, end - 1];
  return [index, index];
}

function isInRange(range: BlockRange | null, index: number): boolean {
  return range !== null && index >= range[0] && index <= range[1];
}

interface DurationRangeControlOptions {
  signal: AbortSignal;
  showClock?: boolean;
  onChange: (blocks: BlockRange | null) => void;
}

/**
 * YouTube-native segmented duration bar.
 * Pure clicks select, extend, shrink, or clear any contiguous span (with live
 * hover preview of the resulting range); optional pointer drag also sweeps a span.
 */
export class DurationRangeControl {
  readonly element: HTMLDivElement;
  private readonly track: HTMLDivElement;
  private readonly tooltip: HTMLSpanElement;
  private readonly blocks: HTMLButtonElement[] = [];
  private readonly valueButton: HTMLButtonElement;
  private readonly valueLabel: HTMLSpanElement;
  private readonly onChange: (blocks: BlockRange | null) => void;

  private selection: BlockRange | null = null;
  private dragSelection: BlockRange | null | undefined;
  private hoveredIndex: number | null = null;
  private focusedIndex: number | null = null;
  private dragAnchor: number | null = null;
  private dragPointerId: number | null = null;
  private didDrag = false;
  private suppressNextClick = false;
  private suppressClickTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: DurationRangeControlOptions) {
    this.onChange = options.onChange;
    const { signal } = options;

    this.element = document.createElement('div');
    this.element.className = 'ytwl-duration-control';
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Duration');

    if (options.showClock !== false) {
      this.element.append(createClockIcon('ytwl-search-icon ytwl-duration-clock'));
    }

    this.track = document.createElement('div');
    this.track.className = 'ytwl-duration-track';

    for (let index = 0; index < DURATION_SEGMENTS.length; index++) {
      const segment = DURATION_SEGMENTS[index];
      const block = document.createElement('button');
      block.type = 'button';
      block.className = 'ytwl-duration-block';
      block.dataset.index = String(index);
      block.setAttribute('aria-label', segment.ariaLabel);

      block.addEventListener('pointerenter', () => {
        if (this.dragPointerId !== null) return;
        this.hoveredIndex = index;
        this.render();
      }, { signal });

      block.addEventListener('focus', () => {
        if (this.dragPointerId !== null) return;
        let focusVisible = true;
        try {
          focusVisible = block.matches(':focus-visible');
        } catch {
          // Environments without :focus-visible support still show keyboard focus preview.
        }
        if (!focusVisible) return;
        this.focusedIndex = index;
        this.render();
      }, { signal });

      block.addEventListener('blur', () => {
        if (this.focusedIndex !== index) return;
        this.focusedIndex = null;
        this.render();
      }, { signal });

      block.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        this.clearSuppressNextClick();
        this.dragAnchor = index;
        this.dragPointerId = event.pointerId;
        this.didDrag = false;
        this.dragSelection = undefined;
        this.hoveredIndex = null;
        this.focusedIndex = null;
        this.element.dataset.dragging = 'true';
        try {
          this.track.setPointerCapture?.(event.pointerId);
        } catch {
          // Synthetic or already-cancelled pointer events have no active pointer to capture.
        }
      }, { signal });

      block.addEventListener('click', (event) => {
        if (this.suppressNextClick && event.detail > 0) {
          this.clearSuppressNextClick();
          return;
        }
        this.commitSelection(nextBlocksOnClick(this.selection, index));
      }, { signal });

      this.blocks.push(block);
      this.track.append(block);
    }

    this.track.addEventListener('pointerleave', () => {
      if (this.hoveredIndex === null) return;
      this.hoveredIndex = null;
      this.render();
    }, { signal });

    this.track.addEventListener('pointermove', (event) => {
      if (this.dragPointerId !== event.pointerId || this.dragAnchor === null) return;
      const targetIndex = this.indexFromClientX(event.clientX);
      if (targetIndex === null) return;
      if (!this.didDrag && targetIndex === this.dragAnchor) return;
      this.didDrag = true;
      const start = Math.min(this.dragAnchor, targetIndex);
      const end = Math.max(this.dragAnchor, targetIndex);
      this.dragSelection = start === 0 && end === DURATION_SEGMENTS.length - 1 ? null : [start, end];
      this.render();
    }, { signal });

    this.track.addEventListener('pointerup', (event) => {
      if (this.dragPointerId !== event.pointerId || this.dragAnchor === null) return;
      const anchor = this.dragAnchor;
      const dragged = this.didDrag;
      const draggedRange = this.dragSelection;
      this.clearDrag(event.pointerId);
      // Clear after the trailing compatibility click dispatch (macrotask), not in a microtask.
      this.clearSuppressNextClick();
      this.suppressNextClick = true;
      this.suppressClickTimer = setTimeout(() => {
        this.suppressNextClick = false;
        this.suppressClickTimer = undefined;
      }, 0);
      if (dragged) {
        if (draggedRange !== undefined) this.commitSelection(draggedRange);
      } else {
        this.commitSelection(nextBlocksOnClick(this.selection, anchor));
      }
    }, { signal });

    this.track.addEventListener('pointercancel', (event) => {
      if (this.dragPointerId !== event.pointerId) return;
      this.clearDrag(event.pointerId);
    }, { signal });

    signal.addEventListener('abort', () => {
      this.clearSuppressNextClick();
    }, { once: true });

    this.tooltip = document.createElement('span');
    this.tooltip.className = 'ytwl-duration-tooltip';
    this.tooltip.setAttribute('aria-hidden', 'true');
    this.tooltip.hidden = true;
    this.track.append(this.tooltip);

    this.valueButton = document.createElement('button');
    this.valueButton.type = 'button';
    this.valueButton.className = 'ytwl-duration-value';
    this.valueLabel = document.createElement('span');
    this.valueLabel.className = 'ytwl-duration-value-text';
    this.valueButton.append(this.valueLabel, createSmallClearIcon());
    this.valueButton.addEventListener('click', () => {
      if (this.selection === null) return;
      this.commitSelection(null);
    }, { signal });

    this.element.append(this.track, this.valueButton);
    this.render();
  }

  setSelection(blocks: BlockRange | null): void {
    this.selection = blocks;
    this.dragSelection = undefined;
    this.render();
  }

  clearTransientState(): void {
    const pointerId = this.dragPointerId;
    if (pointerId === null && this.hoveredIndex === null && this.focusedIndex === null && this.dragSelection === undefined) {
      return;
    }
    this.hoveredIndex = null;
    this.focusedIndex = null;
    if (pointerId !== null) {
      this.clearDrag(pointerId);
    } else {
      this.dragSelection = undefined;
      this.render();
    }
  }

  private clearSuppressNextClick(): void {
    clearTimeout(this.suppressClickTimer);
    this.suppressClickTimer = undefined;
    this.suppressNextClick = false;
  }

  private clearDrag(pointerId: number): void {
    this.dragPointerId = null;
    this.dragAnchor = null;
    this.didDrag = false;
    this.dragSelection = undefined;
    delete this.element.dataset.dragging;
    try {
      if (this.track.hasPointerCapture?.(pointerId)) {
        this.track.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore stale pointer release after synthetic or cancelled pointer events.
    }
    this.render();
  }

  private commitSelection(next: BlockRange | null): void {
    const unchanged = this.selection === null
      ? next === null
      : next !== null && this.selection[0] === next[0] && this.selection[1] === next[1];
    if (unchanged) return;
    this.selection = next;
    this.render();
    this.onChange(next);
  }

  private indexFromClientX(clientX: number): number | null {
    const rect = this.track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
    return Math.floor(ratio * DURATION_SEGMENTS.length);
  }

  private render(): void {
    const displayed = this.dragSelection !== undefined ? this.dragSelection : this.selection;
    const active = displayed !== null;
    const previewIndex = this.dragPointerId === null ? (this.hoveredIndex ?? this.focusedIndex) : null;
    const previewBlocks = previewIndex !== null
      ? nextBlocksOnClick(displayed, previewIndex)
      : undefined;

    this.element.dataset.active = String(active);
    for (let index = 0; index < this.blocks.length; index++) {
      const block = this.blocks[index];
      const selected = isInRange(displayed, index);
      block.setAttribute('aria-pressed', String(selected));
      block.dataset.selected = String(selected);
      block.dataset.rangeStart = String(displayed !== null && index === displayed[0]);
      block.dataset.rangeEnd = String(displayed !== null && index === displayed[1]);

      if (previewBlocks !== undefined) {
        const inPreview = isInRange(previewBlocks, index);
        block.dataset.preview = !selected && inPreview ? 'add' : selected && !inPreview ? 'remove' : '';
      } else {
        block.dataset.preview = '';
      }
    }

    const range = durationRangeFromBlocks(displayed);
    const hovering = previewBlocks !== undefined && previewIndex !== null;
    this.element.dataset.hovering = String(hovering);
    this.tooltip.hidden = !hovering;
    if (hovering && previewIndex !== null) {
      this.tooltip.textContent = formatDurationRange(durationRangeFromBlocks(previewBlocks), 'Any');
      this.tooltip.style.left = `${((previewIndex + 0.5) / DURATION_SEGMENTS.length) * 100}%`;
    }

    this.valueButton.hidden = !active;
    if (active) {
      const description = describeDurationRange(range);
      this.valueLabel.textContent = formatDurationRange(range);
      this.valueButton.setAttribute('aria-label', `Clear duration filter: ${description}`);
      this.valueButton.title = `Clear duration (${description})`;
    } else {
      this.valueLabel.textContent = '';
      this.valueButton.removeAttribute('aria-label');
      this.valueButton.removeAttribute('title');
    }
  }
}
