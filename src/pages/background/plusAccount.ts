import * as v from 'valibot';
import { EMPTY_PLUS_STATE, type AccessSnapshot, type LaterFeedPlusState, type PlusSession } from '../../shared/laterfeedPlus';
import { LATERFEED_REQUEST_TIMEOUT_MS, LaterFeedApi, type ApiResult } from '../../shared/laterfeedApi';
import type { LaterFeedAccountAction } from '../../shared/laterfeedMessages';
import type { LaterFeedAccountProgress, LaterFeedAuthResult, LaterFeedAuthState } from '../../shared/laterfeedAuth';
import { canReplaceReceipt, createPlusReceiptVerifier, receiptHasAccess, receiptMatchesSnapshot, type ReceiptClaims } from '../../shared/plusAccess';
import { LaterFeedIdentity, type IdentityResult } from './identity';
import { createIdentityStore, type IdentitySession, type IdentityStore } from './identityStore';
import { LATERFEED_AUTH_CHANGED_KEY } from '../../shared/laterfeedAuth';
import { logger } from '../../shared/logger';
import { resetPlusSettings } from './plusSettings';

export const PLUS_EXPIRY_ALARM = 'laterfeed-plus-expiry';
export const SESSION_RENEWAL_ALARM = 'laterfeed-session-renewal';
const MIN_RENEWAL_ALARM_DELAY_MS = 30_000;
const MAX_RENEWAL_RETRY_DELAY_MS = 60 * 60_000;
type Action = LaterFeedAccountAction;
type OperationSource = 'interactive' | 'renewal-alarm';
type AccountApi = Pick<LaterFeedApi, 'getAccess' | 'activateTrial' | 'createCheckout' | 'getCheckout'>;
type PlusError = NonNullable<LaterFeedPlusState['error']>;
class AccessError extends Error {
  constructor(readonly code: PlusError, readonly transient = false) { super(code); }
}
const freshPlus = (): PlusSession => ({ activationPending: false, snapshot: null, checkout: null });
function decision(snapshot: AccessSnapshot | null): string {
  // Receipt refresh timestamps do not constitute an account change or trigger another panel read.
  return JSON.stringify(snapshot && [snapshot.subjectId, snapshot.entitlementId, snapshot.version, snapshot.plan, snapshot.state, snapshot.basis, snapshot.trial.endsAt]);
}

/** Worker-owned account operations survive popup closure; activation and preparation reads are bounded. */
export class LaterFeedAccount {
  private operation: { action: Action; progress: LaterFeedAccountProgress; result: Promise<LaterFeedAuthResult> } | null = null;
  private lastResult: LaterFeedAuthResult | null = null;
  private changedDuringOperation = false;
  private observedDuringOperation = false;
  constructor(
    private readonly api: AccountApi | null,
    private readonly verifyReceipt: ReturnType<typeof createPlusReceiptVerifier> | null,
    private readonly store: IdentityStore,
    private readonly identity: Pick<LaterFeedIdentity, 'handle'>,
    private readonly openCheckout: (url: string) => Promise<void> = async url => { await chrome.tabs.create({ url }); },
    private readonly accessChanged: (claims: ReceiptClaims | null, downgrade: boolean) => Promise<void> = async () => {},
    private readonly notify: (progress?: LaterFeedAccountProgress) => Promise<void> = async progress => {
      const id = crypto.randomUUID();
      await chrome.storage.session.set({ [LATERFEED_AUTH_CHANGED_KEY]: progress ? { id, progress } : id });
    },
    private readonly openPlusPage: () => Promise<void> = async () => {
      await chrome.tabs.create({ url: `${chrome.runtime.getURL('src/pages/options/index.html')}#plus` });
    },
    private readonly developmentAccess = false,
    private readonly setRenewalAlarm?: (when: number | null) => Promise<void>,
  ) {}

