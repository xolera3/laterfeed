import { SESSION_INFO_EVENT, SESSION_INFO_REQUEST_EVENT, emit } from '../../shared/bridge';
import type { SessionInfo, YtWindow } from '../../shared/types';
import { logger } from '../../shared/logger';
import * as v from 'valibot';
import { DataSyncIdSchema, SessionInfoSchema } from '../../shared/schemas';
import type { PageSessionInfo } from '../../shared/pageSession';

const win = window as unknown as YtWindow;

// Verified against the project's 2026-10-22 YouTube capture.
const InitialSessionSchema = v.object({
  responseContext: v.object({
    mainAppWebResponseContext: v.object({
      loggedOut: v.boolean(),
      datasyncId: v.optional(DataSyncIdSchema),
    }),
    webResponseContextExtensionData: v.optional(v.object({
      ytConfigData: v.optional(v.object({
        sessionIndex: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
      })),
    })),
  }),
});

/** The payload identifies its own profile; missing fields are not logout evidence. */
export function extractSessionInfoFromInitialData(data: unknown): SessionInfo | null {
  const parsed = v.safeParse(InitialSessionSchema, data);
  if (!parsed.success) return null;
  const context = parsed.output.responseContext;
  if (context.mainAppWebResponseContext.loggedOut) return { sessionIndex: null };
  const sessionIndex = context.webResponseContextExtensionData?.ytConfigData?.sessionIndex;
  const dataSyncId = context.mainAppWebResponseContext.datasyncId;
  if (sessionIndex === undefined || !Number.isSafeInteger(sessionIndex) || !dataSyncId) return null;
  return { sessionIndex, dataSyncId };
}

/**
 * Safely extracts and normalizes session info from YouTube's window.ytcfg object.
 * Returns null while identity is incomplete; only explicit LOGGED_IN=false is logout.
 */
export function extractSessionInfoFromYtcfg(
  ytcfg: { get?: (key: string) => unknown } | null | undefined,
): SessionInfo | null {
  if (!ytcfg || typeof ytcfg.get !== 'function') {
    return null;
  }

  try {
    if (ytcfg.get('LOGGED_IN') === false) return { sessionIndex: null };
    const rawIndex = ytcfg.get('SESSION_INDEX');
    const rawDelegated = ytcfg.get('DELEGATED_SESSION_ID');
    // Captured ytcfg contract: docs/decisions.md#0006-profile-settings-by-full-youtube-datasync-identity.
    const rawDataSyncId = ytcfg.get('DATASYNC_ID');
    const rawAccountName = ytcfg.get('USER_ACCOUNT_NAME');

    if (rawIndex != null && typeof rawIndex !== 'string' && typeof rawIndex !== 'number') return null;
    if (rawIndex == null || rawIndex === '') return null;
    const sessionIndex = Number(rawIndex);
    if (!Number.isSafeInteger(sessionIndex) || sessionIndex < 0) return null;
    const delegatedSessionId = typeof rawDelegated === 'string' && rawDelegated !== '' ? rawDelegated : undefined;
    const dataSyncId = typeof rawDataSyncId === 'string' && rawDataSyncId.trim() !== '' ? rawDataSyncId : undefined;
    const accountName = typeof rawAccountName === 'string' && rawAccountName.trim() !== '' ? rawAccountName : undefined;
    if (!dataSyncId) return null;
    const parsed = v.safeParse(SessionInfoSchema, { sessionIndex, delegatedSessionId,
      ...(dataSyncId ? { dataSyncId } : {}), ...(accountName ? { accountName } : {}) });
    return parsed.success ? parsed.output : null;
  } catch {
    logger.warn('Unable to read current YouTube profile configuration.');
    return null;
  }
}

let lastSession = '';
let initialDataSession: SessionInfo | null = null;

/** Shared document identity for reporting and cache eligibility. Never read the intercepted getter here. */
export function getCurrentSessionInfo(): PageSessionInfo | null {
  const configSession = extractSessionInfoFromYtcfg(win.ytcfg);
  if (!initialDataSession) return configSession ? { ...configSession, routingReady: true } : null;
  if (initialDataSession.sessionIndex === null) return { ...initialDataSession, routingReady: true };
  if (configSession?.dataSyncId === initialDataSession.dataSyncId
    && configSession?.sessionIndex === initialDataSession.sessionIndex) {
    return { ...configSession, ...initialDataSession, routingReady: true };
  }
  // The payload does not contain DELEGATED_SESSION_ID. Its absence in an unready
  // config must not be committed as personal-account routing or start a wrong sync.
  return { ...initialDataSession, routingReady: false };
}

export function dispatchSessionInfo(initialData?: unknown, force = false): void {
  if (initialData !== undefined) initialDataSession = extractSessionInfoFromInitialData(initialData);
  const session = getCurrentSessionInfo();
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
  // Stay subscribed so a reloaded isolated script (e.g. Firefox extension update) can re-handshake.
  document.addEventListener(SESSION_INFO_REQUEST_EVENT, () => dispatchSessionInfo(undefined, true));
  dispatchSessionInfo();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => dispatchSessionInfo(), { once: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') dispatchSessionInfo(undefined, true);
  });
}
