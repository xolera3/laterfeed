import * as v from 'valibot';
import { logger } from '../../shared/logger';
import { StorageAccessError } from '../../shared/storageAccess';
import { LATERFEED_AUTH_CHANGED_KEY, type LaterFeedAuthAction, type LaterFeedAuthError, type LaterFeedAuthResult, type LaterFeedAuthState } from '../../shared/laterfeedAuth';
import { IdentitySessionSchema, type IdentitySession, type IdentityStore } from './identityStore';

const AttemptSchema = v.object({ authorizationUrl: v.string(), expiresAt: v.pipe(v.string(), v.isoTimestamp()) });
const SessionStatusSchema = v.object({
  subjectId: IdentitySessionSchema.entries.subjectId,
  account: IdentitySessionSchema.entries.account,
});
const CallbackParametersSchema = v.object({
  codes: v.strictTuple([v.pipe(v.string(), v.minLength(1), v.maxLength(4096))]),
  states: v.strictTuple([v.pipe(v.string(), v.minLength(1), v.maxLength(128))]),
});
class IdentityError extends Error {
  constructor(readonly code: LaterFeedAuthError) { super(code); }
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
    private readonly origin: string | null,
    private readonly store: IdentityStore,
    private readonly identity: IdentityBrowser,
    private readonly request: typeof fetch = (...args) => fetch(...args),
    private readonly notify: () => Promise<void> = async () => {
      await chrome.storage.session.set({ [LATERFEED_AUTH_CHANGED_KEY]: crypto.randomUUID() });
    },
  ) {}

  private async activeSession(): Promise<IdentitySession | null> {
    const session = await this.store.load();
    return session && Date.parse(session.expiresAt) > Date.now() ? session : null;
  }

  private publicState(session: IdentitySession | null): LaterFeedAuthState {
    return { configured: this.origin !== null, busy: this.busy,
      account: session ? { subjectId: session.subjectId, expiresAt: session.expiresAt, email: session.account.email } : null };
  }

  private async http(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await this.request(`${this.origin}/v1/auth/${path}`, {
        ...init, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
      });
    } catch { throw new IdentityError('unavailable'); }
  }

  private async json(response: Response): Promise<unknown> {
    if (response.status === 400 || response.status === 413) throw new IdentityError('rejected');
    if (response.status === 429) throw new IdentityError('rate-limited');
    if (!response.ok) throw new IdentityError('unavailable');
    try { return await response.json(); }
    catch { throw new IdentityError('invalid-response'); }
  }

  async handle(action: LaterFeedAuthAction): Promise<LaterFeedAuthResult> {
    if (!this.origin) return action === 'LATERFEED_AUTH_STATE'
      ? { ok: true, state: this.publicState(null) } : { ok: false, error: 'unconfigured' };
    if (action === 'LATERFEED_AUTH_STATE') {
      try { return await this.getState(); }
      catch (error) { return this.failure(error); }
    }
    if (this.busy) return { ok: false, error: 'busy' };
    this.busy = true;
    try {
      if (action === 'LATERFEED_SIGN_IN') await this.signIn();
      else await this.signOut();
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
    if (error instanceof v.ValiError) return { ok: false, error: 'invalid-response' };
    if (error instanceof StorageAccessError) {
      logger.warn(`LaterFeed identity storage failed (${error.code})`);
      return { ok: false, error: 'storage' };
    }
    // Browser/HTTP exceptions can contain credentials; record the unexpected failure without their text.
    logger.error('Unexpected LaterFeed identity failure', error instanceof Error ? error.name : typeof error);
    return { ok: false, error: 'failed' };
  }

  private async getState(): Promise<LaterFeedAuthResult> {
    const session = await this.activeSession();
    if (!session || this.busy) return { ok: true, state: this.publicState(session) };
    try {
      const response = await this.http('session', { headers: { Authorization: `Bearer ${session.accessToken}` } });
      if (response.status === 401) await this.store.removeIfCurrent(session.accessToken);
      else {
        const status = v.parse(SessionStatusSchema, await this.json(response));
        if (status.subjectId !== session.subjectId) throw new IdentityError('invalid-response');
        await this.store.updateAccountIfCurrent(session.accessToken, status.account);
      }
    } catch (error) {
      if (!(error instanceof IdentityError) && !(error instanceof v.ValiError)) throw error;
      // Show the saved account with the verification error, never grant Plus from it.
      return { ...this.failure(error), state: this.publicState(await this.activeSession()) };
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
            logger.warn('LaterFeed browser authorization failed; check service auth logs, cookies and device/server time');
            throw new IdentityError('failed');
          }),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new IdentityError('expired')), timeoutMs);
        }),
      ]);
      if (!callback) throw new IdentityError('cancelled');
      return callback;
    } finally { clearTimeout(deadline); }
  }

  private async signIn(): Promise<void> {
    const returnUri = this.identity.getRedirectURL();
    const verifier = secret();
    const state = secret();
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const attempt = v.parse(AttemptSchema, await this.json(await this.http('attempts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnUri, codeChallenge: challenge, clientState: state }),
    })));
    const authorization = parseUrl(attempt.authorizationUrl);
    if (authorization.origin !== this.origin || authorization.username || authorization.password || authorization.hash) {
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
    const session = v.parse(IdentitySessionSchema, await this.json(await this.http('exchange', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: codes[0], codeVerifier: verifier }),
    })));
    if (Date.parse(session.expiresAt) <= Date.now()) throw new IdentityError('expired');
    const previous = await this.store.load();
    const plus = previous?.subjectId === session.subjectId ? previous.plus : undefined;
    await this.store.save({ ...session, plus: { activationPending: true, snapshot: plus?.snapshot ?? null, checkout: plus?.checkout ?? null } });
  }

  private async signOut(): Promise<void> {
    const session = await this.store.load();
    if (!session) return;
    if (Date.parse(session.expiresAt) > Date.now()) {
      try {
        const response = await this.http('session', { method: 'DELETE', headers: { Authorization: `Bearer ${session.accessToken}` } });
        if (response.status !== 204 && response.status !== 401) {
          logger.warn('LaterFeed sign-out was not confirmed', { status: response.status });
          const code = response.status === 429 ? 'rate-limited' : response.status >= 500 ? 'unavailable'
            : response.status >= 400 ? 'rejected' : 'invalid-response';
          throw new IdentityError(code);
        }
      } catch (error) {
        if (!(error instanceof IdentityError) || error.code !== 'unavailable') throw error;
        // DELETE may have committed before its reply was lost. One read can confirm revocation.
        const status = await this.http('session', { headers: { Authorization: `Bearer ${session.accessToken}` } });
        if (status.status !== 401) throw error;
      }
    }
    await this.store.removeIfCurrent(session.accessToken);
  }
}
