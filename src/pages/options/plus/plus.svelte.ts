import { SvelteURL } from 'svelte/reactivity';
import { logger } from '../../../shared/logger';
import { withStorageVersion } from '../../../shared/storageAccess';
import { LATERFEED_AUTH_CHANGED_KEY, type LaterFeedAuthAction, type LaterFeedAuthResult } from '../../../shared/laterfeedAuth';
import type { LaterFeedPlusAction, LaterFeedPlusState } from '../../../shared/laterfeedPlus';
import type { SettingsStore } from '../stores/settings.svelte';
import { type PlusFlow, type PendingPlusChange } from './flow';
import { loadPlusOffer, type PlusOfferState } from './offer';

const errors = {
  unconfigured: 'Plus isn’t configured in this build.',
  unavailable: 'We couldn’t check your access. Please try again.',
  'invalid-response': 'Your access could not be verified. Please try again.',
  'rate-limited': 'Too many requests. Please wait before trying again.',
  'signed-out': 'Your session ended. Sign in again to continue.',
  checkout: 'The payment page could not be opened. Select Buy Plus to try again.',
};

/** Live worker-owned sign-in, access and checkout; no studio storage is consulted. */
export class PlusStore implements PlusFlow {
  readonly isPreview = false;
  access = $state<PlusFlow['access']>('free');
  account = $state<PlusFlow['account']>(null);
  busy = $state(false);
  configured = $state(false);
  trialEndsAt = $state<string | null>(null);
  phase = $state<PlusFlow['phase']>('offer');
  pending = $state<PlusFlow['pending']>(null);
  error = $state('');
  offerState = $state<PlusOfferState>({ status: 'loading' });
  checkoutStatus = $state<LaterFeedPlusState['checkout']>('none');
  private offerRequest: Promise<void> | undefined;
  private initialization: Promise<void> | undefined;
  private expires: ReturnType<typeof setTimeout> | undefined;
  private requestPending = false;

  constructor(private readonly settings: SettingsStore) {}

  get hasAccess(): boolean { return this.access !== 'free'; }
  get canUseFullFeed(): boolean { return this.hasAccess; }
  get canUseHorizontalTopRow(): boolean { return this.hasAccess; }
  get canUsePlaylist(): boolean { return this.hasAccess; }
  get canUseLargeSync(): boolean { return this.hasAccess; }

  initialize(): Promise<void> {
    this.initialization ??= this.run('LATERFEED_AUTH_STATE');
    return this.initialization;
  }

  setupAccessListener(): () => void {
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[LATERFEED_AUTH_CHANGED_KEY] && !this.requestPending) void this.run('LATERFEED_AUTH_STATE');
    };
    chrome.storage.onChanged.addListener(changed);
    return () => { chrome.storage.onChanged.removeListener(changed); clearTimeout(this.expires); };
  }

  loadOffer(): Promise<void> {
    this.offerRequest ??= this.fetchOffer();
    return this.offerRequest;
  }
  private async fetchOffer(): Promise<void> {
    this.offerState = { status: 'loading' };
    try { this.offerState = await loadPlusOffer(__LATERFEED_API_ORIGIN__); }
    catch {
      logger.error('Failed to load the LaterFeed Plus offer');
      this.offerState = { status: 'unavailable', reason: 'unavailable' };
    }
    finally { this.offerRequest = undefined; }
  }

  request(change?: PendingPlusChange): void {
    this.pending = change && this.settings.selectedAccountId ? { accountId: this.settings.selectedAccountId, change } : null;
    this.setPhase('offer');
    window.location.hash = 'plus';
  }
  setPhase(phase: PlusFlow['phase']): void { this.phase = phase; this.error = ''; }
  async signIn(): Promise<void> { await this.run('LATERFEED_SIGN_IN'); }
  async signOut(): Promise<void> { await this.run('LATERFEED_SIGN_OUT'); }
  async refreshAccess(): Promise<void> { await this.run('LATERFEED_PLUS_REFRESH'); }

  startService(_phase: 'checkout', _surface: 'popup' | 'full'): void {
    void this.buy();
  }
  private async buy(): Promise<void> {
    if (this.busy) return;
    // The worker owns sign-in and checkout continuation even after this popup closes.
    await this.run('LATERFEED_CHECKOUT');
  }

  private async run(action: LaterFeedAuthAction | LaterFeedPlusAction): Promise<void> {
    if (this.requestPending) return;
    this.busy = true;
    this.requestPending = true;
    let remoteBusy = false;
    this.error = '';
    this.checkoutStatus = 'none';
    try {
      const result: LaterFeedAuthResult = await chrome.runtime.sendMessage(withStorageVersion({ type: action }));
      if (!result.ok && !result.state) {
        this.error = result.error === 'cancelled' ? 'Sign-in was closed. You can try again.'
          : result.error === 'unconfigured' ? errors.unconfigured : 'The request could not finish. Please try again.';
        return;
      }
      const state = result.state;
      if (!state) return;
      remoteBusy = state.busy;
      const previous = this.access;
      this.account = state.account;
      this.configured = state.configured;
      this.access = state.plus?.access ?? 'free';
      this.trialEndsAt = state.plus?.trialEndsAt ?? null;
      this.error = state.plus?.error ? errors[state.plus.error] : result.ok ? '' : 'The request could not finish. Please try again.';
      if (!result.ok && result.error === 'cancelled') this.error = 'Sign-in was closed. You can try again.';
      this.checkoutStatus = state.plus?.checkout ?? 'none';
      clearTimeout(this.expires);
      if (this.trialEndsAt) {
        this.expires = setTimeout(() => {
          // Expiry never grants a grace period while the worker rechecks.
          if (this.trialEndsAt && Date.parse(this.trialEndsAt) <= Date.now()) this.access = 'free';
          void this.refreshAccess();
        }, Math.min(2_147_483_647, Math.max(0, Date.parse(this.trialEndsAt) - Date.now())));
      }
      if (action === 'LATERFEED_SIGN_OUT') this.phase = 'offer';
      else if (this.access === 'free' && (state.plus?.ended || previous !== 'free')) this.phase = 'ended';
      if (this.hasAccess) this.phase = 'complete';
    } catch {
      logger.error('LaterFeed account request failed');
      this.error = 'The extension could not complete this request. Please try again.';
    } finally { this.requestPending = false; this.busy = remoteBusy; }
  }

  openFullView(_phase: 'offer' | 'checkout'): void {
    this.error = '';
    const url = new SvelteURL(chrome.runtime.getURL('src/pages/options/index.html'));
    url.hash = 'plus';
    void chrome.tabs.create({ url: url.href }).catch(() => {
      logger.error('Failed to open LaterFeed Plus in a tab');
      this.error = 'The full view could not be opened. Please try again.';
    });
  }

  continueSelection(): boolean {
    if (!this.hasAccess) return false;
    const pending = this.pending;
    if (pending && (pending.accountId !== this.settings.selectedAccountId || this.settings.settings[pending.change.key] !== pending.change.previous)) {
      this.error = 'Your profile or settings changed. Return to settings to choose again.';
      return false;
    }
    const change = pending?.change;
    if (change?.key === 'displayMode') this.settings.updateSetting('displayMode', change.value);
    if (change?.key === 'horizontalTopRow') this.settings.updateSetting('horizontalTopRow', change.value);
    if (change?.key === 'playlistId') this.settings.updateSetting('playlistId', change.value);
    if (change?.key === 'maxVideos') this.settings.updateSetting('maxVideos', change.value);
    if (change) void this.settings.save(); // SettingsStore owns its IPC failures and toast outcome.
    this.pending = null;
    return true;
  }
}
