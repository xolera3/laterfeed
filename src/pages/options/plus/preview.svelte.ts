import { SvelteURL, SvelteURLSearchParams } from 'svelte/reactivity';
import * as v from 'valibot';
import type { LaterFeedPlusState } from '../../../shared/laterfeedPlus';
import type { SyncType } from '../../../shared/types';
import { accountSettingsKey, DEFAULT_SYNC_META } from '../../../shared/storage';
import { SettingsStore } from '../stores/settings.svelte';
import {
  PREVIEW_ACCOUNTS, PREVIEW_STORAGE_KEY, readPreviewState, writePreviewState,
  type PlusPreviewState,
} from './previewState';
import type { PlusFlow } from './flow';
import type { PlusOfferState } from './offer';

const PREVIEW_OFFER = {
  group: 'studio', plan: 'plus', billingType: 'one_time', amountMinor: 1000,
  currency: 'USD', trialDurationDays: 7,
} satisfies Extract<PlusOfferState, { status: 'ready' }>['offer'];

/** A UI-only service stub. It never reads or writes chrome.storage. */
export class PlusPreviewStore extends SettingsStore implements PlusFlow {
  serviceBusy = $state(false);
  progress = $state<PlusFlow['progress']>(null);
  readonly isPreview = true;
  initialized = $state(true);
  cancelled = $state(false);
  access = $state<PlusPreviewState['access']>('free');
  private accountEmail = $state<string | null>(null);
  busy = $state(false);
  readonly configured = true;
  get trialEndsAt(): string | null { return this.access === 'trial' ? '2026-11-16T12:00:00Z' : null; }
  checkoutStatus = $state<LaterFeedPlusState['checkout']>('none');
  private phase = $state<PlusPreviewState['phase']>('offer');
  private actionError = $state('');
  get error(): string { return this.actionError || (this.phase === 'unavailable' ? 'LaterFeed is temporarily unavailable.' : ''); }
  set error(value: string) { this.actionError = value; }
  get ended(): boolean { return this.phase === 'ended'; }
  get purchaseIntro(): PlusFlow['purchaseIntro'] {
    return this.phase === 'checkout'
      ? { heading: 'Complete your purchase', description: 'Use the studio controls to preview the payment result.' } : undefined;
  }
  offerState = $state<PlusOfferState>({ status: 'ready', offer: PREVIEW_OFFER });
  onRequest = () => { window.location.hash = 'plus'; };
  private stopPreviewListener: (() => void) | undefined;
  private previewSyncTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    super();
    this.activeAccountId = PREVIEW_ACCOUNTS[0].id;
    this.loaded = true;
    const checkout = v.safeParse(v.picklist(['none', 'saved', 'pending', 'unknown', 'ready', 'failed', 'expired', 'completed']), new SvelteURLSearchParams(window.location.search).get('checkout'));
    if (checkout.success) this.checkoutStatus = checkout.output;
    this.refresh();
    const offer = new SvelteURLSearchParams(window.location.search).get('offer');
    if (offer === 'loading') this.offerState = { status: 'loading' };
    if (offer === 'unavailable') this.offerState = { status: 'unavailable', reason: 'unavailable' };
    if (offer === 'paused') this.offerState = { status: 'ready', offer: PREVIEW_OFFER, checkoutPaused: true };
    switch (new SvelteURLSearchParams(window.location.search).get('ui')) {
      case 'checking': this.initialized = false; break;
      case 'signing-in': this.busy = true; this.progress = 'signing-in'; break;
      case 'worker-busy': this.serviceBusy = true; this.progress = 'signing-in'; break;
      case 'cancelled':
        this.cancelled = true;
        this.error = 'Sign-in cancelled.';
        break;
      case 'access-error':
        this.error = 'LaterFeed is temporarily unavailable.';
        break;
      case 'signout-error':
        this.accountEmail = 'alex@example.com';
        this.error = 'LaterFeed is unavailable. Session kept on this device.';
        break;
      case 'signed-in-free': this.accountEmail = 'alex@example.com'; break;
      case 'long-email': this.accountEmail = 'alex.with.a.very.long.account.address@example.com'; break;
    }
  }

  get hasAccess(): boolean { return this.access !== 'free'; }
  get account(): PlusFlow['account'] {
    return this.accountEmail || this.hasAccess || this.checkoutStatus !== 'none'
      ? { email: this.accountEmail ?? 'alex@example.com' } : null;
  }

  async loadOffer(): Promise<void> {
    this.offerState = { status: 'ready', offer: PREVIEW_OFFER };
  }

  refresh(): void {
    const state = readPreviewState();
    this.selectedAccountId = state.selectedAccountId;
    this.displayedAccountId = state.selectedAccountId;
    this.settings = state.accountSettings.profiles[accountSettingsKey(state.selectedAccountId)].settings;
    this.syncMeta = this.selectedAccountIsActive ? state.syncMeta : { ...DEFAULT_SYNC_META };
    this.access = state.access;
    this.phase = state.phase;
  }

  private persist(): boolean {
    const state = readPreviewState();
    if (this.selectedAccountId !== state.selectedAccountId || this.access !== state.access) {
      this.refresh();
      this.error = 'Your profile or access changed. Please choose again.';
      return false;
    }
    state.accountSettings.profiles[accountSettingsKey(state.selectedAccountId)].settings = $state.snapshot(this.settings);
    const saved = writePreviewState({
      ...state, access: this.access,
      phase: this.phase,
    });
    if (!saved) this.refresh();
    this.error = saved ? '' : 'Changes could not be saved. Please try again.';
    return saved;
  }

  override async loadAll(): Promise<void> { this.refresh(); }
  override async save(): Promise<void> {
    if (this.persist()) this.showToast('Settings saved');
    else this.showToast(this.error, true);
  }

  override async savePlaylistId(playlistId: string): Promise<void> {
    this.updateSetting('playlistId', playlistId);
    if (!this.persist()) {
      this.showToast(this.error, true);
      return;
    }
    if (!this.canSync) return;
    clearTimeout(this.previewSyncTimer);
    this.simulateSync('full');
  }

  override triggerSync(type: 'FULL_SYNC' | 'MANUAL_SYNC'): void {
    if (this.canSync && !this.isSyncing) this.simulateSync(type === 'FULL_SYNC' ? 'full' : 'quick');
  }

  private simulateSync(type: SyncType): void {
    this.syncProgress = { type, runId: crypto.randomUUID(), phase: 'fetching', fetched: 20, total: this.settings.maxVideos, page: 1, startedAt: Date.now() };
    this.previewSyncTimer = setTimeout(() => {
      this.syncProgress = null;
      this.showToast('Preview sync complete');
    }, 12000);
  }

  override async cancelSync(): Promise<void> {
    if (!this.canCancelSync) return;
    clearTimeout(this.previewSyncTimer);
    this.syncProgress = null;
    this.showSyncCancelled();
  }

  override setupListeners(): () => void {
    const update = (event: StorageEvent) => {
      if (event.key === PREVIEW_STORAGE_KEY || event.key === null) this.refresh();
    };
    window.addEventListener('storage', update);
    this.stopPreviewListener = () => window.removeEventListener('storage', update);
    return this.stopPreviewListener;
  }

  override destroy(): void {
    clearTimeout(this.previewSyncTimer);
    this.stopPreviewListener?.();
    super.destroy();
  }

  request(): void {
    const showEndedNotice = this.phase === 'ended';
    this.phase = showEndedNotice ? 'ended' : 'offer';
    if (!this.persist()) return;
    this.onRequest();
  }

  setPhase(phase: PlusPreviewState['phase']): void {
    this.refresh();
    this.phase = phase;
    this.persist();
  }

  simulateAccess(access: Exclude<PlusPreviewState['access'], 'free'>): void {
    const state = readPreviewState();
    const saved = writePreviewState({ ...state, access, phase: 'complete' });
    this.refresh();
    this.error = saved ? '' : 'Changes could not be saved. Please try again.';
  }

  async initialize(): Promise<void> { /* The studio owns its isolated scenario. */ }
  setupAccessListener(): () => void { return () => {}; }
  async signIn(): Promise<void> { this.error = ''; this.cancelled = false; this.simulateAccess('trial'); }
  async signOut(): Promise<void> {
    this.error = '';
    this.accountEmail = null;
    this.checkoutStatus = 'none';
    const { downgradePreviewState } = await import('./previewState');
    writePreviewState(downgradePreviewState(readPreviewState()));
    this.refresh();
    this.setPhase('offer');
  }
  async refreshAccess(): Promise<void> {
    this.error = '';
    this.serviceBusy = false;
    this.busy = true;
    try {
      if (this.checkoutStatus !== 'none') {
        // Preview both real read phases so button progress and geometry can be inspected.
        this.progress = 'checking-access';
        await new Promise(resolve => setTimeout(resolve, 750));
        this.progress = 'checking-payment';
        await new Promise(resolve => setTimeout(resolve, 750));
      }
      this.refresh();
    } finally { this.busy = false; this.progress = null; }
  }
  async loadCheckout(_options?: { paymentReturn?: boolean }): Promise<void> { /* Studio never reads service checkout attempts. */ }
  async restartCheckout(): Promise<void> { this.checkoutStatus = 'ready'; }

  async checkout(surface: 'popup' | 'full'): Promise<void> {
    if (this.checkoutStatus !== 'none') { this.checkoutStatus = 'ready'; return; }
    if (surface === 'popup') this.openPreview('checkout');
    else this.setPhase('checkout');
  }

  openFullView(): void { this.openPreview('offer'); }

  private openPreview(phase: 'checkout' | 'offer'): void {
    this.setPhase(phase);
    if (this.error) return;
    const url = new SvelteURL('../preview/app.html', window.location.href);
    const params = new SvelteURLSearchParams(window.location.search);
    url.searchParams.set('surface', 'full');
    const offer = params.get('offer');
    if (offer === 'loading' || offer === 'unavailable' || offer === 'paused') url.searchParams.set('offer', offer);
    if (this.checkoutStatus !== 'none') url.searchParams.set('checkout', this.checkoutStatus);
    const ui = params.get('ui');
    if (ui) url.searchParams.set('ui', ui);
    url.hash = 'plus';
    const opened = window.open(url.href, 'laterfeed-plus-preview');
    if (!opened) this.error = 'The new view was blocked. Allow pop-ups and try again.';
  }
}
