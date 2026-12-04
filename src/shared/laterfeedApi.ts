import * as v from 'valibot';
import { LaterFeedSessionSchema } from './laterfeedAuth';
import { AccessSnapshotSchema } from './laterfeedPlus';
import { AnnouncementResponseSchema } from './announcement';
import { RemoteConfigSchema } from './schemas';
import { formatValidationIssues } from './logFormatter';
import { logger } from './logger';

const AuthAttemptSchema = v.object({ authorizationUrl: v.string(), expiresAt: v.pipe(v.string(), v.isoTimestamp()) });
const SessionRenewalSchema = v.pick(LaterFeedSessionSchema, ['expiresAt', 'renewAfter']);
const SessionStatusSchema = v.pick(LaterFeedSessionSchema, ['subjectId', 'account', 'renewAfter']);
const CheckoutStatusSchema = v.pipe(v.object({
  attemptId: v.pipe(v.string(), v.uuid()),
  state: v.picklist(['Pending', 'Unknown', 'Ready', 'Failed']),
  offer: v.object({ group: v.string(), amountMinor: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), currency: v.literal('USD') }),
  checkoutUrl: v.nullable(v.pipe(v.string(), v.url(), v.check(value => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch { return false; }
  }, 'Checkout URL must be HTTPS without credentials'))),
  paymentOutcome: v.picklist(['Unconfirmed', 'Completed', 'Expired']),
}), v.check(status => (status.state === 'Ready' && status.paymentOutcome === 'Unconfirmed')
  ? status.checkoutUrl !== null : status.checkoutUrl === null, 'Checkout URL does not match payment state'));
export type CheckoutStatus = v.InferOutput<typeof CheckoutStatusSchema>;
// PublicCheckoutOffer in the service's CheckoutHttpContracts.cs.
const PlusOfferSchema = v.object({
  group: v.pipe(v.string(), v.minLength(1)), plan: v.literal('plus'), billingType: v.literal('one_time'),
  amountMinor: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), currency: v.literal('USD'),
  trialDurationDays: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  checkoutAvailable: v.boolean(),
});
const CheckoutPausedProblemSchema = v.object({ error: v.literal('checkout_unavailable') });
export type PlusOffer = v.InferOutput<typeof PlusOfferSchema>;
export const LATERFEED_REQUEST_TIMEOUT_MS = 20_000;
export type ApiError =
  | { kind: 'offline' | 'network' | 'timeout' | 'invalid-response' }
  | { kind: 'unauthorized' | 'rejected' | 'server'; status: number }
  | { kind: 'checkout-paused'; status: 503 }
  | { kind: 'rate-limited'; status: number; retryAt?: number };
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };
interface RequestOptions { token?: string; timeoutMs?: number; cache?: RequestCache }

const isBrowserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function retryAfter(response: Response): number | undefined {
  const value = response.headers.get('Retry-After');
  if (!value) return;
  const retryAt = /^\d+$/.test(value) ? Date.now() + Number(value) * 1000
    : /^[a-z]/i.test(value) ? Date.parse(value) : NaN;
  return Number.isSafeInteger(retryAt) ? retryAt : undefined;
}

