import * as v from 'valibot';
import { formatValidationIssues } from '../../shared/logFormatter';
import { logger } from '../../shared/logger';
import { StorageAccessError } from '../../shared/storageAccess';
import { LATERFEED_AUTH_CHANGED_KEY, type LaterFeedAuthAction, type LaterFeedAuthError, type LaterFeedAuthResult, type LaterFeedAuthState } from '../../shared/laterfeedAuth';
import type { IdentitySession, IdentityStore } from './identityStore';
import type { ApiError, ApiResult, LaterFeedApi } from '../../shared/laterfeedApi';

type IdentityApi = Pick<LaterFeedApi, 'origin' | 'createAuthAttempt' | 'exchangeCode' | 'getSession' | 'renewSession' | 'revokeSession'>;
type SessionCheck = 'renew-if-due' | 'verify-only';
export type IdentityResult = LaterFeedAuthResult & { renewal?: 'renewed' | { retryAt: number } };
const CallbackParametersSchema = v.object({
  codes: v.strictTuple([v.pipe(v.string(), v.minLength(1), v.maxLength(4096))]),
  states: v.strictTuple([v.pipe(v.string(), v.minLength(1), v.maxLength(128))]),
});
class IdentityError extends Error {
  constructor(readonly code: LaterFeedAuthError) { super(code); }
}
function apiError(error: ApiError): IdentityError {
  const code = error.kind === 'offline' || error.kind === 'invalid-response' || error.kind === 'rate-limited' ? error.kind
    : error.kind === 'rejected' && (error.status === 400 || error.status === 413) ? 'rejected' : 'unavailable';
  return new IdentityError(code);
}
function apiValue<T>(result: ApiResult<T>): T {
  if (!result.ok) throw apiError(result.error);
  return result.value;
}
function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function secret(): string { return base64url(crypto.getRandomValues(new Uint8Array(32))); }
function parseUrl(value: string): URL {
  try { return new URL(value); }
  catch { throw new IdentityError('invalid-response'); }
}
interface IdentityBrowser {
  getRedirectURL(): string;
  launchWebAuthFlow(details: chrome.identity.WebAuthFlowDetails): Promise<string | undefined>;
}

/** Background owns the flow. Restart interrupts unfinished login; only the session persists. */
export class LaterFeedIdentity {
  private busy = false;
  constructor(
    private readonly api: IdentityApi | null,
    private readonly store: IdentityStore,
    private readonly identity: IdentityBrowser,
    private readonly notify: () => Promise<void> = async () => {
      await chrome.storage.session.set({ [LATERFEED_AUTH_CHANGED_KEY]: crypto.randomUUID() });
    },
  ) {}

  private async activeSession(): Promise<IdentitySession | null> {
    const session = await this.store.load();
    return session && Date.parse(session.expiresAt) > Date.now() ? session : null;
  }

  private publicState(session: IdentitySession | null): LaterFeedAuthState {
    return { configured: this.api !== null, busy: this.busy,
      account: session ? { subjectId: session.subjectId, expiresAt: session.expiresAt, email: session.account.email } : null };
  }

  async handle(action: LaterFeedAuthAction, check: SessionCheck = 'renew-if-due'): Promise<IdentityResult> {
    if (!this.api) return action === 'LATERFEED_AUTH_STATE'
      ? { ok: true, state: this.publicState(null) } : { ok: false, error: 'unconfigured' };
    if (action === 'LATERFEED_AUTH_STATE') {
      try { return await this.getState(this.api, check); }
      catch (error) { return this.failure(error); }
    }
    if (this.busy) return { ok: false, error: 'busy' };
    this.busy = true;
    try {
      if (action === 'LATERFEED_SIGN_IN') await this.signIn(this.api);
      else await this.signOut(this.api);
      return { ok: true, state: { ...this.publicState(await this.activeSession()), busy: false } };
    } catch (error) {
      return this.failure(error);
    } finally {
      this.busy = false;
      try { await this.notify(); }
      catch { logger.warn('Could not notify options pages about LaterFeed identity changes'); }
    }
  }

  private failure(error: unknown): { ok: false; error: LaterFeedAuthError } {
    if (error instanceof IdentityError) return { ok: false, error: error.code };
    if (error instanceof v.ValiError) {
      logger.warn('LaterFeed identity validation failed', formatValidationIssues(error.issues));
      return { ok: false, error: 'invalid-response' };
    }
    if (error instanceof StorageAccessError) {
      logger.warn(`LaterFeed identity storage failed (${error.code})`);
      return { ok: false, error: 'storage' };
    }
    // Browser/HTTP exceptions can contain credentials; record the unexpected failure without their text.
    logger.error('Unexpected LaterFeed identity failure', error instanceof Error ? error.name : typeof error);
    return { ok: false, error: 'failed' };
  }

