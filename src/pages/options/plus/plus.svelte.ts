import * as v from 'valibot';
import { SvelteURL, SvelteURLSearchParams } from 'svelte/reactivity';
import { hasVerifiedPlusAccess } from '../../../shared/plusAccess';
import { logger } from '../../../shared/logger';
import type { SettingsStore } from '../stores/settings.svelte';
import { PlusFeatureSchema, PlusServicePhaseSchema, type PlusFlow, type PendingPlusChange } from './flow';
import { loadPlusOffer, type PlusOfferState } from './offer';

/** Live offer with explicit activation/purchase placeholders; never simulates access. */
export class PlusStore implements PlusFlow {
  readonly isPreview = false;
  readonly access = 'free';
  feature = $state<PlusFlow['feature']>(null);
  phase = $state<PlusFlow['phase']>('offer');
  pending = $state<PlusFlow['pending']>(null);
  error = $state('');
  offerState = $state<PlusOfferState>({ status: 'loading' });
  private offerRequest: Promise<void> | undefined;

  constructor(private readonly settings: SettingsStore) {
    const params = new SvelteURLSearchParams(window.location.search);
    const feature = v.safeParse(PlusFeatureSchema, params.get('plusFeature'));
    const phase = v.safeParse(PlusServicePhaseSchema, params.get('plusAction'));
    if (feature.success) this.feature = feature.output;
    if (phase.success) this.phase = phase.output;
  }

  get hasAccess(): boolean { return hasVerifiedPlusAccess(); }
  get canUseFullFeed(): boolean { return this.hasAccess; }
  get canUseHorizontalTopRow(): boolean { return this.hasAccess; }
  get canUsePlaylist(): boolean { return this.hasAccess; }
  get canUseLargeSync(): boolean { return this.hasAccess; }

  loadOffer(): Promise<void> {
    this.offerRequest ??= this.fetchOffer();
    return this.offerRequest;
  }

  private async fetchOffer(): Promise<void> {
    this.offerState = { status: 'loading' };
    try { this.offerState = await loadPlusOffer(__LATERFEED_API_ORIGIN__); }
    catch (error) {
      logger.error('Failed to load the LaterFeed Plus offer', error);
      this.offerState = { status: 'unavailable', reason: 'unavailable' };
    }
    finally { this.offerRequest = undefined; }
  }

  request(change?: PendingPlusChange, feature: PlusFlow['feature'] = change?.key ?? null): void {
    this.pending = change && this.settings.selectedAccountId
      ? { accountId: this.settings.selectedAccountId, change } : null;
    this.feature = feature;
    this.setPhase('offer');
    window.location.hash = 'plus';
  }

  setPhase(phase: PlusFlow['phase']): void {
    this.phase = phase;
    this.error = '';
  }

  startService(phase: 'checkout' | 'restore'): void {
    // There is no service request or durable checkout yet. Keep the placeholder
    // in this surface rather than opening a tab that cannot complete the action.
    this.setPhase(phase);
  }

  openFullView(phase: 'offer' | 'checkout' | 'restore'): void {
    this.error = '';
    const url = new SvelteURL(chrome.runtime.getURL('src/pages/options/index.html'));
    url.searchParams.set('plusAction', phase);
    if (this.feature) url.searchParams.set('plusFeature', this.feature);
    url.hash = 'plus';
    // Carry only the offer context, never a profile ID, draft setting or grant.
    void chrome.tabs.create({ url: url.href }).catch(error => {
      logger.error('Failed to open LaterFeed Plus in a tab', error);
      this.error = 'The full view could not be opened. Please try again.';
    });
  }

  continueSelection(): boolean {
    // A placeholder must never apply a paid setting, even if called directly.
    return false;
  }
}
