import { Innertube, Constants, ClientType, Log } from 'youtubei.js/web';
import type { SessionInfo } from '../../shared/types';
import { logger } from '../../shared/logger';
import { InnertubeStorageCache } from './innertubeCache';
import { getEffectiveClientVersion } from './remoteConfig';

const NETWORK_TIMEOUT_MS = 30_000;

const SAPISID_COOKIE_CANDIDATES = [
  '__Secure-3PAPISID',
  '__Secure-1PAPISID',
  '__Secure-PAPISID',
  'SAPISID',
  'APISID',
] as const;

/**
 * Fetches the SAPISID cookie (or modern __Secure-* variants) needed by youtubei.js
 * to compute `Authorization: SAPISIDHASH`. The browser's cookie jar delivers
 * the full session (SID, HSID, SSID, etc.) via `credentials: 'include'`.
 *
 * WHY not getAll: (1) SAPISID is the only cookie the library reads from the
 * string — everything else was forwarded as a `Cookie:` header, which is a
 * forbidden request-header in browser `fetch()` and gets silently stripped.
 * (2) Avoids holding all session tokens in service-worker memory.
 */
export async function buildSapisidCookie(): Promise<string> {
  for (const name of SAPISID_COOKIE_CANDIDATES) {
    const cookie = await chrome.cookies.get({
      url: 'https://www.youtube.com',
      name,
    });
    if (cookie?.value) {
      return `SAPISID=${cookie.value}`;
    }
  }

  throw new Error('Authentication missing: No SAPISID cookie found');
}

let configuredClientVersion: string | null = null;

function applyInnertubeOverrides(clientVersion?: string): void {
  Log.setLevel(Log.Level.WARNING);
  if (clientVersion && clientVersion !== configuredClientVersion) {
    configuredClientVersion = clientVersion;
    // RULE EXCEPTION: youtubei.js exposes this compatibility value as readonly
    // but does not provide a public per-client version configuration API.
    (Constants.CLIENTS.MWEB as { VERSION: string }).VERSION = clientVersion;
    logger.debug(`[InnertubeClient] Configured MWEB clientVersion: ${clientVersion}`);
  }
}

const innertubeCache = new InnertubeStorageCache();

interface RequestAbortScope {
  signal: AbortSignal;
  timedOut(): boolean;
  dispose(): void;
}

function createRequestAbortScope(
  syncSignal: AbortSignal,
  requestSignal: AbortSignal | null | undefined,
): RequestAbortScope {
  const controller = new AbortController();
  const signals = requestSignal ? [syncSignal, requestSignal] : [syncSignal];
  let timeoutTriggered = false;

  const abort = () => controller.abort();
  for (const signal of signals) {
    if (signal.aborted) {
      abort();
      break;
    }
    signal.addEventListener('abort', abort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    timeoutTriggered = true;
    abort();
  }, NETWORK_TIMEOUT_MS);

  return {
    signal: controller.signal,
    timedOut: () => timeoutTriggered,
    dispose: () => {
      clearTimeout(timeoutId);
      for (const signal of signals) {
        signal.removeEventListener('abort', abort);
      }
    },
  };
}

function getRequestPath(input: RequestInfo | URL): string {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    return new URL(url).pathname;
  } catch {
    return 'unknown request';
  }
}

/**
 * Creates an authenticated Innertube client for fetching Watch Later.
 *
 * WHY MWEB over WEB: Desktop WEB returns 100 videos per page but with lower-quality
 * thumbnails than required by the desktop homepage feed. MWEB returns 20 items per
 * page but delivers high-resolution thumbnails, ensuring crisp feed card previews.
 *
 * Auth flow: youtubei.js extracts SAPISID from the cookie string, computes
 * `Authorization: SAPISIDHASH <ts>_<sha1>`, and sets `X-Goog-Authuser` /
 * `X-Goog-PageId` headers internally. Session cookies reach YouTube via the
 * browser's cookie jar (`credentials: 'include'`, also set by the library).
 *
 * The custom fetch wrapper only adds headers the library doesn't set in a
 * browser context: Origin, Referer, X-Origin, X-Youtube-Bootstrap-Logged-In.
 */
export async function createWatchLaterClient(
  sapisidCookie: string,
  sessionInfo: SessionInfo,
  playlistId: string,
  signal: AbortSignal,
  clientVersion?: string,
): Promise<Innertube> {
  const version = clientVersion ?? (await getEffectiveClientVersion());
  applyInnertubeOverrides(version);
  return Innertube.create({
    retrieve_player: false,
    retrieve_innertube_config: false,
    cache: innertubeCache,
    enable_session_cache: true,
    // MWEB yields high-quality thumbnails (unlike WEB's 100 low-quality items).
    client_type: ClientType.MWEB,
    cookie: sapisidCookie,
    account_index: sessionInfo.sessionIndex ?? undefined,
    on_behalf_of_user: sessionInfo.delegatedSessionId,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      // Library already sets: Authorization (SAPISIDHASH), X-Goog-Authuser,
      // X-Goog-PageId, credentials:'include'. We only add browser-context
      // headers that the library skips (it only sets Origin on server-side).
      const headers = new Headers(init?.headers);
      headers.set('Origin', 'https://www.youtube.com');
      headers.set('Referer', `https://www.youtube.com/playlist?list=${playlistId}`);
      headers.set('X-Origin', 'https://www.youtube.com');
      headers.set('X-Youtube-Bootstrap-Logged-In', 'true');

      const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      const abortScope = createRequestAbortScope(signal, requestSignal);
      const requestPath = getRequestPath(input);

      try {
        const response = await fetch(input, { ...init, headers, signal: abortScope.signal });
        if (!response.ok) {
          logger.warn(`API responded with ${response.status} ${response.statusText} for ${requestPath}`);
        }
        return response;
      } catch (err) {
        if (abortScope.timedOut()) {
          const timeoutError = new Error(`Network request timed out after ${NETWORK_TIMEOUT_MS}ms`);
          logger.error(`Network timeout for ${requestPath}:`, timeoutError);
          throw timeoutError;
        }
        if (!signal.aborted) {
          logger.error(`Network error for ${requestPath}:`, err);
        }
        throw err;
      } finally {
        abortScope.dispose();
      }
    },
  });
}