  async handle(action: Action, openFullView = false, source: OperationSource = 'interactive'): Promise<LaterFeedAuthResult> {
    // Local feature development never touches saved identity, checkout or downgrade lifecycle.
    if (this.developmentAccess) return { ok: true, state: await this.state() };
    if (action === 'LATERFEED_ACCOUNT_UPDATE') {
      if (this.operation) return this.runningState();
      return this.lastResult ?? this.handle('LATERFEED_AUTH_STATE');
    }
    if (this.operation) {
      if (source === 'renewal-alarm') {
        // Other operations already maintain the deadline; a checkout status read only verifies identity.
        const { action: running, result } = this.operation;
        if (running !== 'LATERFEED_CHECKOUT_STATE') return result;
        await result.then(() => {}, () => {});
        return this.handle(action, openFullView, source);
      }
      if (action === 'LATERFEED_SIGN_OUT'
        && (this.operation.action === 'LATERFEED_PLUS_REFRESH' || this.operation.action === 'LATERFEED_CHECKOUT_STATE')) {
        // The initiating caller owns read failures. A failed read must still allow explicit sign-out.
        await this.operation.result.then(() => {}, () => {});
        return this.handle(action, openFullView);
      }
      if (action !== 'LATERFEED_AUTH_STATE') return { ok: false, error: 'busy' };
      return this.runningState();
    }
    if (action === 'LATERFEED_AUTH_STATE') {
      return { ok: true, state: await this.localState() };
    }
    this.changedDuringOperation = false;
    this.observedDuringOperation = false;
    const operation = this.run(action, openFullView, source).then(async ({ renewal, ...result }) => {
      await this.planSessionRenewal(action, result.ok, renewal);
      return result;
    });
    this.operation = { action, progress: 'checking-access', result: operation };
    let result: LaterFeedAuthResult | undefined;
    try { result = await operation; return result; }
    finally {
      const observed = this.observedDuringOperation;
      this.operation = null;
      // An ordinary panel read must not erase a purchase outcome before other panels consume it.
      // Explicit status reads do replace older checkout outcomes, even without an access change.
      if (action !== 'LATERFEED_PLUS_REFRESH' || this.changedDuringOperation || !this.lastResult) {
        this.lastResult = result ? { ...result, action } : null;
      }
      try {
        if (action !== 'LATERFEED_PLUS_REFRESH' || this.changedDuringOperation || observed) {
          await this.notify();
        }
      }
      catch { logger.warn('Could not notify options pages about LaterFeed access changes'); }
    }
  }

  private async planSessionRenewal(action: Action, succeeded: boolean, renewal: IdentityResult['renewal']): Promise<void> {
    if (!this.setRenewalAlarm || !this.api) return;
    try {
      const session = await this.store.load();
      if (!session) {
        await this.setRenewalAlarm(null);
        return;
      }
      if (action === 'LATERFEED_CHECKOUT_STATE') return;
      const now = Date.now();
      const expiresAt = Date.parse(session.expiresAt);
      const remaining = expiresAt - now;
      if (remaining <= 0) {
        await this.setRenewalAlarm(null);
        return;
      }
      if (typeof renewal === 'object') {
        const { retryAt } = renewal;
        const delay = Math.max(MIN_RENEWAL_ALARM_DELAY_MS, Math.min(MAX_RENEWAL_RETRY_DELAY_MS, remaining / 4));
        const when = Math.max(now + delay, retryAt);
        await this.setRenewalAlarm(when + LATERFEED_REQUEST_TIMEOUT_MS < expiresAt ? when : null);
        return;
      }
      const renewalWindowMs = session.renewAfter * 60_000;
      // Leave an existing deadline alone after an unrelated error inside the renewal window.
      if (!succeeded && renewal !== 'renewed' && remaining <= renewalWindowMs) return;
      // Short test lifetimes may be smaller than the entire renewal window. Leave time on both sides of the alarm.
      const delay = Math.max(MIN_RENEWAL_ALARM_DELAY_MS, remaining - Math.min(renewalWindowMs, remaining / 2));
      if (delay < remaining) await this.setRenewalAlarm(now + delay);
    } catch {
      logger.warn('Could not schedule LaterFeed session renewal');
    }
  }

