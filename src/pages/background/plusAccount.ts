import * as v from 'valibot';
import { errors as joseErrors } from 'jose';
import { EMPTY_PLUS_STATE, type AccessSnapshot, type LaterFeedPlusState, type PlusError } from '../../shared/laterfeedPlus';
import { LATERFEED_REQUEST_TIMEOUT_MS, LaterFeedApi, type ApiResult } from '../../shared/laterfeedApi';
import type { LaterFeedAccountAction } from '../../shared/laterfeedMessages';
import type { LaterFeedAccountProgress, LaterFeedAuthError, LaterFeedAuthResult, LaterFeedAuthState } from '../../shared/laterfeedAuth';
import { createPlusReceiptVerifier, receiptHasAccess, type ReceiptClaims } from '../../shared/plusAccess';
import { LaterFeedIdentity, type IdentityResult } from './identity';
import { createIdentityStore, type IdentitySession, type IdentityStore } from './identityStore';
import { LATERFEED_AUTH_CHANGED_KEY } from '../../shared/laterfeedAuth';
import { formatValidationIssues } from '../../shared/logFormatter';
import { logger } from '../../shared/logger';
import { continueCheckout } from './plusCheckout';
import { AccessError, projectPlusAccess, freshPlus, readSavedReceipt, verifyAccessSnapshot } from './plusEntitlement';
import { resetPlusSettings } from './plusSettings';

export const PLUS_EXPIRY_ALARM = 'laterfeed-plus-expiry';
export const SESSION_RENEWAL_ALARM = 'laterfeed-session-renewal';
const MIN_RENEWAL_ALARM_DELAY_MS = 30_000;
const MAX_RENEWAL_RETRY_DELAY_MS = 60 * 60_000;
type Action = LaterFeedAccountAction;
type OperationSource = 'interactive' | 'renewal-alarm' | 'expiry-alarm';
type AccountApi = Pick<LaterFeedApi, 'getAccess' | 'activateTrial' | 'createCheckout' | 'getCheckout'>;
type ActionFeedback = {
  action: Action;
  error?: LaterFeedAuthError;
  plusError?: PlusError;
  accessFailure?: boolean;
  completedCheckout: boolean;
  subject: string | null;
  checkoutKey: string | null;
};
type StateResult = Extract<LaterFeedAuthResult, { ok: true }>;
type CheckoutState = LaterFeedPlusState['checkout'];

function logAccessFailure(error: unknown): void {
  if (error instanceof AccessError) return;
  if (error instanceof v.ValiError) logger.warn('LaterFeed access validation failed', formatValidationIssues(error.issues));
  // JOSE and JSON parser messages can quote parts of the rejected input.
  else if (error instanceof joseErrors.JOSEError) logger.warn('LaterFeed access validation failed', error.code);
  else if (error instanceof SyntaxError) logger.warn('LaterFeed access validation failed', error.name);
  else logger.error('LaterFeed access operation failed', error instanceof Error ? error.message : typeof error);
}

