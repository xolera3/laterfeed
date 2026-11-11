import { SvelteURL } from 'svelte/reactivity';
import * as v from 'valibot';
import { logger } from '../../../shared/logger';
import { withStorageVersion } from '../../../shared/storageAccess';
import { LATERFEED_AUTH_CHANGED_KEY, LaterFeedProgressSignalSchema, type LaterFeedAccountProgress, type LaterFeedAuthError, type LaterFeedAuthResult } from '../../../shared/laterfeedAuth';
import { EMPTY_PLUS_STATE, type LaterFeedPlusState } from '../../../shared/laterfeedPlus';
import type { LaterFeedAccountAction } from '../../../shared/laterfeedMessages';
import type { PlusFlow } from './flow';
import { loadPlusOffer, type PlusOfferState } from './offer';
import { LaterFeedApi } from '../../../shared/laterfeedApi';

const errors = {
  unconfigured: 'Plus isn’t configured in this build.',
  unavailable: 'We couldn’t check your access. Please try again.',
  'invalid-response': 'The service returned a response we couldn’t verify. Please try again.',
  'rate-limited': 'Too many requests. Please wait before trying again.',
  'signed-out': 'Your session ended. Sign in again to continue.',
  checkout: 'The purchase page could not be opened. Please try again.',
  'checkout-unavailable': 'The payment service is unavailable. Your attempt is saved. Check again to continue the same attempt.',
  'checkout-timeout': 'The payment service didn’t respond in time. Your attempt is saved. Check again before starting another payment.',
  'checkout-rejected': 'The payment service rejected this request. Contact support if it continues.',
  'settings-reset': 'You’re signed out. We couldn’t update your settings. Please try again.',
};
const browserFailureMessage = 'The request could not finish. Check your device’s date and time, then try again.';
function authErrorMessage(error: LaterFeedAuthError, action: LaterFeedAccountAction): string {
  switch (error) {
    case 'busy': return 'Another account operation is still running. Wait for it to finish, then try again.';
    case 'cancelled': return 'Sign-in was cancelled. You can try again.';
    case 'failed': return action === 'LATERFEED_SIGN_IN' ? browserFailureMessage : 'The request could not finish. Please try again.';
    case 'unconfigured': return errors.unconfigured;
    case 'unavailable': return action === 'LATERFEED_SIGN_OUT'
      ? 'We couldn’t confirm sign-out. Your saved session is kept on this device so you can try again.' : errors.unavailable;
    case 'rate-limited': return errors['rate-limited'];
    case 'invalid-response': return errors['invalid-response'];
    case 'expired': return 'Sign-in timed out. Please try again.';
    case 'rejected': return 'The service rejected this request. Please try again.';
    case 'storage': return 'The extension couldn’t update the saved account. Please try again.';
  }
}

/** Live worker-owned sign-in, access and checkout; no studio storage is consulted. */
export class PlusStore implements PlusFlow {
  readonly isPreview = false;
  private plus = $state<LaterFeedPlusState>({ ...EMPTY_PLUS_STATE });
  account = $state<PlusFlow['account']>(null);
  busy = $state(false);
  initialized = $state(false);
  private action: LaterFeedAccountAction | 'open-full-view' | null = null;
  cancelled = $state(false);
  serviceBusy = $state(false);
  progress = $state<LaterFeedAccountProgress | null>(null);
  configured = $state(false);
  error = $state('');
  offerState = $state<PlusOfferState>({ status: 'loading' });
  private offerRequest: Promise<void> | undefined;
  private initialization: Promise<void> | undefined;
  private expires: ReturnType<typeof setTimeout> | undefined;
  private updatePending = false;

  get access(): LaterFeedPlusState['access'] { return this.plus.access; }
  get trialEndsAt(): string | null { return this.plus.trialEndsAt; }
  get checkoutStatus(): LaterFeedPlusState['checkout'] { return this.plus.checkout; }
  get phase(): PlusFlow['phase'] { return this.hasAccess ? 'complete' : this.plus.ended ? 'ended' : 'offer'; }
  get hasAccess(): boolean { return this.access !== 'free'; }
  get canUseFullFeed(): boolean { return this.hasAccess; }
  get canUseHorizontalTopRow(): boolean { return this.hasAccess; }
  get canUsePlaylist(): boolean { return this.hasAccess; }
  get canUseLargeSync(): boolean { return this.hasAccess; }

  initialize(): Promise<void> {
    this.initialization ??= this.run('LATERFEED_AUTH_STATE').finally(() => { this.initialized = true; });
    return this.initialization;
  }

