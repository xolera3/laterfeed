import { SvelteURL } from 'svelte/reactivity';
import * as v from 'valibot';
import { logger } from '../../../shared/logger';
import { withStorageVersion } from '../../../shared/storageAccess';
import { LATERFEED_AUTH_CHANGED_KEY, LaterFeedProgressSignalSchema, type LaterFeedAccountProgress, type LaterFeedAuthError, type LaterFeedAuthResult } from '../../../shared/laterfeedAuth';
import { EMPTY_PLUS_STATE, type LaterFeedPlusState, type PlusError } from '../../../shared/laterfeedPlus';
import type { LaterFeedAccountAction } from '../../../shared/laterfeedMessages';
import type { PlusFlow } from './flow';
import { loadPlusOffer, type PlusOfferState } from './offer';
import { LaterFeedApi } from '../../../shared/laterfeedApi';

type PlusErrorCode = LaterFeedAuthError | PlusError;

const errorMessages: Record<Exclude<PlusErrorCode, 'checkout-paused'>, string> = {
  unconfigured: 'Plus isn’t configured in this build.',
  offline: 'No internet connection.',
  unavailable: 'LaterFeed is temporarily unavailable.',
  'invalid-response': 'Couldn’t verify the response from LaterFeed.',
  'rate-limited': 'Too many requests. Wait a moment.',
  'signed-out': 'Your session ended. Sign in again to continue.',
  busy: 'Another account action is in progress. Please wait.',
  cancelled: 'Sign-in cancelled.',
  'browser-authorization-failed': 'Google sign-in didn’t complete in the browser.',
  expired: 'Sign-in timed out.',
  rejected: 'Request rejected by LaterFeed.',
  storage: 'Browser storage error. Couldn’t save account state.',
  failed: 'Unexpected error during the request.',
  checkout: 'Couldn’t open the payment tab.',
  'checkout-unavailable': 'Payment service is temporarily unavailable. Your attempt is saved.',
  'checkout-timeout': 'Payment service didn’t respond in time. Your attempt is saved.',
  'checkout-rejected': 'Payment request was rejected. Contact support if this persists.',
  'settings-reset': 'You’re signed out, but Plus settings couldn’t be reset.',
};

const isTransientUnavailable = (error: PlusErrorCode | null): boolean => error === 'unavailable' || error === 'offline';

function formatError(code: Exclude<PlusErrorCode, 'checkout-paused'>, action: LaterFeedAccountAction, hasSavedCheckout = false): string {
  if (code === 'offline') {
    if (action === 'LATERFEED_SIGN_OUT') return 'No internet connection. Session kept on this device.';
    if (hasSavedCheckout) return 'No internet connection. Your payment attempt is saved.';
  }
  if (code === 'unavailable' && action === 'LATERFEED_SIGN_OUT') {
    return 'LaterFeed is unavailable. Session kept on this device.';
  }
  return errorMessages[code] ?? 'Extension background service didn’t respond. Reload this page.';
}

/** Live worker-owned sign-in, access and checkout; no studio storage is consulted. */
export class PlusStore implements PlusFlow {
  readonly isPreview = false;
  private plus = $state<LaterFeedPlusState>({ ...EMPTY_PLUS_STATE });
  account = $state<PlusFlow['account']>(null);
  busy = $state(false);
  initialized = $state(false);
  cancelled = $state(false);
  serviceBusy = $state(false);
  progress = $state<LaterFeedAccountProgress | null>(null);
  configured = $state(false);
  error = $state('');
  private lastError = $state<PlusErrorCode | null>(null);
  private accessCheckFailed = $state(false);
  offerState = $state<PlusOfferState>({ status: 'loading' });
  private offerRequest: Promise<void> | undefined;
  private initialization: Promise<void> | undefined;
  private expires: ReturnType<typeof setTimeout> | undefined;
  private updatePending = false;

  get access(): LaterFeedPlusState['access'] { return this.plus.access; }
  get trialEndsAt(): string | null { return this.plus.access === 'trial' ? this.plus.accessEndsAt : null; }
  get checkoutStatus(): LaterFeedPlusState['checkout'] { return this.plus.checkout; }
  get ended(): boolean { return this.plus.access === 'free' && this.plus.ended; }
  get hasAccess(): boolean { return this.access !== 'free'; }
  get accessUnverified(): boolean { return this.account !== null && !this.hasAccess && this.accessCheckFailed; }
  get retrySettingsReset(): (() => Promise<void>) | undefined {
    return this.lastError === 'settings-reset' ? () => this.run('LATERFEED_RETRY_SETTINGS_RESET') : undefined;
  }