  private async localState(): Promise<LaterFeedAuthState> {
    const session = this.developmentAccess ? null : await this.store.load();
    const account = session && Date.parse(session.expiresAt) > Date.now()
      ? { subjectId: session.subjectId, expiresAt: session.expiresAt, email: session.account.email } : null;
    try {
      const claims = session?.plus ? await this.claims(session) : null;
      if (claims) await this.accessChanged(claims, !receiptHasAccess(claims));
      return {
        configured: this.api !== null,
        account,
        busy: false,
        plus: await this.plusState(session, null, 'none', claims),
      };
    } catch {
      return {
        configured: this.api !== null,
        account,
        busy: false,
        plus: { ...EMPTY_PLUS_STATE, checkout: session?.plus?.checkout ? 'saved' : 'none', error: 'invalid-response' },
      };
    }
  }

  private async runningState(): Promise<LaterFeedAuthResult> {
    if (this.operation) this.observedDuringOperation = true;
    const state = await this.localState();
    // The operation can finish while the saved account/receipt is being read.
    return this.operation
      ? { ok: true, state: { ...state, busy: true, progress: this.operation.progress } }
      : this.lastResult ?? { ok: true, state };
  }

  private async setProgress(progress: LaterFeedAccountProgress): Promise<void> {
    if (!this.operation || this.operation.progress === progress) return;
    this.operation.progress = progress;
    try { await this.notify(progress); }
    catch { logger.warn('Could not notify options pages about LaterFeed progress'); }
  }

  private async state(error: LaterFeedPlusState['error'] = null, checkout: LaterFeedPlusState['checkout'] = 'none'): Promise<LaterFeedAuthState> {
    const session = this.developmentAccess ? null : await this.store.load();
    const account = session && Date.parse(session.expiresAt) > Date.now()
      ? { subjectId: session.subjectId, expiresAt: session.expiresAt, email: session.account.email } : null;
    return { configured: this.api !== null, account, busy: false, plus: await this.plusState(session, error, checkout) };
  }

  /** The same local decision supplies UI snapshots and authorizes settings/shortcuts. */
  async hasPlusAccess(): Promise<boolean> {
    const session = this.developmentAccess ? null : await this.store.load();
    try { return (await this.plusState(session)).access !== 'free'; }
    catch { return false; } // Unverifiable cached access cannot authorize a paid setting.
  }

  private async plusState(
    session: IdentitySession | null,
    error: LaterFeedPlusState['error'] = null,
    checkout: LaterFeedPlusState['checkout'] = 'none',
    verifiedClaims?: ReceiptClaims | null,
  ): Promise<LaterFeedPlusState> {
    if (this.developmentAccess) return { ...EMPTY_PLUS_STATE, access: 'development' };
    let plus = { ...EMPTY_PLUS_STATE, error, checkout };
    if (session) {
      if (checkout === 'none' && session.plus?.checkout) plus.checkout = 'saved';
      const claims = verifiedClaims !== undefined ? verifiedClaims : await this.claims(session);
      plus.ended = session.plus?.snapshot?.reason === 'trial_expired' || session.plus?.snapshot?.state === 'revoked'
        || claims !== null && !receiptHasAccess(claims);
      if (claims && receiptHasAccess(claims)) {
        plus = { ...plus, access: claims.basis[0] === 'trial' ? 'trial' : 'purchased',
          trialEndsAt: claims.basis[0] === 'trial' && claims.exp !== undefined ? new Date(claims.exp * 1000).toISOString() : null };
      }
    }
    return plus;
  }

  private async claims(session: IdentitySession): Promise<ReceiptClaims | null> {
    const snapshot = session.plus?.snapshot;
    if (!snapshot?.receipt || !this.verifyReceipt) return null;
    const claims = await this.verifyReceipt(snapshot.receipt, session.subjectId);
    if (!receiptMatchesSnapshot(claims, snapshot)) throw new AccessError('invalid-response');
    return claims;
  }

  private async signedOutState(): Promise<LaterFeedAuthResult> {
    let error: LaterFeedPlusState['error'] = null;
    try { await this.accessChanged(null, true); }
    catch {
      logger.error('Could not reset Plus settings after sign-out');
      error = 'settings-reset';
    }
    return { ok: true, state: await this.state(error) };
  }