  setupAccessListener(): () => void {
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session' || !changes[LATERFEED_AUTH_CHANGED_KEY]) return;
      const signal = v.safeParse(LaterFeedProgressSignalSchema, changes[LATERFEED_AUTH_CHANGED_KEY].newValue);
      if (signal.success) {
        // A local IPC call can be waiting on Google. Progress must not wait behind its result.
        this.progress = signal.output.progress;
        this.serviceBusy = true;
        return;
      }
      if (this.busy) this.updatePending = true;
      else void this.run('LATERFEED_ACCOUNT_UPDATE');
    };
    chrome.storage.onChanged.addListener(changed);
    return () => { chrome.storage.onChanged.removeListener(changed); clearTimeout(this.expires); };
  }

  loadOffer(): Promise<void> {
    this.offerRequest ??= this.fetchOffer();
    return this.offerRequest;
  }
  private async fetchOffer(): Promise<void> {
    // Revalidate a known offer without replacing it with a loading placeholder.
    if (this.offerState.status !== 'ready') this.offerState = { status: 'loading' };
    try { this.offerState = await loadPlusOffer(__LATERFEED_API_ORIGIN__ ? new LaterFeedApi(__LATERFEED_API_ORIGIN__) : null); }
    catch {
      logger.error('Failed to load the LaterFeed Plus offer');
      this.offerState = { status: 'unavailable', reason: 'unavailable' };
    }
    finally { this.offerRequest = undefined; }
  }

  request(): void {
    this.error = '';
    window.location.hash = 'plus';
  }
  async signIn(): Promise<void> { await this.run('LATERFEED_SIGN_IN'); }
  async signOut(): Promise<void> { await this.run('LATERFEED_SIGN_OUT'); }
  async refreshAccess(): Promise<void> {
    if (this.serviceBusy) await this.run('LATERFEED_ACCOUNT_UPDATE');
    else await this.run('LATERFEED_PLUS_REFRESH', { checkCheckout: true });
  }
  async retry(surface: 'popup' | 'full'): Promise<void> {
    if (this.plus.error === 'settings-reset') { await this.signOut(); return; }
    switch (this.action) {
      case 'LATERFEED_SIGN_OUT': await this.signOut(); break;
      case 'LATERFEED_SIGN_IN': await this.signIn(); break;
      case 'LATERFEED_CHECKOUT': await this.checkout(surface); break;
      case 'LATERFEED_CHECKOUT_RESTART': await this.restartCheckout(surface); break;
      case 'open-full-view': this.openFullView(); break;
      default: await this.refreshAccess();
    }
  }
  async loadCheckout(): Promise<void> {
    await this.initialize();
    if (this.account && !this.serviceBusy && this.checkoutStatus !== 'none') await this.run('LATERFEED_CHECKOUT_STATE');
  }
  async restartCheckout(surface: 'popup' | 'full'): Promise<void> {
    await this.run('LATERFEED_CHECKOUT_RESTART', { openFullView: surface === 'popup' });
  }

  async checkout(surface: 'popup' | 'full'): Promise<void> {
    // The worker owns sign-in and checkout continuation even after this popup closes.
    await this.run('LATERFEED_CHECKOUT', { openFullView: surface === 'popup' });
  }

  private async run(action: LaterFeedAccountAction, options: { checkCheckout?: boolean; openFullView?: boolean } = {}): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.progress = null;
    this.action = action;
    this.cancelled = false;
    this.error = '';
    try {
      const result: LaterFeedAuthResult = await chrome.runtime.sendMessage(withStorageVersion({ type: action,
        ...(options.openFullView ? { openFullView: true } : {}),
      }));
      this.applyResult(result, result.action ?? action);
      if (options.checkCheckout && result.ok && !this.serviceBusy && !this.plus.error && this.checkoutStatus !== 'none') {
        const checkout: LaterFeedAuthResult = await chrome.runtime.sendMessage(withStorageVersion({ type: 'LATERFEED_CHECKOUT_STATE' }));
        this.applyResult(checkout, checkout.action ?? 'LATERFEED_CHECKOUT_STATE');
      }
    } catch {
      logger.error('LaterFeed account request failed');
      this.error = 'The extension could not complete this request. Please try again.';
    } finally {
      // Another panel's worker operation must not latch this UI disabled if its final notification is lost.
      // The worker still serializes/rejects overlapping mutations.
      this.busy = false;
      if (this.updatePending) {
        this.updatePending = false;
        await this.run('LATERFEED_ACCOUNT_UPDATE');
      }
    }
  }

  private applyResult(result: LaterFeedAuthResult, action: LaterFeedAccountAction): void {
    this.action = action;
    this.cancelled = !result.ok && result.error === 'cancelled';
    if (!result.ok && !result.state) {
      this.serviceBusy = false;
      this.progress = null;
      this.error = authErrorMessage(result.error, action);
      return;
    }
    const state = result.state;
    if (!state) return;
    const previous = this.access;
    this.account = state.account;
    this.serviceBusy = state.busy;
    this.progress = state.busy ? state.progress ?? null : null;
    this.configured = state.configured;
    // Reads cannot replace a checkout attempt. `saved` only reports its continuation,
    // so retain the last checked status until a checkout read provides a new result.
    const reading = action === 'LATERFEED_AUTH_STATE' || action === 'LATERFEED_PLUS_REFRESH'
      || action === 'LATERFEED_CHECKOUT_STATE' || action === 'LATERFEED_ACCOUNT_UPDATE';
    const checkout = reading && state.plus?.checkout === 'saved' && this.checkoutStatus !== 'none'
      ? this.checkoutStatus : state.plus?.checkout ?? 'none';
    this.plus = { ...EMPTY_PLUS_STATE, ...state.plus, checkout };
    // Preserve the ended notice when an access check downgrades a previously active account.
    if (this.account && previous !== 'free' && this.access === 'free') this.plus.ended = true;
    this.error = !result.ok ? authErrorMessage(result.error, action) : state.plus?.error ? errors[state.plus.error] : '';
    clearTimeout(this.expires);
    if (this.trialEndsAt) {
      this.expires = setTimeout(() => {
        // Expiry never grants a grace period while the worker rechecks.
        if (this.trialEndsAt && Date.parse(this.trialEndsAt) <= Date.now()) {
          this.plus.access = 'free';
          this.plus.ended = true;
        }
        void this.refreshAccess();
      }, Math.min(2_147_483_647, Math.max(0, Date.parse(this.trialEndsAt) - Date.now())));
    }
  }

  openFullView(): void {
    this.action = 'open-full-view';
    this.cancelled = false;
    this.error = '';
    const url = new SvelteURL(chrome.runtime.getURL('src/pages/options/index.html'));
    url.hash = 'plus';
    void chrome.tabs.create({ url: url.href }).catch(() => {
      logger.error('Failed to open LaterFeed Plus in a tab');
      this.error = 'The full view could not be opened. Please try again.';
    });
  }

}
