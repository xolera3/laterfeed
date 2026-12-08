const CHIP_BAR = 'ytd-feed-filter-chip-bar-renderer';
const SEARCH_CONTROL = '[role="search"] [role="combobox"], #search-button-narrow button';

function isPainted(element: Element): boolean {
  if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0;
}

export function readVisibleHomeChips(container: Element) {
  const bar = container.querySelector(CHIP_BAR);
  const tablist = bar?.querySelector('[role="tablist"]');
  const firstTab = tablist?.querySelector('[role="tab"]');
  if (!bar || !tablist || !firstTab?.textContent?.trim() || !isPainted(firstTab)) return null;
  return { bar, tablist };
}

export function hasRenderedHomeMasthead(container: Element): boolean {
  const masthead = container.querySelector('ytd-masthead');
  if (!masthead) return false;
  const logo = masthead.querySelector('ytd-topbar-logo-renderer a[href]');
  return Boolean(logo && isPainted(logo)
    && Array.from(masthead.querySelectorAll(SEARCH_CONTROL)).some(isPainted)
    && Array.from(masthead.querySelectorAll('#end #buttons :is(button, a[href])')).some(isPainted));
}

export function hasSettledVisibleRecommendation(reference: Element): boolean {
  const { top, bottom } = reference.getBoundingClientRect();
  if (top >= window.innerHeight || bottom <= 0) return true;
  const image = reference.querySelector('yt-thumbnail-view-model img');
  // An unavailable thumbnail is settled too. A blank image with no selected source is still initializing.
  return Boolean(image instanceof HTMLImageElement && image.complete && image.currentSrc);
}
