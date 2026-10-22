/** One visible page with one page of overscan on either side. */
export function horizontalWindow(total: number, offset: number, pitch: number, columns: number) {
  const first = Math.max(0, Math.floor(offset / pitch));
  const start = Math.max(0, first - columns);
  return { start, end: Math.min(total, first + columns * 2) };
}

/** null leaves wheel handling to the browser (including page scroll at edges). */
export function horizontalWheelDelta(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  offset: number,
  maximum: number,
  pageWidth: number,
): number | null {
  if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return null;
  const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageWidth : 1;
  const delta = event.deltaY * multiplier;
  const next = Math.max(0, Math.min(maximum, offset + delta));
  return Math.abs(next - offset) > 0.5 ? next - offset : null;
}
