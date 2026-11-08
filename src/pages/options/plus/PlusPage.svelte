<script lang="ts">
  import { onMount, tick } from 'svelte';
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import PlusIcon from '../icons/PlusIcon.svelte';
  import googleLogo from '../icons/google-g.png';
  import type { PlusFlow } from './flow';
  import IdentityPanel from './IdentityPanel.svelte';
  import './plus.css';

  const { flow, surface, onBack }: {
    flow: PlusFlow;
    surface: 'popup' | 'full';
    onBack: () => void;
  } = $props();

  const context = $derived(flow.feature);
  const offer = $derived(flow.offerState.status === 'ready' ? flow.offerState.offer : null);
  const title = $derived(context === 'displayMode' ? 'Only the videos you saved.' :
    context === 'horizontalTopRow' ? 'Scroll through your saved videos.' :
    context === 'playlistId' ? 'Give any playlist a home.' :
    context === 'maxVideos' ? 'Bring more of your library.' : offer ? `Try Plus free for ${offer.trialDurationDays} days` : 'Try LaterFeed Plus');
  const inService = $derived(['checkout', 'restore'].includes(flow.phase));
  const handoff = $derived(flow.isPreview && surface === 'popup' && inService);
  const activeLabel = $derived(flow.access === 'trial' ? 'Trial preview is active' : 'Plus preview is active');
  let pageRoot: HTMLDivElement;

  onMount(() => {
    if (!flow.isPreview) void flow.loadOffer();
  });

  const price = $derived(offer ? new Intl.NumberFormat('en-US', {
    style: 'currency', currency: offer.currency,
  }).format(offer.amountMinor / 100) : '');
  const offerError = $derived(flow.offerState.status === 'unavailable'
    ? flow.offerState.reason === 'unconfigured' ? 'The Plus offer isn’t available in this build.'
      : flow.offerState.reason === 'rate-limited' ? 'Too many requests. Please wait before trying again.'
        : 'We couldn’t load the current price and trial terms. Please try again.'
    : '');

  $effect(() => {
    const phase = flow.phase;
    const access = flow.access;
    const frame = requestAnimationFrame(() => {
      if (flow.phase === phase && flow.access === access) {
        pageRoot?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  function start(phase: 'checkout' | 'restore') {
    flow.startService(phase, surface);
  }

  async function retryOffer() {
    await flow.loadOffer();
    await tick();
    if (pageRoot?.isConnected) {
      pageRoot.querySelector<HTMLElement>(flow.offerState.status === 'ready' ? 'h2' : '[data-offer-retry]')?.focus({ preventScroll: true });
    }
  }

  function continueSelection() {
    if (flow.continueSelection()) onBack();
  }
</script>

<div class="plus-page" bind:this={pageRoot}>
  {#if flow.phase === 'ended'}
    <section class="settings-group plus-access" aria-labelledby="plus-ended-title">
      {@render plusHeader()}
      <h2 id="plus-ended-title" tabindex="-1">You’re using LaterFeed Free</h2>
      <p class="plus-description">Plus settings reset. Cached videos kept.</p>
      <p class="plus-description">Using a custom playlist? Run Full Sync for Watch Later, then reload YouTube.</p>
      <button type="button" class="btn btn-primary plus-main-action" onclick={onBack}>Back to settings</button>
      <button type="button" class="plus-text-button" onclick={() => start('restore')}>Restore Plus access</button>
    </section>
  {:else if flow.hasAccess && !inService && flow.phase !== 'unavailable' && flow.phase !== 'not-found'}
    <section class="settings-group plus-access" aria-labelledby="plus-active-title">
      {@render plusHeader()}
      <h2 id="plus-active-title" tabindex="-1">{activeLabel}</h2>
      <div class="plus-included"><CheckIcon /><span>Full Feed · Scrollable Top Row · Custom playlists · Larger sync limits</span></div>
      <button type="button" class="btn btn-primary plus-main-action" onclick={continueSelection}>
        {flow.pending ? 'Continue with my selection' : 'Back to settings'}
      </button>
      <p class="plus-preview-note">Preview only · No purchase created</p>
    </section>
  {:else if handoff}
    <section class="settings-group plus-access" aria-labelledby="plus-handoff-title">
      {@render plusHeader()}
      <h2 id="plus-handoff-title" tabindex="-1">Continue in the full view</h2>
      <p class="plus-description">Finish in the tab. Your selection is saved.</p>
      <button class="btn btn-primary plus-main-action" type="button" onclick={() => flow.openFullView(flow.phase === 'restore' ? 'restore' : 'checkout')}>
        Open full view <ExternalLinkIcon size={14} />
      </button>
      <button class="plus-text-button" type="button" onclick={() => flow.setPhase('offer')}>Back to Plus</button>
    </section>
  {:else if inService}
    <section class="settings-group plus-access" aria-labelledby="plus-service-title">
      {@render plusHeader()}
      {#if flow.isPreview}
        <h2 id="plus-service-title" tabindex="-1">{flow.phase === 'restore' ? 'Restore your access' : 'One purchase. More possibilities.'}</h2>
        <p class="plus-preview-note">Preview only · Simulate the result in the studio</p>
      {:else}
        <h2 id="plus-service-title" tabindex="-1">{flow.phase === 'restore' ? 'Restoration isn’t available yet' : 'Purchases aren’t available yet'}</h2>
        <p class="plus-description">Your settings haven’t changed.</p>
        <IdentityPanel />
      {/if}
      <button class="plus-text-button" type="button" onclick={() => flow.setPhase('offer')}>Cancel</button>
    </section>
  {:else if flow.phase === 'unavailable' || flow.phase === 'not-found'}
    <section class="settings-group plus-access" aria-labelledby="plus-result-title">
      {@render plusHeader()}
      <h2 id="plus-result-title" tabindex="-1">{flow.phase === 'unavailable' ? 'We couldn’t verify your access' : 'No purchase found'}</h2>
      <p class="plus-description">{flow.phase === 'unavailable' ? 'Try again later. Your access hasn’t changed.' : 'Try restoring with the Google account used for your purchase.'}</p>
      <button type="button" class="btn btn-secondary plus-main-action" onclick={() => start('restore')}>Try restoring again</button>
      <button class="plus-text-button" type="button" onclick={() => flow.setPhase('offer')}>Back to Plus</button>
    </section>
  {:else}
    <section class="settings-group plus-offer" aria-labelledby="plus-offer-title">
      {@render plusHeader()}
      <h2 id="plus-offer-title" tabindex="-1">{title}</h2>
      <div class="plus-purchase">
        {#if offer}
          <div class="plus-sign-in">
            {#if context}<p class="plus-trial-lead">{offer.trialDurationDays} days free</p>{/if}
            <p class="plus-description">Available once per account. No card, no auto-charge.</p>
            <button class="btn btn-primary plus-google-button plus-main-action" type="button" disabled><span class="plus-google-logo"><img src={googleLogo} alt="" width="20" height="20" /></span>Continue with Google</button>
          </div>
        {:else if flow.offerState.status === 'loading'}
          <p class="plus-description" role="status">Loading current price and trial terms…</p>
        {:else if flow.offerState.status === 'unavailable'}
          <p class="plus-error" role="alert">{offerError}</p>
          {#if flow.offerState.reason !== 'unconfigured'}
            <button class="btn btn-secondary plus-main-action" type="button" data-offer-retry onclick={retryOffer}>Retry loading offer</button>
          {/if}
        {/if}
        <div class="plus-restore">
          <span>Already bought Plus?</span>
          <button class="plus-restore-button" type="button" onclick={() => start('restore')}>Restore purchase <span aria-hidden="true">→</span></button>
        </div>
      </div>
      <ul class="plus-features" aria-label="Included with Plus">
        <li class:highlighted={context === 'displayMode'}><CheckIcon /><span>Full Feed</span></li>
        <li class:highlighted={context === 'horizontalTopRow'}><CheckIcon /><span>Scrollable Top Row</span></li>
        <li class:highlighted={context === 'playlistId'}><CheckIcon /><span>Any playlist</span></li>
        <li class:highlighted={context === 'maxVideos'}><CheckIcon /><span>Sync over 500 videos</span></li>
      </ul>
      {#if offer}
        <div class="plus-buy-section">
          <button class="btn btn-primary plus-buy plus-main-action" type="button" onclick={() => start('checkout')}><span>Buy Plus</span><span>{price} USD</span></button>
          <p class="plus-purchase-promise">One-time purchase · All future features included</p>
          <details class="plus-terms">
            <summary>Trial & purchase details</summary>
            <p>Google sign-in automatically starts your available trial. After trial, you return to Free unless you’ve bought Plus. Free needs no account.</p>
            <p>No subscription. Buy at any time, including during trial. Final total shown before payment confirmation.</p>
          </details>
        </div>
      {/if}
      {#if flow.isPreview}
        <p class="plus-preview-note">Preview · Example offer · No real payments</p>
      {:else}
        <p class="plus-preview-note">Trial, purchase & restore coming soon</p>
      {/if}
    </section>
    {#if surface === 'popup'}
      <button class="plus-text-button plus-expand" type="button" onclick={() => flow.openFullView('offer')}>Open in a full tab <ExternalLinkIcon size={13} /></button>
    {/if}
  {/if}

  {#if flow.error}<p class="plus-error" role="alert">{flow.error}</p>{/if}
</div>

{#snippet plusHeader()}
  <div class="plus-header">
    <button class="plus-back" type="button" onclick={onBack} aria-label="Back to settings" title="Back to settings">
      <ArrowLeftIcon size={16} />
    </button>
    <div class="plus-wordmark"><PlusIcon size={20} /><span>LaterFeed Plus</span></div>
  </div>
{/snippet}
