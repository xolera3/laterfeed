import type { BridgePayload } from '../../shared/types';
import { logger } from '../../shared/logger';

let recoveryTriggered = false;

export function observeMissedFirstRender(bridgeData: BridgePayload | null): void {
  // Only observe when the cache is truly ready — if cacheStatus is pending-sync or
  // synced-empty there are no Watch Later cards to look for, so firing a reload would
  // be wrong and disruptive.
  if (recoveryTriggered || !bridgeData || bridgeData.cacheStatus !== 'ready') return;

  const watchLaterIds = new Set(bridgeData.videos.map((v) => v.id));
  const observer = new MutationObserver((_mutations, obs) => {
    const grid = document.querySelector('ytd-rich-grid-renderer');
    if (!grid) return;

    if (hasWatchLaterCardInGrid(grid, watchLaterIds)) {
      obs.disconnect();
      return;
    }

    recoveryTriggered = true;
    obs.disconnect();
    triggerNativeFeedRecovery();
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), 5000);
}

function hasWatchLaterCardInGrid(grid: Element, videoIds: Set<string>): boolean {
  const links = grid.querySelectorAll<HTMLAnchorElement>('a[href*="/watch"]');
  for (const link of links) {
    const href = link.getAttribute('href');
    if (!href) continue;
    const url = safeParseUrl(href);
    if (url && videoIds.has(url.searchParams.get('v') ?? '')) return true;
  }
  return false;
}

function safeParseUrl(href: string): URL | null {
  try {
    return new URL(href, window.location.origin);
  } catch {
    return null;
  }
}

function triggerNativeFeedRecovery(): void {
  logger.warn('Initial feed rendered before bridge data arrived; requesting native YouTube feed recovery.');
  window.dispatchEvent(new CustomEvent('yt-navigate-reload'));
  document.dispatchEvent(new CustomEvent('yt-navigate-reload'));
}
