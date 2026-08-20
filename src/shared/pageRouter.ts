/** Determines which YouTube page the extension is currently on and whether injection should activate. */

/** YouTube page types where the extension can activate. Extend this union as new pages are supported. */
export type YtPageType = 'home' | 'unknown';

const ACTIVE_PAGES: ReadonlySet<YtPageType> = new Set<YtPageType>(['home']);

/** Maps a URL pathname to the corresponding YouTube page type. */
export function resolvePageType(pathname: string): YtPageType {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/') return 'home';
  return 'unknown';
}

/** Returns true if injection logic should run for the given page type. */
export function isActivePage(pageType: YtPageType): boolean {
  return ACTIVE_PAGES.has(pageType);
}
