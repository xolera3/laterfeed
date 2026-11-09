import * as v from 'valibot';
import { AccessSnapshotSchema, CheckoutStatusSchema, EMPTY_PLUS_STATE, type AccessSnapshot, type LaterFeedPlusAction, type LaterFeedPlusState, type PlusSession } from '../../shared/laterfeedPlus';
import type { LaterFeedAuthAction, LaterFeedAuthResult, LaterFeedAuthState } from '../../shared/laterfeedAuth';
import { canReplaceReceipt, receiptHasAccess, receiptMatchesSnapshot, verifyPlusReceipt, type ReceiptClaims, type ReceiptKey } from '../../shared/plusAccess';
import { LaterFeedIdentity } from './identity';
import { createIdentityStore, type IdentitySession, type IdentityStore } from './identityStore';
import { LATERFEED_AUTH_CHANGED_KEY } from '../../shared/laterfeedAuth';
import { logger } from '../../shared/logger';

export const PLUS_EXPIRY_ALARM = 'laterfeed-plus-expiry';
type Action = LaterFeedAuthAction | LaterFeedPlusAction;
type PlusError = NonNullable<LaterFeedPlusState['error']>;
class AccessError extends Error {
  constructor(readonly code: PlusError, readonly transient = false) { super(code); }
}
const freshPlus = (): PlusSession => ({ activationPending: false, snapshot: null, checkout: null });
function decision(snapshot: AccessSnapshot | null): string {
  // Receipt refresh timestamps do not constitute an account change or trigger another panel read.
  return JSON.stringify(snapshot && [snapshot.subjectId, snapshot.entitlementId, snapshot.version, snapshot.plan, snapshot.state, snapshot.basis, snapshot.trial.endsAt]);
}

/** One worker-owned account operation survives popup closure. Only post-auth activation is retried. */
export class LaterFeedAccount {
  private operation: Promise<LaterFeedAuthResult> | null = null;
  private changedDuringOperation = false;
  constructor(
    private readonly origin: string | null,
    private readonly key: ReceiptKey | null,
    private readonly store: IdentityStore,
    private readonly identity: Pick<LaterFeedIdentity, 'handle'>,
    private readonly request: typeof fetch = (...args) => fetch(...args),
    private readonly openCheckout: (url: string) => Promise<void> = async url => { await chrome.tabs.create({ url }); },
    private readonly accessChanged: (claims: ReceiptClaims | null, downgrade: boolean) => Promise<void> = async () => {},
    private readonly notify: () => Promise<void> = async () => {
      await chrome.storage.session.set({ [LATERFEED_AUTH_CHANGED_KEY]: crypto.randomUUID() });
    },
  ) {}

  async handle(action: Action): Promise<LaterFeedAuthResult> {
    if (this.operation) {
      if (action !== 'LATERFEED_AUTH_STATE') return { ok: false, error: 'busy' };
      return { ok: true, state: { ...await this.state(), busy: true } };
    }
    this.changedDuringOperation = false;
    const operation = this.run(action);
    this.operation = operation;
    try { return await operation; }
    finally {
      this.operation = null;
      try { if (action !== 'LATERFEED_AUTH_STATE' || this.changedDuringOperation) await this.notify(); }
      catch { logger.warn('Could not notify options pages about LaterFeed access changes'); }
    }
  }

  private async state(error: LaterFeedPlusState['error'] = null, checkout: LaterFeedPlusState['checkout'] = 'none'): Promise<LaterFeedAuthState> {
    const session = await this.store.load();
    const account = session && Date.parse(session.expiresAt) > Date.now()
      ? { subjectId: session.subjectId, expiresAt: session.expiresAt, email: session.account.email } : null;
    let plus = { ...EMPTY_PLUS_STATE, error, checkout };
    if (session) {
      if (checkout === 'none' && session.plus?.checkout) plus.checkout = 'pending';
      const claims = await this.claims(session);
      plus.ended = session.plus?.snapshot?.reason === 'trial_expired' || session.plus?.snapshot?.state === 'revoked'
        || claims !== null && !receiptHasAccess(claims);
      if (claims && receiptHasAccess(claims)) {
        plus = { ...plus, access: claims.basis[0] === 'trial' ? 'trial' : 'purchased',
          trialEndsAt: claims.basis[0] === 'trial' && claims.exp !== undefined ? new Date(claims.exp * 1000).toISOString() : null };
      }
    }
    return { configured: this.origin !== null, account, busy: false, plus };
  }

  private async claims(session: IdentitySession): Promise<ReceiptClaims | null> {
    const snapshot = session.plus?.snapshot;
    if (!snapshot?.receipt || !this.key) return null;
    const claims = await verifyPlusReceipt(snapshot.receipt, session.subjectId, this.key);
    if (!receiptMatchesSnapshot(claims, snapshot)) throw new AccessError('invalid-response');
    return claims;
  }