  initialize(): Promise<void> {
    this.initialization ??= this.run('LATERFEED_AUTH_STATE');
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
      this.readAccountUpdate();
    };
    chrome.storage.onChanged.addListener(changed);
    return () => { chrome.storage.onChanged.removeListener(changed); clearTimeout(this.expires); };
  }

  private readAccountUpdate(): void {
    if (this.busy) this.updatePending = true;
    else void this.run('LATERFEED_ACCOUNT_UPDATE');
  }

  loadOffer(): Promise<void> {
    const origin = __LATERFEED_API_ORIGIN__;
    if (!origin) return Promise.resolve();
    this.offerRequest ??= this.fetchOffer(origin);
    return this.offerRequest;
  }
  private async fetchOffer(origin: string): Promise<void> {
    // Revalidate a known offer without replacing it with a loading placeholder.
    if (this.offerState.status !== 'ready') this.offerState = { status: 'loading', checkoutPaused: this.offerState.checkoutPaused };
    const previous = this.offerState;
    try {
      const state = await loadPlusOffer(new LaterFeedApi(origin));
      // An in-flight offer read can predate a definitive pause response from checkout.
      this.offerState = state.status === 'ready' && this.offerState === previous
        ? state : { ...state, checkoutPaused: this.offerState.checkoutPaused ?? state.checkoutPaused };
    }
    catch {
      logger.error('Failed to load the LaterFeed Plus offer');
      this.offerState = { status: 'unavailable', reason: 'unavailable', checkoutPaused: this.offerState.checkoutPaused };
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
  async loadCheckout(options: { paymentReturn?: boolean } = {}): Promise<void> {
    await this.initialize();
    if (!this.account || this.serviceBusy) return;
    if (options.paymentReturn) {
      if (this.checkoutStatus !== 'none') await this.run('LATERFEED_CHECKOUT_STATE');
      return;
    }
    await this.run('LATERFEED_PLUS_REFRESH', { checkCheckout: true, silent: true });
  }
  async restartCheckout(surface: 'popup' | 'full'): Promise<void> {
    if (this.offerState.checkoutPaused) return;
    await this.run('LATERFEED_CHECKOUT_RESTART', { openFullView: surface === 'popup' });
  }

  async checkout(surface: 'popup' | 'full'): Promise<void> {
    if (this.offerState.checkoutPaused && this.checkoutStatus === 'none') return;
    // The worker owns sign-in and checkout continuation even after this popup closes.
    await this.run('LATERFEED_CHECKOUT', { openFullView: surface === 'popup' });
  }

  private async run(
    action: LaterFeedAccountAction,
    options: { checkCheckout?: boolean; openFullView?: boolean; silent?: boolean } = {},
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.progress = null;
    this.cancelled = false;
    this.error = '';
    this.lastError = null;
    try {
      const result: LaterFeedAuthResult = await chrome.runtime.sendMessage(withStorageVersion({ type: action,
        ...(options.openFullView ? { openFullView: true } : {}),
      }));
      this.applyResult(result, result.action ?? action, options.silent);
      if (options.checkCheckout && result.ok && !this.serviceBusy && !result.plusError && this.checkoutStatus !== 'none') {
        const checkout: LaterFeedAuthResult = await chrome.runtime.sendMessage(withStorageVersion({ type: 'LATERFEED_CHECKOUT_STATE' }));
        this.applyResult(checkout, checkout.action ?? 'LATERFEED_CHECKOUT_STATE', options.silent);
      }
    } catch {
      logger.error('LaterFeed account request failed');
      if (!options.silent) this.error = 'Extension background service didn’t respond. Reload this page.';
    } finally {
      if (action === 'LATERFEED_AUTH_STATE') this.initialized = true;
      // Another panel's worker operation must not latch this UI disabled if its final notification is lost.
      // The worker still serializes/rejects overlapping mutations.
      this.busy = false;
      if (this.updatePending) {
        this.updatePending = false;
        await this.run('LATERFEED_ACCOUNT_UPDATE');
      }
    }
  }

  private applyResult(result: LaterFeedAuthResult, action: LaterFeedAccountAction, silent = false): void {
    this.cancelled = !result.ok && result.error === 'cancelled';
    const error = !result.ok ? result.error : result.plusError ?? null;
    this.lastError = error;
    if (!result.ok && !result.state) {
      this.serviceBusy = false;
      this.progress = null;
      if (!(silent && isTransientUnavailable(result.error) && this.hasAccess)) {
        this.error = formatError(result.error, action);
      }
      return;
    }
    const state = result.state;
    if (!state) return;
    this.account = state.account;
    this.serviceBusy = state.busy;
    this.progress = state.busy ? state.progress ?? null : null;
    this.configured = state.configured;
    this.plus = state.plus ?? EMPTY_PLUS_STATE;
    this.accessCheckFailed = result.accessFailure === true;
    this.scheduleExpiry();
    if (error === 'checkout-paused') {
      this.offerState = { ...this.offerState, checkoutPaused: true };
      this.error = '';
    } else if (silent && this.hasAccess && isTransientUnavailable(error)) {
      this.error = '';
    } else if (this.accessUnverified && error === 'invalid-response') {
      this.error = '';
    } else {
      const hasSavedCheckout = this.checkoutStatus !== 'none' && action !== 'LATERFEED_SIGN_IN';
      this.error = error ? formatError(error, action, hasSavedCheckout) : '';
    }
  }

  private scheduleExpiry(): void {
    clearTimeout(this.expires);
    if (this.plus.access !== 'purchased' && this.plus.access !== 'trial') return;
    const remaining = Date.parse(this.plus.accessEndsAt) - Date.now();
    if (remaining <= 0) {
      this.plus = { checkout: this.plus.checkout, access: 'free', ended: true };
      return;
    }
    this.expires = setTimeout(() => {
      this.scheduleExpiry();
      if (this.plus.access === 'free') this.readAccountUpdate();
    }, Math.min(2_147_483_647, remaining));
  }

  openFullView(): void {
    this.cancelled = false;
    this.error = '';
    const url = new SvelteURL(chrome.runtime.getURL('src/pages/options/index.html'));
    url.hash = 'plus';
    void chrome.tabs.create({ url: url.href }).catch(() => {
      logger.error('Failed to open LaterFeed Plus in a tab');
      this.error = 'Couldn’t open the full tab.';
    });
  }

}
