/** Shared constants and themed SVG icon helper for the "Move to archive playlist" card/menu action. */

export const MOVE_TO_ARCHIVE_LABEL = 'Move to archive playlist';
export const MOVED_TO_ARCHIVE_LABEL = 'Moved to archive playlist';
export const MOVE_MENU_TARGET_ID_PREFIX = 'ytwl-move-to-archive:';

export function buildArchiveIconUrl(strokeColor: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">` +
    '<path d="M3.5 6.75a1.5 1.5 0 0 1 1.5-1.5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5Z"/>' +
    '<path d="M9.5 13.25h5"/>' +
    '<path d="m12.5 11 2.25 2.25-2.25 2.25"/>' +
    '</svg>';
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
