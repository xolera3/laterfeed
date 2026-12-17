import { Innertube, Constants, ClientType, Log } from 'youtubei.js/web';
import type { SessionInfo } from '../../shared/types';
import { logger } from '../../shared/logger';
import { InnertubeStorageCache } from './innertubeCache';
import { getEffectiveClientVersion } from './remoteConfig';
import { findSapisidCookie } from '../../shared/authCookies';

const NETWORK_TIMEOUT_MS = 30_000;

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
  const cookie = await findSapisidCookie();
  if (cookie) return `SAPISID=${cookie.value}`;

  throw new Error('Authentication missing: No SAPISID cookie found');
}

const DEFAULT_MWEB_VERSION = Constants.CLIENTS.MWEB.VERSION;
const DEFAULT_WEB_VERSION = Constants.CLIENTS.WEB.VERSION;
let configuredClientVersion: string | null = null;

function applyInnertubeOverrides(clientVersion: string): void {
  Log.setLevel(Log.Level.WARNING);
  if (clientVersion !== configuredClientVersion) {
    configuredClientVersion = clientVersion;
    // RULE EXCEPTION: youtubei.js exposes these compatibility values as readonly
    // but does not provide a public per-client version configuration API.
    (Constants.CLIENTS.MWEB as { VERSION: string }).VERSION = clientVersion;
    // Remote config versions share YouTube's 2.YYYYMMDD.XX.YY format across MWEB and WEB.
    // Keep youtubei.js's built-in WEB version when falling back to the default MWEB version.
    (Constants.CLIENTS.WEB as { VERSION: string }).VERSION =
      clientVersion !== DEFAULT_MWEB_VERSION ? clientVersion : DEFAULT_WEB_VERSION;
    logger.debug(`[InnertubeClient] Configured clientVersion: ${clientVersion}`);
  }
}

const innertubeCache = new InnertubeStorageCache();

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
  playlistId: string | undefined,
  signal: AbortSignal,
  clientType: ClientType = ClientType.MWEB,
): Promise<Innertube> {
  const referer = playlistId
    ? `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`
    : 'https://www.youtube.com/feed/playlists';
  applyInnertubeOverrides(await getEffectiveClientVersion());
  return Innertube.create({
    retrieve_player: false,
    retrieve_innertube_config: false,
    cache: innertubeCache,
    enable_session_cache: true,
    // MWEB yields high-quality thumbnails for playlist items; FEplaylist_aggregation requires WEB on www.youtube.com.
    client_type: clientType,
    cookie: sapisidCookie,
    account_index: sessionInfo.sessionIndex ?? undefined,
    on_behalf_of_user: sessionInfo.delegatedSessionId,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      // Library already sets: Authorization (SAPISIDHASH), X-Goog-Authuser,
      // X-Goog-PageId, credentials:'include'. We only add browser-context
      // headers that the library skips (it only sets Origin on server-side).
      const headers = new Headers(init?.headers);
      headers.set('Origin', 'https://www.youtube.com');
      headers.set('Referer', referer);
      headers.set('X-Origin', 'https://www.youtube.com');
      headers.set('X-Youtube-Bootstrap-Logged-In', 'true');

      const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      // Native composition remains connected while youtubei.js reads the body
      // after fetch resolves at headers. No response buffering or early cleanup.
      const requestAbortSignal = AbortSignal.any([
        signal,
        ...(requestSignal ? [requestSignal] : []),
        AbortSignal.timeout(NETWORK_TIMEOUT_MS),
      ]);
      const requestPath = getRequestPath(input);

      try {
        const response = await fetch(input, { ...init, headers, signal: requestAbortSignal });
        if (!response.ok) {
          logger.warn(`API responded with ${response.status} ${response.statusText} for ${requestPath}`);
        }
        return response;
      } catch (err) {
        if (!signal.aborted) {
          logger.error(`Network error for ${requestPath}:`, err);
        }
        throw err;
      }
    },
  });
}
