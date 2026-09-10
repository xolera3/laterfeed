import { SESSION_INFO_EVENT, emit } from '../../shared/bridge';
import type { SessionInfo, YtWindow } from '../../shared/types';
import { logger } from '../../shared/logger';

const win = window as unknown as YtWindow;

/**
 * Safely extracts and normalizes session info from YouTube's window.ytcfg object.
 * Returns null if ytcfg is not available on the window.
 */
export function extractSessionInfoFromYtcfg(
  ytcfg: { get?: (key: string) => unknown } | null | undefined,
): SessionInfo | null {
  if (!ytcfg || typeof ytcfg.get !== 'function') {
    return null;
  }

  const rawIndex = ytcfg.get('SESSION_INDEX');
  const rawDelegated = ytcfg.get('DELEGATED_SESSION_ID');

  const sessionIndex = rawIndex != null && rawIndex !== '' ? Number(rawIndex) : null;
  const delegatedSessionId = rawDelegated != null && rawDelegated !== '' ? String(rawDelegated) : undefined;

  return { sessionIndex, delegatedSessionId };
}

function dispatchSessionInfo(): void {
  const session = extractSessionInfoFromYtcfg(win.ytcfg);
  if (!session) {
    logger.warn('window.ytcfg is undefined — cannot extract session info.');
    return;
  }

  emit(SESSION_INFO_EVENT, session);
  logger.log('Dispatched session info:', session);
}

export function initSessionTracking(): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', dispatchSessionInfo);
  } else {
    dispatchSessionInfo();
  }
}