  private async run(action: Action): Promise<LaterFeedAuthResult> {
    const existing = await this.store.load();
    const authAction = action === 'LATERFEED_CHECKOUT'
      ? existing && Date.parse(existing.expiresAt) > Date.now() ? 'LATERFEED_AUTH_STATE' : 'LATERFEED_SIGN_IN'
      : action === 'LATERFEED_PLUS_REFRESH' ? 'LATERFEED_AUTH_STATE' : action;
    const auth = await this.identity.handle(authAction);
    if (!auth.ok) {
      try {
        const session = await this.store.load();
        if (!session) return auth;
        const claims = await this.claims(session);
        if (claims) await this.accessChanged(claims, !receiptHasAccess(claims));
        return { ...auth, state: await this.state(auth.error === 'unavailable' ? 'unavailable' : null) };
      } catch {
        // Preserve the identity outcome when cached access cannot be verified alongside it.
        return auth;
      }
    }
    if (action === 'LATERFEED_SIGN_OUT') {
      await this.accessChanged(null, true);
      return { ok: true, state: await this.state() };
    }
    let session = await this.store.load();
    if (!session || Date.parse(session.expiresAt) <= Date.now() || auth.state.busy) {
      if (!session && existing?.plus) await this.accessChanged(null, true);
      if (session?.plus) {
        const claims = await this.claims(session);
        if (claims) await this.accessChanged(claims, !receiptHasAccess(claims));
      }
      return { ok: true, state: await this.state() };
    }
    if (!this.origin || !this.key) return { ok: true, state: await this.state('unconfigured') };
    const sessionToken = session.accessToken;
    try {
      // Reading a saved account never starts a trial unless a successful sign-in left this marker.
      try { await this.refresh(session); }
      catch (error) {
        // An authenticated purchase does not depend on trial activation succeeding.
        // A stale/invalid signature still stops checkout; an unavailable activation can be recovered later.
        if (action !== 'LATERFEED_CHECKOUT' || !(error instanceof AccessError) || error.code !== 'unavailable') throw error;
      }
      session = await this.store.load();
      if (!session || session.accessToken !== sessionToken || Date.parse(session.expiresAt) <= Date.now()) return { ok: true, state: await this.state('signed-out') };
      const claims = await this.claims(session);
      if (action === 'LATERFEED_CHECKOUT') {
        // Trial is access, not a purchase; it must not prevent checkout.
        if (claims && receiptHasAccess(claims) && claims.basis[0] !== 'trial') return { ok: true, state: await this.state() };
        const checkout = await this.checkout(session);
        return { ok: true, state: await this.state(null, checkout) };
      }
      return { ok: true, state: await this.state() };
    } catch (error) {
      // Authentication succeeded. An access or payment failure never reports Google sign-in as failed.
      const code = error instanceof AccessError ? error.code : 'invalid-response';
      try {
        const current = await this.store.load();
        if (!current && existing?.plus) await this.accessChanged(null, true);
        if (current?.accessToken === sessionToken) {
          const claims = await this.claims(current);
          if (claims && !receiptHasAccess(claims)) await this.accessChanged(claims, true);
        }
      } catch { logger.error('Could not reconcile expired LaterFeed access'); }
      if (!(error instanceof AccessError) && !(error instanceof v.ValiError)) logger.error('LaterFeed access operation failed', error instanceof Error ? error.name : typeof error);
      let state: LaterFeedAuthState;
      try { state = await this.state(code); }
      catch { state = { ...auth.state, plus: { ...EMPTY_PLUS_STATE, error: code } }; }
      return { ok: true, state };
    }
  }

