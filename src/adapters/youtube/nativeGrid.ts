/** Observed home-grid DOM/CSS contract; no inferred dimensions or layout formulas. */
export function readNativeGridGeometry(contents: HTMLElement) {
  // Stop at the first regular video. Native continuations can grow this list;
  // reading every recommendation's layout would make our resize work unbounded.
  for (const card of contents.children) {
    if (!(card instanceof HTMLElement) || card.localName !== 'ytd-rich-item-renderer'
      || !card.querySelector(':scope > #content > yt-lockup-view-model h3 a[href]')) continue;
    const bounds = card.getBoundingClientRect();
    if (bounds.width <= 0) continue;
    const style = getComputedStyle(contents);
    const gap = Number.parseFloat(style.getPropertyValue('--ytd-rich-grid-item-margin'));
    const columns = Number.parseFloat(style.getPropertyValue('--ytd-rich-grid-items-per-row'));
    if (!Number.isFinite(gap) || gap < 0 || !Number.isInteger(columns) || columns < 1) return null;
    const rowWidth = Math.min(contents.clientWidth - gap, columns * (bounds.width + gap) - gap);
    if (rowWidth <= 0) return null;
    return { reference: card, width: bounds.width, height: bounds.height, gap, columns, rowWidth,
      direction: style.direction, topPadding: Number.parseFloat(style.paddingTop) || 0 };
  }
  return null;
}
