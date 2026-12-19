import type { YtFeedItem } from '../../shared/types';

function readGridData(grid: HTMLElement) {
  const data = 'data' in grid ? grid.data : undefined;
  return data && typeof data === 'object' && 'targetId' in data && 'contents' in data ? data : null;
}

export function reloadNativeGrid(grid: HTMLElement, targetId: string, items: YtFeedItem[]): boolean {
  if (readGridData(grid)?.targetId !== targetId) return false;
  grid.dispatchEvent(new CustomEvent('yt-action', {
    bubbles: true,
    composed: true,
    detail: {
      actionName: 'yt-reload-continuation-items-command',
      optionalAction: true,
      args: [{
        reloadContinuationItemsCommand: { targetId, slot: 'RELOAD_CONTINUATION_SLOT_BODY', continuationItems: items },
      }],
      returnValue: [],
    },
  }));
  // The observed BODY handler sets this exact array synchronously (see the Home grid contract).
  const data = readGridData(grid);
  return data?.targetId === targetId && data.contents === items;
}

/** Measure leading space before the first visible grid item, resilient to padding/margin/gap changes. */
export function readNativeLeadingSpace(contents: HTMLElement, precedingSibling?: HTMLElement): number {
  const style = getComputedStyle(contents);
  const cssLeading = (Number.parseFloat(style.marginTop) || 0) + (Number.parseFloat(style.paddingTop) || 0);
  const contentsRect = contents.getBoundingClientRect();
  if (contentsRect.height > 0) {
    const prevRect = precedingSibling?.getBoundingClientRect();
    const topEdge = prevRect && prevRect.width > 0 ? prevRect.bottom : contentsRect.top - (Number.parseFloat(style.marginTop) || 0);
    for (const child of contents.children) {
      if (!(child instanceof HTMLElement)) continue;
      const childRect = child.getBoundingClientRect();
      if (childRect.height <= 0) continue;
      const measured = childRect.top - topEdge;
      if (Number.isFinite(measured)) return Math.max(0, measured);
    }
  }
  return Math.max(0, cssLeading);
}

const REGULAR_CARD_LINK = ':scope > yt-lockup-view-model h3 a[href], :scope > #content > yt-lockup-view-model h3 a[href]';

/** Observed home-grid DOM/CSS contract; no inferred dimensions or layout formulas. */
export function readNativeGridGeometry(contents: HTMLElement) {
  // Stop at the first regular video. Native continuations can grow this list;
  // reading every recommendation's layout would make our resize work unbounded.
  for (const card of contents.children) {
    if (!(card instanceof HTMLElement) || card.localName !== 'ytd-rich-item-renderer'
      || !card.querySelector(REGULAR_CARD_LINK)) continue;
    const bounds = card.getBoundingClientRect();
    if (bounds.width <= 0) continue;
    const style = getComputedStyle(contents);
    const gap = Number.parseFloat(style.getPropertyValue('--ytd-rich-grid-item-margin'));
    const columns = Number.parseFloat(style.getPropertyValue('--ytd-rich-grid-items-per-row'));
    if (!Number.isFinite(gap) || gap < 0 || !Number.isInteger(columns) || columns < 1) return null;
    const rowWidth = Math.min(contents.clientWidth - gap, columns * (bounds.width + gap) - gap);
    if (rowWidth <= 0) return null;
    return { reference: card, width: bounds.width, height: bounds.height, gap, columns, rowWidth,
      direction: style.direction, topPadding: readNativeLeadingSpace(contents) };
  }
  return null;
}
