/**
 * Session domain model predicates, equality checks, and sync validation.
 *
 * Session state triad:
 * - `undefined`: Uninitialized (fresh install, YouTube tab not yet opened/refreshed).
 * - `null`: Evaluated anonymous (YouTube page visited, but user is logged out / guest).
 * - `number`: Authenticated account index (e.g. 0, 1).
 */

import * as v from 'valibot';
import { SessionInfoSchema } from './schemas';
import type { SessionInfo } from './types';

function extractIndex(sessionOrIndex: SessionInfo | number | null | undefined): number | null | undefined {
  if (typeof sessionOrIndex === 'object' && sessionOrIndex !== null) {
    return sessionOrIndex.sessionIndex;
  }
  return sessionOrIndex as number | null | undefined;
}

/**
 * Compares two session objects for semantic equality with strict normalization.
 * Handles numeric vs string session indices and trimmed brand account IDs.
 */
export function isSameSession(
  a: SessionInfo | null | undefined,
  b: SessionInfo | null | undefined,
): boolean {
  const aParsed = a ? v.safeParse(SessionInfoSchema, a) : null;
  const bParsed = b ? v.safeParse(SessionInfoSchema, b) : null;
  const aData = aParsed?.success ? aParsed.output : undefined;
  const bData = bParsed?.success ? bParsed.output : undefined;

  const aIndex = aData?.sessionIndex;
  const bIndex = bData?.sessionIndex;
  const aDelegated = aData?.delegatedSessionId?.trim() || undefined;
  const bDelegated = bData?.delegatedSessionId?.trim() || undefined;

  return aIndex === bIndex && aDelegated === bDelegated && aData?.dataSyncId === bData?.dataSyncId;
}

/** Returns true if the session contains an active, authenticated account index. */
export function isSessionAuthenticated(sessionOrIndex: SessionInfo | number | null | undefined): boolean {
  return typeof extractIndex(sessionOrIndex) === 'number';
}

/**
 * Returns true if the extension has not yet encountered an active YouTube tab,
 * meaning session credentials have never been reported to storage.
 */
export function isSessionUninitialized(sessionOrIndex: SessionInfo | number | null | undefined): boolean {
  return extractIndex(sessionOrIndex) === undefined;
}

/**
 * Returns true if a YouTube tab was visited and evaluated, but no active Google/YouTube
 * account was found (guest mode, incognito, or user logged out).
 */
export function isSessionAnonymous(sessionOrIndex: SessionInfo | number | null | undefined): boolean {
  return extractIndex(sessionOrIndex) === null;
}

/**
 * Resolves a user-facing abort or skip reason if the session is not ready for sync operations.
 * Returns null if the session is authenticated.
 */
export function getSessionSyncBlockReason(session: SessionInfo | null | undefined): string | null {
  if (isSessionUninitialized(session)) {
    return 'Please open or refresh YouTube to get started.';
  }
  if (isSessionAnonymous(session)) {
    return 'You are not logged into YouTube.';
  }
  if (!session?.dataSyncId) {
    return 'Please open or refresh YouTube to identify this account.';
  }
  return null;
}