  private async http(session: IdentitySession, path: string, init: RequestInit = {}): Promise<unknown> {
    let response: Response;
    try {
      response = await this.request(`${this.origin}/v1/${path}`, {
        ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.accessToken}` },
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
      });
    } catch { throw new AccessError('unavailable', true); }
    if (response.status === 401) {
      await this.store.removeIfCurrent(session.accessToken);
      throw new AccessError('signed-out');
    }
    if (response.status === 429) throw new AccessError('rate-limited');
    if (!response.ok) throw new AccessError('unavailable', response.status >= 500);
    try { return await response.json(); }
    catch { throw new AccessError('invalid-response'); }
  }

  private async refresh(session: IdentitySession): Promise<void> {
    const plus = session.plus ?? freshPlus();
    const activating = plus.activationPending;
    const read = () => this.http(session, activating ? 'trial' : 'access', activating ? { method: 'POST', body: '{}' } : {});
    let raw: unknown;
    try { raw = await read(); }
    catch (error) {
      if (!activating || !(error instanceof AccessError) || !error.transient) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
      raw = await read();
    }
    const snapshot = v.parse(AccessSnapshotSchema, raw);
    if (snapshot.subjectId !== session.subjectId) throw new AccessError('invalid-response');
    const previous = await this.claims(session);
    let next: ReceiptClaims | null = null;
    if (snapshot.receipt && this.key) {
      next = await verifyPlusReceipt(snapshot.receipt, session.subjectId, this.key);
      if (!receiptMatchesSnapshot(next, snapshot)) throw new AccessError('invalid-response');
      if (previous && !canReplaceReceipt(previous, next)) throw new AccessError('invalid-response');
    } else {
      // Only an actual no-access response may omit its receipt. Never erase a signed tombstone.
      if (snapshot.state !== 'none' || snapshot.plan !== 'free' || snapshot.basis.length !== 0 || snapshot.receipt !== null
        || previous && receiptHasAccess(previous)) throw new AccessError('invalid-response');
      if (previous?.state === 'revoked') throw new AccessError('invalid-response');
    }
    if (!next && previous && (snapshot.entitlementId !== previous.entitlementId || snapshot.version?.epoch !== previous.epoch || snapshot.version.revision !== previous.revision)) throw new AccessError('invalid-response');
    const storedSnapshot = next || !previous ? snapshot : plus.snapshot;
    const updated = await this.store.updatePlusIfCurrent(session.accessToken, {
      ...plus, activationPending: false, snapshot: storedSnapshot,
      checkout: next && receiptHasAccess(next) && next.basis[0] !== 'trial' ? null : plus.checkout,
    });
    if (updated) {
      this.changedDuringOperation = plus.activationPending || decision(plus.snapshot) !== decision(storedSnapshot);
      await this.accessChanged(next, true);
    }
  }

  private async checkout(session: IdentitySession): Promise<LaterFeedPlusState['checkout']> {
    const plus = session.plus ?? freshPlus();
    const pending = plus.checkout ?? { key: crypto.randomUUID(), attemptId: null };
    // Persist before POST. Response loss/restart replays this key, never creates another purchase.
    if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: pending })) throw new AccessError('signed-out');
    const raw = pending.attemptId
      ? await this.http(session, `checkouts/${pending.attemptId}`)
      : await this.http(session, 'checkouts', { method: 'POST', body: JSON.stringify({ idempotencyKey: pending.key }) });
    const status = v.parse(CheckoutStatusSchema, raw);
    if (pending.attemptId && status.attemptId !== pending.attemptId) throw new AccessError('invalid-response');
    if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: { ...pending, attemptId: status.attemptId } })) throw new AccessError('signed-out');
    if (status.state !== 'Ready') return status.state === 'Unknown' ? 'unknown' : 'pending';
    if (!status.checkoutUrl) throw new AccessError('invalid-response');
    const url = new URL(status.checkoutUrl);
    // The provider returns a full URL. Do not construct checkout links from opaque IDs.
    if (url.protocol !== 'https:' || url.username || url.password) throw new AccessError('invalid-response');
    try { await this.openCheckout(url.href); }
    catch { throw new AccessError('checkout'); }
    return 'ready';
  }
}

let service: LaterFeedAccount | undefined;
function account(): LaterFeedAccount {
  const origin = __LATERFEED_API_ORIGIN__;
  const store = createIdentityStore(origin ?? '');
  service ??= new LaterFeedAccount(origin, __LATERFEED_RECEIPT_KEY__, store,
    new LaterFeedIdentity(origin, store, chrome.identity), undefined, undefined, async (claims, downgrade) => {
      if (claims && receiptHasAccess(claims) && claims.exp !== undefined) {
        await chrome.alarms.create(PLUS_EXPIRY_ALARM, { when: claims.exp * 1000 });
      } else {
        await chrome.alarms.clear(PLUS_EXPIRY_ALARM);
        if (downgrade) {
          const { resetPlusSettings } = await import('./plusSettings');
          await resetPlusSettings();
        }
      }
    });
  return service;
}

export function handleLaterFeedAccount(action: Action): Promise<LaterFeedAuthResult> {
  return account().handle(action);
}

export async function initializeLaterFeedAccess(): Promise<void> {
  if (!__LATERFEED_API_ORIGIN__ || !__LATERFEED_RECEIPT_KEY__) return;
  const session = await createIdentityStore(__LATERFEED_API_ORIGIN__).load();
  // An unfinished activation resumes on a panel visit, not every worker activation.
  if (session && !session.plus?.activationPending) await handleLaterFeedAccount('LATERFEED_PLUS_REFRESH');
}

/** Local signature/expiry check for shortcuts; never opens Google or starts trial. */
export async function hasVerifiedPlusAccess(): Promise<boolean> {
  if (!__LATERFEED_API_ORIGIN__ || !__LATERFEED_RECEIPT_KEY__) return false;
  const session = await createIdentityStore(__LATERFEED_API_ORIGIN__).load();
  if (!session?.plus?.snapshot?.receipt) return false;
  try {
    const claims = await verifyPlusReceipt(session.plus.snapshot.receipt, session.subjectId, __LATERFEED_RECEIPT_KEY__);
    return receiptMatchesSnapshot(claims, session.plus.snapshot) && receiptHasAccess(claims);
  } catch { return false; }
}
