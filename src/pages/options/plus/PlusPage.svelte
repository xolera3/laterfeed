<script lang="ts">
  import { onMount, tick } from 'svelte';
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import PlusIcon from '../icons/PlusIcon.svelte';
  import googleLogo from '../icons/google-g.png';
  import { SUPPORT_EMAIL } from '../constants';
  import type { PlusFlow } from './flow';
  import './plus.css';

  const { flow, surface, onBack }: { flow: PlusFlow; surface: 'popup' | 'full'; onBack: () => void } = $props();
  const offer = $derived(flow.offerState.status === 'ready' ? flow.offerState.offer : null);
  const price = $derived(offer ? new Intl.NumberFormat('en-US', { style: 'currency', currency: offer.currency, currencyDisplay: 'code' }).format(offer.amountMinor / 100) : '');
  const trialEnd = $derived(flow.trialEndsAt ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(flow.trialEndsAt)) : null);
  let root: HTMLDivElement;

  onMount(() => {
    if (!flow.isPreview) {
      void flow.loadOffer();
      void flow.loadCheckout();
    }
  });
  $effect(() => {
    const phase = flow.phase;
    const access = flow.access;
    const frame = requestAnimationFrame(() => {
      if (flow.phase === phase && flow.access === access) root?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  });
  async function retryOffer() {
    await flow.loadOffer();
    await tick();
    root?.querySelector<HTMLElement>(flow.offerState.status === 'ready' ? 'h2' : '[data-offer-retry]')?.focus({ preventScroll: true });
  }
</script>

<div class="plus-page" bind:this={root}>
  <section class="settings-group plus-offer" aria-labelledby="plus-title" aria-busy={flow.busy || flow.serviceBusy}>
    <div class="plus-header">
      <button class="plus-back" type="button" onclick={onBack} aria-label="Back to settings" title="Back to settings"><ArrowLeftIcon size={16} /></button>
      <div class="plus-wordmark"><PlusIcon size={20} /><span>LaterFeed Plus</span></div>
    </div>

    {#if flow.hasAccess}
      <div class="plus-heading">
        <h2 id="plus-title" tabindex="-1">{flow.access === 'trial' ? 'Your Plus trial is active' : 'You have LaterFeed Plus'}</h2>
        {#if trialEnd}<p class="plus-description">Trial ends {trialEnd}. No automatic charge.</p>{/if}
      </div>
      {@render features()}
    {:else if flow.phase === 'checkout' && flow.isPreview}
      <h2 id="plus-title" tabindex="-1">Complete your purchase</h2>
      <p class="plus-description">Use the studio controls to preview the payment result.</p>
      <button class="plus-text-button" type="button" onclick={() => flow.request()}>Back to Plus</button>
    {:else}
      <div class="plus-heading">
        <h2 id="plus-title" tabindex="-1">{flow.phase === 'ended' ? 'Your Plus access has ended' : 'More ways to watch your saved videos.'}</h2>
        {#if flow.phase === 'ended'}<p class="plus-description">You’re on Free. Your cached videos are kept.</p>{/if}
      </div>
      {@render features()}
      {#if offer && !flow.account && flow.phase !== 'ended'}
        <div class="plus-sign-in">
          <p class="plus-trial-lead">Try {offer.trialDurationDays} days free</p>
          <p class="plus-description">No card. No automatic charge.</p>
          <button class="btn btn-primary plus-google-button plus-main-action" type="button" disabled={flow.busy || flow.serviceBusy || !flow.configured} onclick={() => flow.signIn()}>
            <span class="plus-google-logo"><img src={googleLogo} alt="" width="20" height="20" /></span>{flow.busy ? 'Signing in…' : 'Continue with Google'}
          </button>
          <p class="plus-description plus-small">Sign in to start your available trial or use your existing Plus access.</p>
        </div>
      {/if}
    {/if}

    {#if flow.access !== 'purchased' && flow.offerState.status === 'loading'}
      <p class="plus-description" role="status">Loading current price and trial terms…</p>
    {:else if flow.access !== 'purchased' && flow.offerState.status === 'unavailable'}
      <div class="plus-sign-in">
        <p class="plus-error" role="alert">{flow.offerState.reason === 'unconfigured' ? 'The Plus offer isn’t available in this build.' : flow.offerState.reason === 'rate-limited' ? 'Too many requests. Please wait before trying again.' : 'We couldn’t load the current price and trial terms. Please try again.'}</p>
        {#if flow.offerState.reason !== 'unconfigured'}<button class="btn btn-secondary plus-main-action" type="button" data-offer-retry onclick={retryOffer}>Retry loading offer</button>{/if}
      </div>
    {/if}

    {#if (offer || ['saved', 'pending', 'unknown', 'ready'].includes(flow.checkoutStatus)) && flow.access !== 'purchased' && !(flow.phase === 'checkout' && flow.isPreview)}
      <div class="plus-buy-section">
        <button class="btn btn-primary plus-buy plus-main-action" type="button" disabled={flow.busy || flow.serviceBusy} onclick={() => flow.checkoutStatus === 'expired' || flow.checkoutStatus === 'failed' ? flow.restartCheckout(surface) : flow.checkout(surface)}>
          {#if flow.checkoutStatus === 'expired'}Create new payment link
          {:else if flow.checkoutStatus === 'failed'}Try payment again
          {:else if flow.checkoutStatus === 'ready' || flow.checkoutStatus === 'saved'}Continue payment
          {:else if flow.checkoutStatus === 'pending' || flow.checkoutStatus === 'unknown'}Check payment preparation
          {:else}<span>Buy Plus —</span><span>{price}</span>{/if}
        </button>
        <p class="plus-purchase-promise">One-time purchase · All future features included</p>
        <details class="plus-terms">
          <summary>Trial & purchase details</summary>
          <p>Trial is available once per account. Google sign-in starts it if eligible and also restores existing Plus access. After trial, you return to Free unless you’ve bought Plus. Free needs no account.</p>
          <p>No subscription. You can buy during trial.</p>
        </details>
      </div>
    {/if}

    {#if flow.account}
      <div class="plus-account">
        <span class="plus-description">{flow.account.email ?? 'Signed in with Google'}</span>
        <button class="plus-text-button" type="button" disabled={flow.busy} onclick={() => flow.signOut()}>Sign out</button>
      </div>
    {:else if flow.phase === 'ended' || flow.hasAccess || (!flow.isPreview && !offer)}
      <button class="plus-text-button" type="button" disabled={flow.busy || flow.serviceBusy || !flow.configured} onclick={() => flow.signIn()}>Continue with Google</button>
    {/if}

    {#if flow.account && (flow.error || flow.checkoutStatus !== 'none') && flow.access !== 'purchased'}
      <button class="plus-text-button" type="button" disabled={flow.busy} onclick={() => flow.refreshAccess()}>{flow.error ? 'Try again' : 'Check payment'}</button>
    {/if}
    {#if flow.signOutCleanupPending}
      <button class="plus-text-button" type="button" disabled={flow.busy} onclick={() => flow.signOut()}>Try again</button>
    {/if}
    {#if flow.serviceBusy}
      <button class="plus-text-button" type="button" disabled={flow.busy} onclick={() => flow.refreshAccess()}>Check status</button>
    {/if}
    {#if flow.access !== 'purchased'}
      {#if flow.checkoutStatus === 'pending'}<p class="plus-description" role="status">Your payment page is being prepared. Check again shortly.</p>{/if}
      {#if flow.checkoutStatus === 'unknown'}<p class="plus-description" role="status">We couldn’t confirm whether your payment page was created. Check again or contact support. Don’t start another payment.</p>{/if}
      {#if flow.checkoutStatus === 'ready'}<p class="plus-description" role="status">Your payment link is ready. After paying, select Check payment or reopen the extension.</p>{/if}
      {#if flow.checkoutStatus === 'expired'}<p class="plus-description" role="status">Your payment link has expired. Create a new link to continue.</p>{/if}
      {#if flow.checkoutStatus === 'failed'}<p class="plus-description" role="status">We couldn’t prepare your payment page. You can try again.</p>{/if}
      {#if flow.checkoutStatus === 'completed'}<p class="plus-description" role="status">This payment attempt has ended. Your current access is shown above. A refunded purchase does not provide Plus.</p>{/if}
    {/if}
    <a class="plus-text-button" href={`mailto:${SUPPORT_EMAIL}`}>Contact support</a>
    {#if flow.error || flow.phase === 'unavailable'}
      <p class="plus-error" role="alert">{flow.error || 'We couldn’t check your access. Please try again.'}</p>
    {/if}
    {#if flow.busy || flow.serviceBusy}<p class="plus-description" role="status">Completing your request…</p>{/if}
    {#if flow.isPreview}<p class="plus-preview-note">Design preview · Example offer · No real payments</p>{/if}
  </section>
  {#if surface === 'popup'}<button class="plus-text-button plus-expand" type="button" onclick={() => flow.openFullView()}>Open in a full tab <ExternalLinkIcon size={13} /></button>{/if}
</div>

{#snippet features()}
  <ul class="plus-features" aria-label="Included with Plus">
    <li><CheckIcon /><span>Full Feed — only your saved videos</span></li>
    <li><CheckIcon /><span>Scrollable Top Row</span></li>
    <li><CheckIcon /><span>Choose another playlist</span></li>
    <li><CheckIcon /><span>Sync more than 500 videos</span></li>
  </ul>
{/snippet}
