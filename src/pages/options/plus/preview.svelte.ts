import { SvelteURL, SvelteURLSearchParams } from 'svelte/reactivity';
import * as v from 'valibot';
import type { LaterFeedPlusState } from '../../../shared/laterfeedPlus';
import type { SyncType, UserPlaylist } from '../../../shared/types';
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

function previewThumb(bg: string, accent: string, stripe: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="${bg}"/><circle cx="122" cy="24" r="34" fill="${accent}" fill-opacity="0.32"/><rect x="14" y="54" width="68" height="8" rx="3" fill="${stripe}" fill-opacity="0.7"/><rect x="14" y="68" width="42" height="6" rx="3" fill="${stripe}" fill-opacity="0.38"/></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

const PREVIEW_USER_PLAYLISTS: UserPlaylist[] = [
  {
    id: 'WL',
    title: 'Watch Later',
    thumbnailUrl: previewThumb('#182433', '#2b89f5', '#cfe5ff'),
    videoCountText: '2,965 videos',
    subtitle: 'Private',
    kind: 'playlist',
  },
  {
    id: 'PL_PREVIEW_LIBRARY',
    title: 'Weekend Watchlist',
    thumbnailUrl: previewThumb('#1f261e', '#4caf50', '#d8f3d9'),
    videoCountText: '29 videos',
    subtitle: 'Unlisted',
    kind: 'playlist',
  },
  {
    id: 'PL_PREVIEW_ARCHIVE',
    title: 'Archive',
    thumbnailUrl: previewThumb('#28211b', '#c5a66b', '#f2e4c7'),
    videoCountText: '14 videos',
    subtitle: 'Private',
    kind: 'playlist',
  },
  {
    id: 'PL_PREVIEW_EMPTY',
    title: 'Quick Notes (No Thumbnail)',
    videoCountText: '1 video',
    subtitle: 'Private',
    kind: 'playlist',
  },
  {
    id: 'LL',
    title: 'Liked Videos',
    thumbnailUrl: previewThumb('#2c1c23', '#e05378', '#f8d4de'),
    videoCountText: '2,046 videos',
    subtitle: 'Private',
    kind: 'playlist',
  },
  {
    id: 'PL_PREVIEW_SAVED',
    title: 'Deep Dive Systems Architecture & Performance Talks',
    thumbnailUrl: previewThumb('#1e2230', '#7c8cf8', '#dde1ff'),
    videoCountText: '42 videos',
    subtitle: 'Systems Conf',
    kind: 'playlist',
  },
  {
    id: 'PL_PREVIEW_COURSE',
    title: 'Distributed Systems (Spring Semester)',
    thumbnailUrl: previewThumb('#1b2a2d', '#38b2ac', '#ccf2f0'),
    videoCountText: '12 lessons',
    subtitle: 'CS Lectures',
    kind: 'course',
  },
  {
    id: 'PL_PREVIEW_PODCAST',
    title: 'Engineering Weekly',
    thumbnailUrl: previewThumb('#291f2e', '#b37feb', '#eadbfa'),
    videoCountText: '147 episodes',
    subtitle: 'DevCast',
    kind: 'podcast',
  },
  {
    id: 'RD_PREVIEW_MIX',
    title: 'Mix – Ambient Focus',
    thumbnailUrl: previewThumb('#23202a', '#9580ff', '#ded7ff'),
    subtitle: 'Lofi, Synthwave and more',
    kind: 'mix',
  },
  {
    id: 'YS',
    title: 'Saved Shorts',
    thumbnailUrl: previewThumb('#2e1c1c', '#ff4d4d', '#ffd6d6'),
    videoCountText: '3 videos',
    subtitle: 'Private',
    kind: 'shorts',
  },
];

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
  private previewPickerMode: 'ready' | 'loading' | 'error' | 'empty' = 'ready';
  private previewPlaylistsAccountId: string | null = null;
  private previewPlaylistsTimer: ReturnType<typeof setTimeout> | undefined;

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
    const picker = new SvelteURLSearchParams(window.location.search).get('picker');
    if (picker === 'loading' || picker === 'error' || picker === 'empty') {
      this.previewPickerMode = picker;
    }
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
    if (this.previewPlaylistsAccountId !== null && this.previewPlaylistsAccountId !== this.selectedAccountId) {
      this.previewPlaylistsAccountId = null;
      this.resetUserPlaylistsCache();
    }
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

  override async saveArchivePlaylistId(archivePlaylistId: string): Promise<void> {
    this.updateSetting('archivePlaylistId', archivePlaylistId);
    this.updateSetting(
      'archivePlaylistTitle',
      archivePlaylistId ? (this.getKnownPlaylistTitle(archivePlaylistId) ?? '') : '',
    );
    await this.save();
  }

  override async loadUserPlaylists(options?: { force?: boolean }): Promise<void> {
    const accountId = this.selectedAccountId;
    if (!accountId || !this.selectedAccountIsActive) {
      this.resetUserPlaylistsCache();
      this.userPlaylistsStatus = 'error';
      this.userPlaylistsError = 'Open this account on YouTube to load playlists.';
      return;
    }
    if (!options?.force && this.userPlaylistsStatus === 'loaded' && this.previewPlaylistsAccountId === accountId) {
      return;
    }

    clearTimeout(this.previewPlaylistsTimer);
    this.previewPlaylistsAccountId = accountId;
    this.userPlaylistsStatus = 'loading';
    this.userPlaylistsError = null;
    if (this.previewPickerMode === 'loading') {
      this.userPlaylists = [];
      return;
    }

    await new Promise<void>(resolve => {
      this.previewPlaylistsTimer = setTimeout(() => {
        if (this.previewPickerMode === 'error') {
          this.userPlaylists = [];
          this.userPlaylistsStatus = 'error';
          this.userPlaylistsError = 'Could not load playlists from YouTube.';
        } else if (this.previewPickerMode === 'empty') {
          this.userPlaylists = [];
          this.userPlaylistsStatus = 'loaded';
        } else {
          this.userPlaylists = PREVIEW_USER_PLAYLISTS;
          this.userPlaylistsStatus = 'loaded';
        }
        resolve();
      }, 120);
    });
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
    clearTimeout(this.previewPlaylistsTimer);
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
