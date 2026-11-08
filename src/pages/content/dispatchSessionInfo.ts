import { SESSION_INFO_EVENT, emit } from '../../shared/bridge';
import type { SessionInfo, YtWindow } from '../../shared/types';
import { logger } from '../../shared/logger';
import * as v from 'valibot';
import { SessionInfoSchema } from '../../shared/schemas';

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

  try {
    const rawIndex = ytcfg.get('SESSION_INDEX');
    const rawDelegated = ytcfg.get('DELEGATED_SESSION_ID');
    // Captured ytcfg contract: docs/decisions.md#0006-profile-settings-by-full-youtube-datasync-identity.
    const rawDataSyncId = ytcfg.get('DATASYNC_ID');
    const rawAccountName = ytcfg.get('USER_ACCOUNT_NAME');

    if (rawIndex != null && typeof rawIndex !== 'string' && typeof rawIndex !== 'number') return null;
    const sessionIndex = rawIndex != null && rawIndex !== '' ? Number(rawIndex) : null;
    if (sessionIndex !== null && (!Number.isSafeInteger(sessionIndex) || sessionIndex < 0)) return null;
    const delegatedSessionId = typeof rawDelegated === 'string' && rawDelegated !== '' ? rawDelegated : undefined;
    const dataSyncId = sessionIndex !== null && typeof rawDataSyncId === 'string' && rawDataSyncId.trim() !== '' ? rawDataSyncId : undefined;
    const accountName = sessionIndex !== null && typeof rawAccountName === 'string' && rawAccountName.trim() !== '' ? rawAccountName : undefined;
    const parsed = v.safeParse(SessionInfoSchema, { sessionIndex, delegatedSessionId,
      ...(dataSyncId ? { dataSyncId } : {}), ...(accountName ? { accountName } : {}) });
    return parsed.success ? parsed.output : null;
  } catch {
    logger.warn('Unable to read current YouTube profile configuration.');
    return null;
  }
}

let lastSession = '';

export function dispatchSessionInfo(force = false): void {
  const session = extractSessionInfoFromYtcfg(win.ytcfg);
  if (!session) {
    // At document_start the inline config may not have executed yet.
    return;
  }

  const key = JSON.stringify(session);
  if (!force && key === lastSession) return;
  lastSession = key;
  emit(SESSION_INFO_EVENT, session);
  logger.debug('Dispatched current YouTube profile.');
}

export function initSessionTracking(): void {
  dispatchSessionInfo();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => dispatchSessionInfo(), { once: true });
  }
  window.addEventListener('yt-page-data-fetched', () => dispatchSessionInfo(), { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') dispatchSessionInfo(true);
  });
}