/** Worker-owned account operations survive popup closure; activation and preparation reads are bounded. */
export class LaterFeedAccount {
  private operation: { action: Action; progress: LaterFeedAccountProgress; result: Promise<LaterFeedAuthResult> } | null = null;
  private lastFeedback: ActionFeedback | null = null;
  private lastCheckout: { subject: string; key: string; status: CheckoutState } | null = null;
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
      return this.accountUpdate();
    }
    if (this.operation) {
      if (source === 'expiry-alarm') {
        await this.operation.result.then(() => {}, () => {});
        return this.handle(action, openFullView, source);
      }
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
      return this.localState(await this.store.load());
    }
    this.changedDuringOperation = false;
    this.observedDuringOperation = false;
    const operation = this.run(action, openFullView, source).then(async ({ renewal, ...result }) => {
      await this.planSessionRenewal(action, result.ok, renewal);
      if (action !== 'LATERFEED_PLUS_REFRESH') {
        this.lastFeedback = null;
        try {
          const session = await this.store.load();
          // A replacement session supersedes any delayed error from the old credential.
          if (session && result.plusError === 'signed-out') return result;
          const checkout = result.state?.plus?.checkout ?? 'none';
          const key = session?.plus?.checkout?.key;
          if (session && key && (action === 'LATERFEED_CHECKOUT_STATE' || action === 'LATERFEED_CHECKOUT'
            || action === 'LATERFEED_CHECKOUT_RESTART') && checkout !== 'none' && checkout !== 'saved' && checkout !== 'completed') {
            this.lastCheckout = { subject: session.subjectId, key, status: checkout };
          }
          this.lastFeedback = { action, error: result.ok ? undefined : result.error, plusError: result.plusError, accessFailure: result.accessFailure,
            completedCheckout: checkout === 'completed', subject: session?.subjectId ?? null, checkoutKey: key ?? null };
        } catch { logger.warn('Could not retain LaterFeed action feedback'); }
      }
      return result;
    });
    this.operation = { action, progress: 'checking-access', result: operation };
    try { return await operation; }
    finally {
      const observed = this.observedDuringOperation;
      this.operation = null;
      try {
        if (action !== 'LATERFEED_PLUS_REFRESH' || source === 'expiry-alarm' || this.changedDuringOperation || observed) {
          await this.notify();
        }
      }
      catch { logger.warn('Could not notify options pages about LaterFeed access changes'); }
    }
  }

  private async accountUpdate(): Promise<LaterFeedAuthResult> {
    const session = await this.store.load();
    const result = await this.localState(session, false);
    const feedback = this.lastFeedback;
    if (!feedback || feedback.subject !== (session?.subjectId ?? null)
      || feedback.checkoutKey !== (session?.plus?.checkout?.key ?? null)) return result;
    const plus = result.state.plus ?? EMPTY_PLUS_STATE;
    const checkout = feedback.completedCheckout ? 'completed' : plus.checkout;
    const current = { state: { ...result.state, plus: { ...plus, checkout } }, action: feedback.action,
      plusError: result.plusError ?? feedback.plusError, accessFailure: result.plusError ? result.accessFailure : feedback.accessFailure };
    return feedback.error ? { ok: false, error: feedback.error, ...current } : { ok: true, ...current };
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

  private async localState(session: IdentitySession | null, reconcile = true): Promise<StateResult> {
    try {
      const claims = session?.plus ? await readSavedReceipt(this.verifyReceipt, session) : null;
      if (reconcile && claims) await this.accessChanged(claims, !receiptHasAccess(claims));
      return { ok: true, state: this.projectState(session, claims) };
    } catch (error) {
      if (reconcile) logAccessFailure(error);
      return { ok: true, state: this.projectState(session, null), plusError: 'invalid-response', accessFailure: true };
    }
  }

  private async runningState(): Promise<LaterFeedAuthResult> {
    if (this.operation) this.observedDuringOperation = true;
    const result = await this.localState(await this.store.load(), false);
    // The operation can finish while the saved account/receipt is being read.
    return this.operation
      ? { ...result, state: { ...result.state, busy: true, progress: this.operation.progress } }
      : this.accountUpdate();
  }

  private async setProgress(progress: LaterFeedAccountProgress): Promise<void> {
    if (!this.operation || this.operation.progress === progress) return;
    this.operation.progress = progress;
    try { await this.notify(progress); }
    catch { logger.warn('Could not notify options pages about LaterFeed progress'); }
  }

  private async state(checkout?: LaterFeedPlusState['checkout']): Promise<LaterFeedAuthState> {
    const session = this.developmentAccess ? null : await this.store.load();
    const claims = session ? await readSavedReceipt(this.verifyReceipt, session) : null;
    return this.projectState(session, claims, checkout);
  }

  private projectState(session: IdentitySession | null, claims: ReceiptClaims | null, checkout?: LaterFeedPlusState['checkout']): LaterFeedAuthState {
    const account = session && Date.parse(session.expiresAt) > Date.now()
      ? { subjectId: session.subjectId, expiresAt: session.expiresAt, email: session.account.email } : null;
    const savedCheckout = session?.plus?.checkout;
    const observed = this.lastCheckout;
    const savedStatus = !savedCheckout ? 'none' : observed?.subject === session.subjectId && observed.key === savedCheckout.key
      ? observed.status : 'saved';
    return { configured: this.api !== null, account, busy: false,
      plus: { ...projectPlusAccess(session?.plus?.snapshot ?? null, claims, this.developmentAccess), checkout: checkout ?? savedStatus } };
  }

  /** The same local decision supplies UI snapshots and authorizes settings/shortcuts. */
  async hasPlusAccess(): Promise<boolean> {
    const session = this.developmentAccess ? null : await this.store.load();
    try {
      const claims = session ? await readSavedReceipt(this.verifyReceipt, session) : null;
      return projectPlusAccess(session?.plus?.snapshot ?? null, claims, this.developmentAccess).access !== 'free';
    }
    catch { return false; } // Unverifiable cached access cannot authorize a paid setting.
  }

  private async signedOutState(): Promise<LaterFeedAuthResult> {
    let plusError: PlusError | undefined;
    try { await this.accessChanged(null, true); }
    catch {
      logger.error('Could not reset Plus settings after sign-out');
      plusError = 'settings-reset';
    }
    return { ok: true, state: await this.state(), plusError };
  }

  private async run(action: Exclude<Action, 'LATERFEED_ACCOUNT_UPDATE' | 'LATERFEED_AUTH_STATE'>, openFullView: boolean, source: OperationSource): Promise<IdentityResult> {
    const existing = await this.store.load();
    if (action === 'LATERFEED_RETRY_SETTINGS_RESET') {
      if (existing) return this.localState(existing, false);
      await this.setProgress('signing-out');
      return this.signedOutState();
    }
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
        return { ok: true, state: await this.state(), plusError: 'checkout' };
      }
    }
    const auth = action === 'LATERFEED_CHECKOUT_STATE'
      ? await this.identity.handle(authAction, 'verify-only')
      : await this.identity.handle(authAction);
    if (!auth.ok) {
      try {
        const session = await this.store.load();
        if (!session) return auth;
        const claims = await readSavedReceipt(this.verifyReceipt, session);
        if (claims) await this.accessChanged(claims, !receiptHasAccess(claims));
        return { ...auth, state: this.projectState(session, claims) };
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
      return this.localState(session);
    }
    if (!this.api || !this.verifyReceipt) return { ok: true, state: await this.state(), plusError: 'unconfigured' };
    const sessionToken = session.accessToken;
    let stage: 'access' | 'checkout' = 'access';
    try {
      // Reading a saved account never starts a trial unless a successful sign-in left this marker.
      try { if (action !== 'LATERFEED_CHECKOUT_STATE') await this.refresh(this.api, session, source === 'expiry-alarm' ? 'expiry' : 'refresh'); }
      catch (error) {
        // An authenticated purchase does not depend on trial activation succeeding.
        // A stale/invalid signature still stops checkout; an unavailable activation can be recovered later.
        if (!purchasing || !session.plus?.activationPending || !(error instanceof AccessError) || !error.transient) throw error;
      }
      session = await this.store.load();
      if (!session || session.accessToken !== sessionToken || Date.parse(session.expiresAt) <= Date.now()) {
        return { ok: true, state: await this.state(), plusError: 'signed-out' };
      }
      const claims = await readSavedReceipt(this.verifyReceipt, session);
      if (purchasing || action === 'LATERFEED_CHECKOUT_STATE') {
        // Trial is access, not a purchase; it must not prevent checkout.
        const alreadyPurchased = purchasing && claims && receiptHasAccess(claims) && claims.basis[0] !== 'trial';
        if (alreadyPurchased && !session.plus?.checkout) return { ok: true, state: await this.state() };
        const mode = !purchasing || alreadyPurchased ? 'read' : action === 'LATERFEED_CHECKOUT_RESTART' ? 'restart' : 'open';
        stage = 'checkout';
        await this.setProgress(mode === 'read' ? 'checking-payment' : 'preparing-payment');
        const api = this.api;
        const checkout = await continueCheckout({
          api, store: this.store, openCheckout: this.openCheckout,
          readResult: (current, result) => this.apiValue(current, result, 'checkout'),
          confirmAccess: async current => {
            stage = 'access';
            await this.setProgress('checking-access');
            await this.refresh(api, current, 'checkout-completed');
          },
        }, session, mode);
        // Check the current receipt before publishing checkout results, including local time-only expiry.
        await this.reconcileAccessLoss(sessionToken, existing);
        return { ok: true, state: await this.state(checkout) };
      }
      return { ok: true, state: await this.state() };
    } catch (error) {
      // Authentication succeeded. An access or payment failure never reports Google sign-in as failed.
      const code = error instanceof AccessError ? error.code : 'invalid-response';
      try {
        await this.reconcileAccessLoss(sessionToken, existing);
      } catch { logger.error('Could not reconcile expired LaterFeed access'); }
      logAccessFailure(error);
      let state: LaterFeedAuthState;
      try { state = await this.state(); }
      catch { state = { ...auth.state, plus: EMPTY_PLUS_STATE }; }
      return { ok: true, state, plusError: code, accessFailure: stage === 'access' };
    }
  }

  private async reconcileAccessLoss(sessionToken: string, existing: IdentitySession | null): Promise<void> {
    const current = await this.store.load();
    if (!current && existing?.plus) {
      this.changedDuringOperation = true;
      await this.accessChanged(null, true);
    }
    if (current?.accessToken === sessionToken) {
      const claims = await readSavedReceipt(this.verifyReceipt, current);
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

  private async refresh(api: AccountApi, session: IdentitySession, purpose: 'refresh' | 'expiry' | 'checkout-completed'): Promise<void> {
    const plus = session.plus ?? freshPlus();
    const activating = purpose === 'refresh' && plus.activationPending;
    const checkoutCompleted = purpose === 'checkout-completed';
    const read = async () => this.apiValue(session, await (activating ? api.activateTrial(session.accessToken) : api.getAccess(session.accessToken)));
    let snapshot: AccessSnapshot;
    try { snapshot = await read(); }
    catch (error) {
      if (!activating || !(error instanceof AccessError) || !error.transient) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
      snapshot = await read();
    }
    const { claims: next, snapshot: storedSnapshot, changed } = await verifyAccessSnapshot(this.verifyReceipt, session, snapshot);
    const updated = await this.store.updatePlusIfCurrent(session.accessToken, {
      ...plus, activationPending: plus.activationPending && !activating, snapshot: storedSnapshot,
      checkout: checkoutCompleted ? null : plus.checkout,
    });
    if (updated) {
      this.changedDuringOperation ||= activating || changed;
      const feedback = this.lastFeedback;
      if (feedback?.accessFailure && feedback.subject === session.subjectId && feedback.checkoutKey === (plus.checkout?.key ?? null)) {
        this.lastFeedback = { ...feedback, plusError: undefined, accessFailure: false };
        this.changedDuringOperation = true;
      }
      await this.accessChanged(next, true);
    } else if (checkoutCompleted) throw new AccessError('signed-out');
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

export async function handlePlusExpiryAlarm(): Promise<void> {
  await account().handle('LATERFEED_PLUS_REFRESH', false, 'expiry-alarm');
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