  private async getState(api: IdentityApi, check: SessionCheck): Promise<IdentityResult> {
    const session = await this.store.load();
    const remaining = session ? Date.parse(session.expiresAt) - Date.now() : 0;
    if (!session || this.busy || remaining <= 0) {
      return { ok: true, state: this.publicState(remaining > 0 ? session : null) };
    }
    let renewed = false;
    try {
      if (check === 'renew-if-due' && remaining <= session.renewAfter * 60_000) {
        const renewal = await api.renewSession(session.accessToken);
        if (!renewal.ok) {
          const error = renewal.error;
          if (error.kind === 'unauthorized') {
            await this.store.removeIfCurrent(session.accessToken);
            return { ok: true, state: this.publicState(await this.activeSession()) };
          }
          const retryAt = error.kind === 'rate-limited' ? error.retryAt ?? Date.now()
            : error.kind === 'offline' || error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server' ? Date.now() : undefined;
          return { ...this.failure(apiError(error)), state: this.publicState(await this.activeSession()),
            renewal: retryAt === undefined ? undefined : { retryAt } };
        }
        if (Date.parse(renewal.value.expiresAt) <= Date.now()) throw new IdentityError('invalid-response');
        await this.store.updateRenewalIfCurrent(session.accessToken, renewal.value);
        renewed = true;
      }
      const result = await api.getSession(session.accessToken);
      if (!result.ok && result.error.kind === 'unauthorized') await this.store.removeIfCurrent(session.accessToken);
      else {
        const status = apiValue(result);
        if (status.subjectId !== session.subjectId) throw new IdentityError('invalid-response');
        await this.store.updateStatusIfCurrent(session.accessToken, status);
      }
    } catch (error) {
      if (!(error instanceof IdentityError) && !(error instanceof v.ValiError)) throw error;
      // Show the saved account with the verification error, never grant Plus from it.
      return { ...this.failure(error), state: this.publicState(await this.activeSession()), renewal: renewed ? 'renewed' : undefined };
    }
    // A login/logout can commit while GET is in flight. Return the latest local state.
    return { ok: true, state: this.publicState(await this.activeSession()) };
  }

  private async authorize(url: string, timeoutMs: number): Promise<string> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const callback = await Promise.race([
        this.identity.launchWebAuthFlow({ url, interactive: true })
          .catch((error: unknown) => {
            // Fixed Chromium/Firefox cancellation messages; browser errors may be plain objects.
            // Never log their text, which may include auth URLs.
            const message = typeof error === 'object' && error !== null && 'message' in error ? error.message : undefined;
            if (message === 'The user did not approve access.' || message === 'User cancelled or denied access.') {
              throw new IdentityError('cancelled');
            }
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              throw new IdentityError('offline');
            }
            logger.warn('LaterFeed browser authorization failed before receiving a sign-in callback');
            throw new IdentityError('browser-authorization-failed');
          }),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new IdentityError('expired')), timeoutMs);
        }),
      ]);
      if (!callback) throw new IdentityError('cancelled');
      return callback;
    } finally { clearTimeout(deadline); }
  }

  private async signIn(api: IdentityApi): Promise<void> {
    const returnUri = this.identity.getRedirectURL();
    const verifier = secret();
    const state = secret();
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const attempt = apiValue(await api.createAuthAttempt({ returnUri, codeChallenge: challenge, clientState: state }));
    const authorization = parseUrl(attempt.authorizationUrl);
    if (authorization.origin !== api.origin || authorization.username || authorization.password || authorization.hash) {
      throw new IdentityError('invalid-response');
    }
    // Local waiting is bounded; do not reject a valid attempt because the server clock is ahead.
    const timeoutMs = Math.min(10 * 60_000, Date.parse(attempt.expiresAt) - Date.now());
    if (timeoutMs <= 0) throw new IdentityError('expired');
    const returned = parseUrl(await this.authorize(authorization.href, timeoutMs));
    const expected = new URL(returnUri);
    const { codes, states } = v.parse(CallbackParametersSchema, {
      codes: returned.searchParams.getAll('code'), states: returned.searchParams.getAll('state'),
    });
    if (returned.origin !== expected.origin || returned.pathname !== expected.pathname || returned.hash
      || returned.username || returned.password || states[0] !== state) throw new IdentityError('invalid-response');
    const session = apiValue(await api.exchangeCode({ code: codes[0], codeVerifier: verifier }));
    if (Date.parse(session.expiresAt) <= Date.now()) throw new IdentityError('expired');
    const previous = await this.store.load();
    const plus = previous?.subjectId === session.subjectId ? previous.plus : undefined;
    await this.store.save({ ...session, plus: { activationPending: true, snapshot: plus?.snapshot ?? null, checkout: plus?.checkout ?? null } });
  }

  private async signOut(api: IdentityApi): Promise<void> {
    const session = await this.store.load();
    if (!session) return;
    // A locally expired bearer can still be live after a lost renewal reply.
    const result = await api.revokeSession(session.accessToken);
    if (!result.ok && result.error.kind !== 'unauthorized') {
      const failure = result.error.kind === 'rejected' ? new IdentityError('rejected') : apiError(result.error);
      if (failure.code !== 'unavailable') throw failure;
      // DELETE may have committed before its reply was lost. One read can confirm revocation.
      const status = await api.getSession(session.accessToken);
      if (status.ok || status.error.kind !== 'unauthorized') throw failure;
    }
    await this.store.removeIfCurrent(session.accessToken);
  }
}
