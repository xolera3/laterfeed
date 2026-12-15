const CHIP_BAR = 'ytd-feed-filter-chip-bar-renderer';
const SEARCH_CONTROL = '[role="search"] [role="combobox"], #search-button-narrow button';

export const HOME_READINESS_TIMEOUT_MS = 3000;

const HOME_CONTROL_MUTATIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['class', 'hidden', 'role', 'style'],
};

export function isPainted(element: Element): boolean {
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0;
}

export function readVisibleHomeChips(container: Element) {
  const legacyBar = container.querySelector(CHIP_BAR);
  const tablist = (legacyBar ?? container).querySelector('[role="tablist"]');
  const firstTab = tablist?.querySelector('[role="tab"]');
  if (!tablist || !firstTab?.textContent?.trim() || !isPainted(firstTab)) return null;
  const bar = legacyBar ?? tablist.parentElement ?? tablist;
  return { bar, tablist };
}

function hasRenderedHomeMasthead(container: Element): boolean {
  const masthead = container.querySelector('ytd-masthead') ?? container;
  const logo = masthead.querySelector('ytd-topbar-logo-renderer a[href], a#logo[href], a[href="/"]');
  const endActions = masthead.querySelectorAll('#end #buttons :is(button, a[href]), #end :is(button, a[href])');
  return Boolean(logo && isPainted(logo)
    && Array.from(masthead.querySelectorAll(SEARCH_CONTROL)).some(isPainted)
    && Array.from(endActions).some(isPainted));
}

function hasSettledVisibleRecommendation(reference: Element): boolean {
  const { top, bottom } = reference.getBoundingClientRect();
  if (top >= window.innerHeight || bottom <= 0) return true;
  const image = reference.querySelector('yt-thumbnail-view-model img');
  // An unavailable thumbnail is settled too. A blank image with no selected source is still initializing.
  return Boolean(image instanceof HTMLImageElement && image.complete && image.currentSrc);
}

/** Observes masthead, chip header and optional reference once per node instance. */
export function observeHomeReadinessTargets(
  observer: MutationObserver,
  observed: WeakSet<Node>,
  grid: Element,
  reference?: Element | null,
): void {
  const watch = (target: Element | null | undefined, options: MutationObserverInit): void => {
    if (!target || observed.has(target)) return;
    observed.add(target);
    observer.observe(target, options);
  };
  watch(document.getElementById('masthead-container'), HOME_CONTROL_MUTATIONS);
  watch(grid.querySelector(':scope > #header'), HOME_CONTROL_MUTATIONS);
  watch(reference, { childList: true, subtree: true });
}

export function isHomeControlsReady(grid: Element, reference?: Element | null): boolean {
  const masthead = document.getElementById('masthead-container');
  const header = grid.querySelector(':scope > #header');
  return Boolean(
    masthead && hasRenderedHomeMasthead(masthead)
    && header && readVisibleHomeChips(header)
    && (!reference || hasSettledVisibleRecommendation(reference)),
  );
}

export function observeHomeOwnership(home: HTMLElement, grid: HTMLElement, onChange: () => void): MutationObserver {
  const observer = new MutationObserver(onChange);
  observer.observe(grid, { childList: true });
  if (grid.parentElement && grid.parentElement !== home) observer.observe(grid.parentElement, { childList: true });
  observer.observe(home, { childList: true, attributes: true, attributeFilter: ['hidden', 'page-subtype'] });
  if (home.parentElement) observer.observe(home.parentElement, { childList: true });
  return observer;
}