  private async run(action: Exclude<Action, 'LATERFEED_ACCOUNT_UPDATE' | 'LATERFEED_AUTH_STATE'>, openFullView: boolean, source: OperationSource): Promise<IdentityResult> {
    const existing = await this.store.load();
    const hasActiveSession = existing !== null && Date.parse(existing.expiresAt) > Date.now();
    const purchasing = action === 'LATERFEED_CHECKOUT' || action === 'LATERFEED_CHECKOUT_RESTART';
    const authAction = purchasing
      ? hasActiveSession ? 'LATERFEED_AUTH_STATE' : 'LATERFEED_SIGN_IN'
      : action === 'LATERFEED_PLUS_REFRESH' || action === 'LATERFEED_CHECKOUT_STATE' ? 'LATERFEED_AUTH_STATE' : action;
    await this.setProgress(authAction === 'LATERFEED_SIGN_IN' ? 'signing-in' : authAction === 'LATERFEED_SIGN_OUT' ? 'signing-out' : 'checking-access');
    if (openFullView && purchasing) {
      try { await this.openPlusPage(); }
      catch {
        logger.error('Could not open the Plus purchase page');
        return { ok: true, state: await this.state('checkout') };
      }
    }
    const auth = action === 'LATERFEED_CHECKOUT_STATE'
      ? await this.identity.handle(authAction, 'verify-only')
      : await this.identity.handle(authAction);
    if (!auth.ok) {
      try {
        const session = await this.store.load();
        if (!session) return auth;
        const claims = await this.claims(session);
        if (claims) await this.accessChanged(claims, !receiptHasAccess(claims));
        return { ...auth, state: await this.state(auth.error === 'unavailable' || auth.error === 'offline' ? auth.error : null) };
      } catch {
        // Preserve the identity outcome when cached access cannot be verified alongside it.
        return auth;
      }
    }
    if (action === 'LATERFEED_SIGN_OUT') {
      return this.signedOutState();
    }
    await this.setProgress('checking-access');
    let session = await this.store.load();
    if (!session) {
      if (existing?.plus) {
        this.changedDuringOperation = true;
        return this.signedOutState();
      }
      return { ok: true, state: await this.state() };
    }
    // Scheduled checks maintain the session while pending trial activation waits for the panel.
    if (source === 'renewal-alarm' && session.plus?.activationPending) return { ok: true, state: await this.state() };
    if (Date.parse(session.expiresAt) <= Date.now() || auth.state.busy) {
      return { ok: true, state: await this.localState() };
    }
    if (!this.api || !this.verifyReceipt) return { ok: true, state: await this.state('unconfigured') };
    const sessionToken = session.accessToken;
    try {
      // Reading a saved account never starts a trial unless a successful sign-in left this marker.
      try { if (action !== 'LATERFEED_CHECKOUT_STATE') await this.refresh(this.api, session); }
      catch (error) {
        // An authenticated purchase does not depend on trial activation succeeding.
        // A stale/invalid signature still stops checkout; an unavailable activation can be recovered later.
        if (!purchasing || !(error instanceof AccessError) || error.code !== 'unavailable') throw error;
      }
      session = await this.store.load();
      if (!session || session.accessToken !== sessionToken || Date.parse(session.expiresAt) <= Date.now()) return { ok: true, state: await this.state('signed-out') };
      const claims = await this.claims(session);
      if (purchasing || action === 'LATERFEED_CHECKOUT_STATE') {
        // Trial is access, not a purchase; it must not prevent checkout.
        if (purchasing && claims && receiptHasAccess(claims) && claims.basis[0] !== 'trial') return { ok: true, state: await this.state() };
        await this.setProgress(purchasing ? 'preparing-payment' : 'checking-payment');
        const checkout = await this.checkout(this.api, session, action === 'LATERFEED_CHECKOUT_RESTART' ? 'restart' : purchasing ? 'open' : 'read');
        // A one-shot expiry alarm can be rejected as busy during checkout. Re-read the
        // current receipt so expiry is applied without discarding freshly purchased access.
        await this.reconcileAccessLoss(sessionToken, existing);
        return { ok: true, state: await this.state(null, checkout) };
      }
      return { ok: true, state: await this.state() };
    } catch (error) {
      // Authentication succeeded. An access or payment failure never reports Google sign-in as failed.
      const code = error instanceof AccessError ? error.code : 'invalid-response';
      try {
        await this.reconcileAccessLoss(sessionToken, existing);
      } catch { logger.error('Could not reconcile expired LaterFeed access'); }
      if (!(error instanceof AccessError) && !(error instanceof v.ValiError)) logger.error('LaterFeed access operation failed', error instanceof Error ? error.name : typeof error);
      let state: LaterFeedAuthState;
      try { state = await this.state(code); }
      catch { state = { ...auth.state, plus: { ...EMPTY_PLUS_STATE, error: code } }; }
      return { ok: true, state };
    }
  }

