import { SvelteURL, SvelteURLSearchParams } from 'svelte/reactivity';
import { accountSettingsKey, DEFAULT_SYNC_META } from '../../../shared/storage';
import { SettingsStore } from '../stores/settings.svelte';
import {
  PREVIEW_ACCOUNTS, PREVIEW_STORAGE_KEY, readPreviewState, writePreviewState,
  type PlusPreviewState,
} from './previewState';
import type { PendingPlusChange, PlusFlow } from './flow';
import type { PlusOfferState } from './offer';

const PREVIEW_OFFER = {
  group: 'studio', plan: 'plus', billingType: 'one_time', amountMinor: 1000,
  currency: 'USD', trialDurationDays: 7,
} satisfies Extract<PlusOfferState, { status: 'ready' }>['offer'];

/** A UI-only service stub. It never reads or writes chrome.storage. */
export class PlusPreviewStore extends SettingsStore implements PlusFlow {
  readonly isPreview = true;
  access = $state<PlusPreviewState['access']>('free');
  pending = $state<PlusPreviewState['pending']>(null);
  account = $state<{ email: string | null } | null>(null);
  readonly busy = false;
  readonly configured = true;
  get trialEndsAt(): string | null { return this.access === 'trial' ? '2026-11-16T12:00:00Z' : null; }
  readonly checkoutStatus = 'none';
  phase = $state<PlusPreviewState['phase']>('offer');
  error = $state('');
  offerState = $state<PlusOfferState>({ status: 'ready', offer: PREVIEW_OFFER });
  onRequest = () => { window.location.hash = 'plus'; };
  private stopPreviewListener: (() => void) | undefined;

  constructor() {
    super();
    this.activeAccountId = PREVIEW_ACCOUNTS[0].id;
    this.loaded = true;
    this.refresh();
    const offer = new SvelteURLSearchParams(window.location.search).get('offer');
    if (offer === 'loading') this.offerState = { status: 'loading' };
    if (offer === 'unavailable') this.offerState = { status: 'unavailable', reason: 'unavailable' };
  }

  get hasAccess(): boolean { return this.access !== 'free'; }
  get canUseFullFeed(): boolean { return this.hasAccess; }
  get canUseHorizontalTopRow(): boolean { return this.hasAccess; }
  get canUsePlaylist(): boolean { return this.hasAccess; }
  get canUseLargeSync(): boolean { return this.hasAccess; }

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
    this.pending = state.pending;
    this.account = state.access !== 'free' ? { email: 'alex@example.com' } : null;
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
      pending: $state.snapshot(this.pending), phase: this.phase,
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

  override triggerSync(): void { this.showToast('UI preview — no YouTube sync was started'); }

  override setupListeners(): () => void {
    const update = (event: StorageEvent) => {
      if (event.key === PREVIEW_STORAGE_KEY || event.key === null) this.refresh();
    };
    window.addEventListener('storage', update);
    this.stopPreviewListener = () => window.removeEventListener('storage', update);
    return this.stopPreviewListener;
  }

  override destroy(): void {
    this.stopPreviewListener?.();
    super.destroy();
  }

  request(change?: PendingPlusChange): void {
    this.pending = change && this.selectedAccountId ? { accountId: this.selectedAccountId, change } : null;
    const showEndedNotice = this.phase === 'ended' && !change;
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

  continueSelection(): boolean {
    this.refresh();
    const pending = this.pending;
    if (!this.hasAccess) return false;
    if (pending && pending.accountId !== this.selectedAccountId) {
      this.error = 'Your profile changed. Return to settings to choose again.';
      return false;
    }
    const change = pending?.change;
    if (change && this.settings[change.key] !== change.previous) {
      this.error = 'Your settings changed in another view. Return to settings to choose again.';
      return false;
    }
    if (change?.key === 'displayMode') this.settings.displayMode = change.value;
    if (change?.key === 'horizontalTopRow') this.settings.horizontalTopRow = change.value;
    if (change?.key === 'playlistId') this.settings.playlistId = change.value;
    if (change?.key === 'maxVideos') this.settings.maxVideos = change.value;
    this.pending = null;
    this.phase = 'offer';
    return this.persist();
  }

  async initialize(): Promise<void> { /* The studio owns its isolated scenario. */ }
  setupAccessListener(): () => void { return () => {}; }
  async signIn(): Promise<void> { this.simulateAccess('trial'); }
  async signOut(): Promise<void> {
    const { downgradePreviewState } = await import('./previewState');
    writePreviewState(downgradePreviewState(readPreviewState()));
    this.refresh();
    this.setPhase('offer');
  }
  async refreshAccess(): Promise<void> { this.refresh(); }

  startService(phase: 'checkout', surface: 'popup' | 'full'): void {
    if (surface === 'popup') this.openFullView(phase);
    else this.setPhase(phase);
  }

  openFullView(phase: 'checkout' | 'offer'): void {
    this.setPhase(phase);
    if (this.error) return;
    const url = new SvelteURL('../preview/app.html', window.location.href);
    const params = new SvelteURLSearchParams(window.location.search);
    url.searchParams.set('surface', 'full');
    if (params.get('icon') === 'diamond') {
      url.searchParams.set('icon', 'diamond');
    }
    const edit = params.get('edit');
    if (edit === 'corner' || edit === 'inline') url.searchParams.set('edit', edit);
    const offer = params.get('offer');
    if (offer === 'loading' || offer === 'unavailable') url.searchParams.set('offer', offer);
    url.hash = 'plus';
    const opened = window.open(url.href, 'laterfeed-plus-preview');
    if (!opened) this.error = 'The new view was blocked. Allow pop-ups and try again.';
  }
}