/** One request per call. Session changes, retries and UI outcomes belong to the caller. */
export class LaterFeedApi {
  constructor(readonly origin: string, private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  private async send(path: string, init: RequestInit, options: RequestOptions, deadline = AbortSignal.timeout(options.timeoutMs ?? LATERFEED_REQUEST_TIMEOUT_MS)): Promise<ApiResult<Response>> {
    try {
      const response = await this.fetcher(`${this.origin}/v1/${path}`, {
        ...init,
        headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
        credentials: 'omit', cache: options.cache ?? 'no-store', redirect: 'error', signal: deadline,
      });
      if (response.ok) return { ok: true, value: response };
      const status = response.status;
      if (status === 401) return { ok: false, error: { kind: 'unauthorized', status } };
      if (status === 429) {
        const retryAt = retryAfter(response);
        return { ok: false, error: { kind: 'rate-limited', status, ...(retryAt === undefined ? {} : { retryAt }) } };
      }
      if (status === 503 && path === 'checkouts' && init.method === 'POST'
        && response.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase() === 'application/problem+json') {
        const problem: unknown = await response.json().catch(() => null);
        if (deadline.aborted) return { ok: false, error: { kind: 'timeout' } };
        if (v.is(CheckoutPausedProblemSchema, problem)) return { ok: false, error: { kind: 'checkout-paused', status } };
      }
      if (status >= 500) return { ok: false, error: { kind: 'server', status } };
      if (status >= 400) return { ok: false, error: { kind: 'rejected', status } };
      return { ok: false, error: { kind: 'invalid-response' } };
    } catch {
      return { ok: false, error: { kind: deadline.aborted ? 'timeout' : isBrowserOffline() ? 'offline' : 'network' } };
    }
  }

  private async json<T>(path: string, schema: v.GenericSchema<unknown, T>, init: RequestInit = {}, options: RequestOptions = {}): Promise<ApiResult<T>> {
    const deadline = AbortSignal.timeout(options.timeoutMs ?? LATERFEED_REQUEST_TIMEOUT_MS);
    const result = await this.send(path, init, options, deadline);
    if (!result.ok) return result;
    let raw: unknown;
    try { raw = await result.value.json(); }
    catch (error) {
      if (!deadline.aborted && error instanceof SyntaxError) logger.warn('Invalid JSON in LaterFeed API response');
      return { ok: false, error: { kind: deadline.aborted ? 'timeout' : error instanceof SyntaxError ? 'invalid-response' : isBrowserOffline() ? 'offline' : 'network' } };
    }
    const parsed = v.safeParse(schema, raw);
    if (parsed.success) return { ok: true, value: parsed.output };
    logger.warn('LaterFeed API response validation failed', formatValidationIssues(parsed.issues));
    return { ok: false, error: { kind: 'invalid-response' } };
  }

  createAuthAttempt(input: { returnUri: string; codeChallenge: string; clientState: string }) {
    return this.json('auth/attempts', AuthAttemptSchema, { method: 'POST', body: JSON.stringify(input) });
  }
  exchangeCode(input: { code: string; codeVerifier: string }) {
    return this.json('auth/exchange', LaterFeedSessionSchema, { method: 'POST', body: JSON.stringify(input) });
  }
  getSession(token: string) { return this.json('auth/session', SessionStatusSchema, {}, { token }); }
  renewSession(token: string) {
    return this.json('auth/session/renew', SessionRenewalSchema, { method: 'POST' }, { token });
  }
  async revokeSession(token: string): Promise<ApiResult<void>> {
    const result = await this.send('auth/session', { method: 'DELETE' }, { token });
    if (!result.ok) return result;
    return result.value.status === 204 ? { ok: true, value: undefined } : { ok: false, error: { kind: 'invalid-response' } };
  }
  getOffer() { return this.json('checkouts/offer', PlusOfferSchema, { method: 'GET' }); }
  getAnnouncement() {
    return this.json('extension/announcement', AnnouncementResponseSchema, { method: 'GET' }, { timeoutMs: 3_000 });
  }
  getRemoteConfig(options?: { cache?: RequestCache }) {
    return this.json('extension/config', RemoteConfigSchema, { method: 'GET' }, { timeoutMs: 3_000, cache: options?.cache ?? 'default' });
  }
  getAccess(token: string) { return this.json('access', AccessSnapshotSchema, {}, { token }); }
  activateTrial(token: string) { return this.json('trial', AccessSnapshotSchema, { method: 'POST', body: '{}' }, { token }); }
  createCheckout(token: string, idempotencyKey: string, options: { timeoutMs: number; returnOrigin: string }) {
    return this.json('checkouts', CheckoutStatusSchema, {
      method: 'POST', body: JSON.stringify({ idempotencyKey, returnOrigin: options.returnOrigin }),
    }, { token, timeoutMs: options.timeoutMs });
  }
  getCheckout(token: string, attemptId: string, options: { timeoutMs: number }) {
    return this.json(`checkouts/${encodeURIComponent(attemptId)}`, CheckoutStatusSchema, {}, { token, ...options });
  }
}