  private async reconcileAccessLoss(sessionToken: string, existing: IdentitySession | null): Promise<void> {
    const current = await this.store.load();
    if (!current && existing?.plus) {
      this.changedDuringOperation = true;
      await this.accessChanged(null, true);
    }
    if (current?.accessToken === sessionToken) {
      const claims = await this.claims(current);
      if (claims && !receiptHasAccess(claims)) await this.accessChanged(claims, true);
    }
  }

  private async apiValue<T>(session: IdentitySession, result: ApiResult<T>, context: 'access' | 'checkout' = 'access'): Promise<T> {
    if (result.ok) return result.value;
    const { kind } = result.error;
    if (kind === 'unauthorized') {
      await this.store.removeIfCurrent(session.accessToken);
      throw new AccessError('signed-out');
    }
    if (kind === 'offline' || kind === 'rate-limited' || kind === 'invalid-response') throw new AccessError(kind);
    const transient = kind === 'network' || kind === 'timeout' || kind === 'server';
    const code = context === 'access' ? 'unavailable' : kind === 'timeout' ? 'checkout-timeout'
      : kind === 'rejected' ? 'checkout-rejected' : 'checkout-unavailable';
    throw new AccessError(code, transient);
  }

  private async refresh(api: AccountApi, session: IdentitySession): Promise<void> {
    const plus = session.plus ?? freshPlus();
    const activating = plus.activationPending;
    const read = async () => this.apiValue(session, await (activating ? api.activateTrial(session.accessToken) : api.getAccess(session.accessToken)));
    let snapshot: AccessSnapshot;
    try { snapshot = await read(); }
    catch (error) {
      if (!activating || !(error instanceof AccessError) || !error.transient) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
      snapshot = await read();
    }
    if (snapshot.subjectId !== session.subjectId) throw new AccessError('invalid-response');
    const previous = await this.claims(session);
    let next: ReceiptClaims | null = null;
    if (snapshot.receipt && this.verifyReceipt) {
      next = await this.verifyReceipt(snapshot.receipt, session.subjectId);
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
      checkout: plus.checkout,
    });
    if (updated) {
      this.changedDuringOperation ||= plus.activationPending || decision(plus.snapshot) !== decision(storedSnapshot);
      await this.accessChanged(next, true);
    }
  }

  private async checkout(api: AccountApi, session: IdentitySession, mode: 'read' | 'open' | 'restart'): Promise<LaterFeedPlusState['checkout']> {
    const plus = session.plus ?? freshPlus();
    const open = mode !== 'read';
    if (!plus.checkout && !open) return 'none';
    // Restart requires a server-confirmed terminal attempt and an explicit user action.
    if (mode === 'restart') {
      if (!plus.checkout) return 'none';
      const current = await this.checkout(api, session, 'read');
      if (current !== 'expired' && current !== 'failed') return current;
      if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: null })) throw new AccessError('signed-out');
      return this.checkout(api, { ...session, plus: { ...plus, checkout: null } }, 'open');
    }
    let pending = plus.checkout ?? { key: crypto.randomUUID(), attemptId: null };
    // Persist before POST. Response loss/restart replays this key, never creates another purchase.
    if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: pending })) throw new AccessError('signed-out');
    // Product choice: briefly follow preparation, never poll payment or repeat a provider create.
    const preparationDeadline = Date.now() + 8_000;
    const read = async () => {
      const options = { timeoutMs: open ? Math.max(1, preparationDeadline - Date.now()) : 8_000 };
      const result = pending.attemptId
        ? await api.getCheckout(session.accessToken, pending.attemptId, options)
        : await api.createCheckout(session.accessToken, pending.key, { ...options, returnOrigin: chrome.runtime.getURL('') });
      if (!pending.attemptId && !result.ok && result.error.kind === 'checkout-paused') {
        // The server honors accepted keys during a pause, so this key was declined.
        if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: null })) throw new AccessError('signed-out');
        throw new AccessError('checkout-paused');
      }
      const status = await this.apiValue(session, result, 'checkout');
      if (pending.attemptId && status.attemptId !== pending.attemptId) throw new AccessError('invalid-response');
      pending = { ...pending, attemptId: status.attemptId };
      if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: pending })) throw new AccessError('signed-out');
      return status;
    };
    let status = await read();
    for (const delayMs of [750, 1_500, 3_000]) {
      if (!open || status.paymentOutcome !== 'Unconfirmed' || (status.state !== 'Pending' && status.state !== 'Unknown')) break;
      if (Date.now() + delayMs >= preparationDeadline) break;
      await new Promise(resolve => setTimeout(resolve, delayMs));
      status = await read();
    }
    if (status.paymentOutcome === 'Completed') {
      if (!await this.store.updatePlusIfCurrent(session.accessToken, { ...plus, checkout: null })) throw new AccessError('signed-out');
      await this.setProgress('checking-access');
      await this.refresh(api, { ...session, plus: { ...plus, checkout: null } });
      return 'completed';
    }
    if (status.paymentOutcome === 'Expired') return 'expired';
    if (status.state === 'Failed') return 'failed';
    if (status.state !== 'Ready') return status.state === 'Unknown' ? 'unknown' : 'pending';
    if (!status.checkoutUrl) throw new AccessError('invalid-response');
    if (!open) return 'ready';
    try { await this.openCheckout(status.checkoutUrl); }
    catch { throw new AccessError('checkout'); }
    return 'ready';
  }
}

