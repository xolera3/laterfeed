import { isPainted, readVisibleHomeChips } from './homeReadiness';

const CONTROL = 'button, a[href], input, select, [role="button"], [role="link"], [role="tab"]';
const PLACEMENT_TOLERANCE = 1;
const CHIP_BAR = 'ytd-feed-filter-chip-bar-renderer';

function layerAbove(hits: readonly Element[]): number {
  const ancestors = new Set<Element>();
  for (const hit of hits) {
    for (let ancestor: Element | null = hit; ancestor && !ancestors.has(ancestor); ancestor = ancestor.parentElement) {
      ancestors.add(ancestor);
    }
  }
  let layer = 3;
  for (const ancestor of ancestors) {
    const zIndex = Number(getComputedStyle(ancestor).zIndex);
    if (Number.isInteger(zIndex)) layer = Math.max(layer, zIndex + 1);
  }
  return layer;
}

function isAtSearchTriggerEdge(): boolean {
  return window.scrollY <= PLACEMENT_TOLERANCE;
}

export function resetHorizontalSearchTrigger(root: HTMLElement): void {
  root.style.removeProperty('--ytwl-search-trigger-left');
  root.style.removeProperty('--ytwl-search-trigger-top');
  root.style.removeProperty('--ytwl-search-trigger-layer');
}

/** Tracks document scroll-edge and chip-bar scroll-start transitions that affect trigger parking. */
export function observeSearchTriggerEnvironment(
  root: HTMLElement,
  signal: AbortSignal,
  onInvalidated: () => void,
): { sync(): void } {
  let atTop = isAtSearchTriggerEdge();
  let observedBar: Element | null = null;
  let chipObserver: MutationObserver | null = null;

  const syncChipBar = (): void => {
    if (signal.aborted) return;
    const bar = root.parentElement?.querySelector(CHIP_BAR) ?? null;
    if (bar === observedBar) return;
    chipObserver?.disconnect();
    chipObserver = null;
    observedBar = bar;
    if (!bar) return;
    chipObserver = new MutationObserver(onInvalidated);
    chipObserver.observe(bar, { attributes: true, attributeFilter: ['at-start'] });
  };

  window.addEventListener('scroll', () => {
    const next = isAtSearchTriggerEdge();
    if (next === atTop) return;
    atTop = next;
    onInvalidated();
  }, { passive: true, signal });

  signal.addEventListener('abort', () => {
    chipObserver?.disconnect();
    chipObserver = null;
    observedBar = null;
  }, { once: true });

  syncChipBar();
  return {
    sync() {
      atTop = isAtSearchTriggerEdge();
      syncChipBar();
    },
  };
}

/** Align the owned search control with the measured gap before YouTube's clipped chip tabs. */
export function positionHorizontalSearchTrigger(root: HTMLElement, trigger: HTMLElement): void {
  const reset = (): void => resetHorizontalSearchTrigger(root);

  // Keep the raised placement within the native header band at the top of
  // Home. Once scrolled, the trigger travels with the row in its own layer.
  if (!isAtSearchTriggerEdge()) {
    reset();
    return;
  }
  const chips = root.parentElement && readVisibleHomeChips(root.parentElement);
  const clip = chips?.tablist.parentElement;
  if (!chips || !clip || getComputedStyle(clip).overflowX !== 'hidden') {
    reset();
    return;
  }
  const leftArrow = chips.bar.querySelector('#left-arrow');
  if (leftArrow && isPainted(leftArrow)) {
    reset();
    return;
  }

  const rootRect = root.getBoundingClientRect();
  const clipRect = clip.getBoundingClientRect();
  const barRect = chips.bar.getBoundingClientRect();
  const { width, height } = trigger.getBoundingClientRect();
  const left = clipRect.left - width;
  const top = clipRect.top + (clipRect.height - height) / 2;
  // Park in the chip bar only when our container sits directly below it (no doodle/banner gap).
  if (width <= 0 || height <= 0 || rootRect.width <= 0 || clipRect.width <= 0
    || left < barRect.left - PLACEMENT_TOLERANCE || top < barRect.top
    || top + height > barRect.bottom || Math.abs(rootRect.top - barRect.bottom) > PLACEMENT_TOLERANCE) {
    reset();
    return;
  }

  // The guide can extend into the bar inset. Only use the spot if our button
  // can fit beside the clipped chips without covering a native control.
  const points = [
    [left + width / 2, top + height / 2],
    [left + 1, top + 1], [left + width - 1, top + 1],
    [left + 1, top + height - 1], [left + width - 1, top + height - 1],
  ];
  const nativeStacks = points.map(([x, y]) => document.elementsFromPoint(x, y)
    .filter(element => !root.contains(element)));
  if (nativeStacks.some(stack => stack.some(element => element.closest(CONTROL)))) {
    reset();
    return;
  }

  root.style.setProperty('--ytwl-search-trigger-left', `${left - rootRect.left}px`);
  root.style.setProperty('--ytwl-search-trigger-top', `${top - rootRect.top}px`);
  root.style.setProperty('--ytwl-search-trigger-layer', String(layerAbove(nativeStacks.map(([topmost]) => topmost).filter(Boolean))));
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  if (hit !== trigger) reset();
}