let service: LaterFeedAccount | undefined;
function account(): LaterFeedAccount {
  if (service) return service;
  const origin = __LATERFEED_API_ORIGIN__;
  const api = origin ? new LaterFeedApi(origin) : null;
  const store = createIdentityStore(origin ?? '');
  const verifyReceipt = __LATERFEED_RECEIPT_TRUST__ ? createPlusReceiptVerifier(__LATERFEED_RECEIPT_TRUST__) : null;
  service = new LaterFeedAccount(api, verifyReceipt, store,
    new LaterFeedIdentity(api, store, chrome.identity), undefined, async (claims, downgrade) => {
      if (claims && receiptHasAccess(claims) && claims.exp !== undefined) {
        await chrome.alarms.create(PLUS_EXPIRY_ALARM, { when: claims.exp * 1000 });
      } else {
        await chrome.alarms.clear(PLUS_EXPIRY_ALARM);
        if (downgrade) {
          await resetPlusSettings();
        }
      }
    }, undefined, undefined, __LATERFEED_DEV_PLUS__, async when => {
      if (when === null) await chrome.alarms.clear(SESSION_RENEWAL_ALARM);
      else await chrome.alarms.create(SESSION_RENEWAL_ALARM, { when });
    });
  return service;
}

export function handleLaterFeedAccount(action: Action, openFullView = false): Promise<LaterFeedAuthResult> {
  return account().handle(action, openFullView);
}

export async function handleSessionRenewalAlarm(): Promise<void> {
  await account().handle('LATERFEED_PLUS_REFRESH', false, 'renewal-alarm');
}

export async function initializeLaterFeedAccess(): Promise<void> {
  if (__LATERFEED_DEV_PLUS__) {
    await chrome.alarms.clear(PLUS_EXPIRY_ALARM);
    await chrome.alarms.clear(SESSION_RENEWAL_ALARM);
    return;
  }
  if (!__LATERFEED_API_ORIGIN__) return;
  const session = await createIdentityStore(__LATERFEED_API_ORIGIN__).load();
  if (!session) return;
  // A regular worker wake-up can occur during the retry delay. An existing alarm owns that check.
  if (await chrome.alarms.get(SESSION_RENEWAL_ALARM)) return;
  await handleSessionRenewalAlarm();
}

/** Local access decision; never refreshes the API, opens Google or starts trial. */
export function hasPlusAccess(): Promise<boolean> {
  return account().hasPlusAccess();
}
