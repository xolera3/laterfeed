<script lang="ts">
  import { onMount, tick } from 'svelte';
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import CopyIcon from '../icons/CopyIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import PlusIcon from '../icons/PlusIcon.svelte';
  import googleLogo from '../icons/google-g.png';
  import {
    PRIVACY_POLICY_URL,
    REFUND_POLICY_URL,
    SUPPORT_EMAIL,
    TERMS_OF_SERVICE_URL,
  } from '../constants';
  import { logger } from '../../../shared/logger';
  import type { PlusFlow } from './flow';
  import { FREE_SYNC_LIMIT } from '../../../shared/plusSettings';
  import type { PlusOfferState } from './offer';
  import type { LaterFeedAccountProgress } from '../../../shared/laterfeedAuth';
  import { delayedIndicator } from './delayedIndicator.svelte';
  import './plus.css';

  const { flow, surface, onBack }: { flow: PlusFlow; surface: 'popup' | 'full'; onBack: () => void } = $props();
  const offer = $derived(flow.offerState.status === 'ready' ? flow.offerState.offer : null);
  const checkoutPaused = $derived(flow.offerState.checkoutPaused === true);
  const price = $derived(offer ? new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: offer.currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: offer.amountMinor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(offer.amountMinor / 100) : '');
  const trialEnd = $derived(flow.trialEndsAt ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(flow.trialEndsAt)) : null);
  const hasCheckout = $derived(flow.checkoutStatus !== 'none' && flow.access !== 'purchased');
  const needsSignInAgain = $derived(!flow.account && (flow.hasAccess || hasCheckout));
  const progressMessages: Record<LaterFeedAccountProgress, string> = {
    'signing-in': 'Complete sign-in in the Google window.',
    'signing-out': 'Signing out…',
    'checking-access': 'Checking your Plus access…',
    'preparing-payment': 'Preparing your payment page…',
    'checking-payment': 'Checking your payment…',
  };
  let root: HTMLDivElement;
  let support = $state<HTMLDetailsElement>();
  let copyState = $state<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  type Action = 'sign-in' | 'sign-out' | 'checkout' | 'check-payment';
  let pendingAction = $state<Action | null>(null);
  let waitingForPayment = $state(false);
  const paymentReturn = new URLSearchParams(window.location.search).get('payment-return') === '1';
  const paymentConfirmationWindowMs = 30_000;
  const paymentConfirmationIntervalMs = 2_000;
  const running = $derived(flow.busy || flow.serviceBusy || pendingAction !== null);
  const locked = $derived(running || !flow.configured);
  const initialIndicator = delayedIndicator(() => !flow.initialized);
  const offerIndicator = delayedIndicator(() => flow.offerState.status === 'loading');
  const actionIndicator = delayedIndicator(() => pendingAction !== null || flow.serviceBusy);
  const copyingIndicator = delayedIndicator(() => copyState === 'copying');
  const copyLabel = $derived(copyState === 'copied' ? 'Copied' : copyState === 'copying' && copyingIndicator.visible ? 'Copying…' : 'Copy email');
  const signingIn = $derived(flow.progress === 'signing-in');
  const showProgress = $derived(signingIn || actionIndicator.visible);
  const checkingPayment = $derived(pendingAction === 'check-payment');
  const offerErrors: Record<Extract<PlusOfferState, { status: 'unavailable' }>['reason'], string> = {
    offline: 'No internet connection. Couldn’t load pricing.',
    'rate-limited': 'Too many requests. Wait a moment.',
    'invalid-response': 'Couldn’t verify the response for Plus pricing.',
    unavailable: 'LaterFeed is temporarily unavailable. Couldn’t load pricing.',
  };
  const offerError = $derived(flow.offerState.status === 'unavailable' ? offerErrors[flow.offerState.reason] : '');
  // Background reads keep the current view. Other windows still show actionable worker stages.
  const progressMessage = $derived.by(() => {
    if (!showProgress || checkingPayment || pendingAction === 'sign-out') return '';
    if (!pendingAction && !signingIn && flow.progress !== 'signing-out' && flow.progress !== 'preparing-payment') return '';
    if (flow.progress) return progressMessages[flow.progress];
    switch (pendingAction) {
      case 'sign-in': return 'Opening Google sign-in…';
      case 'checkout': return 'Starting your purchase…';
      default: return 'Working on your Plus request…';
    }
  });
  const showOfferFeedback = $derived(flow.access !== 'purchased' && !hasCheckout && !flow.accessUnverified);
  const feedbackError = $derived(flow.error || (showOfferFeedback ? offerError : ''));

  onMount(() => {
    let stopped = false;
    let paymentTimer: ReturnType<typeof setTimeout> | undefined;
    const paymentDeadline = Date.now() + paymentConfirmationWindowMs;

    function canWaitForPayment() {
      const unconfirmed = flow.checkoutStatus === 'saved' || flow.checkoutStatus === 'pending'
        || flow.checkoutStatus === 'unknown' || flow.checkoutStatus === 'ready';
      return !stopped && paymentReturn && !document.hidden && Date.now() < paymentDeadline
        && flow.account !== null && flow.access !== 'purchased' && !flow.error && unconfirmed;
    }
    async function readCheckout() {
      await flow.loadCheckout({ paymentReturn });
      waitingForPayment = canWaitForPayment();
      if (waitingForPayment) {
        paymentTimer = setTimeout(() => {
          if (!canWaitForPayment()) {
            waitingForPayment = false;
            return;
          }
          void readCheckout().catch(paymentReadFailed);
        }, Math.min(paymentConfirmationIntervalMs, paymentDeadline - Date.now()));
      }
    }
    function paymentReadFailed() {
      waitingForPayment = false;
      logger.error('Could not check the returning payment');
    }

    if (!flow.isPreview) {
      void flow.loadOffer();
      void readCheckout().catch(paymentReadFailed);
    }
    root?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    return () => {
      stopped = true;
      clearTimeout(paymentTimer);
    };
  });
  async function retryOffer() {
    await flow.loadOffer();
    await tick();
    root?.querySelector<HTMLElement>(flow.offerState.status === 'ready'
      ? checkoutPaused ? '[data-checkout-paused]' : '[data-buy]'
      : '[data-offer-retry]')?.focus({ preventScroll: true });
  }
  async function perform(kind: Action, action: () => Promise<void>) {
    if (running) return;
    const trigger = document.activeElement;
    pendingAction = kind;
    try { await action(); }
    finally { pendingAction = null; }
    await tick();
    // Restore focus only when this action removed its control; background updates must not steal it.
    if (trigger && !trigger.isConnected && document.activeElement === document.body) {
      const target = root?.querySelector<HTMLElement>('[data-checkout-paused]')
        ?? root?.querySelector<HTMLElement>('.plus-access-summary h3')
        ?? root?.querySelector<HTMLElement>('.plus-panel button')
        ?? root?.querySelector<HTMLElement>('h2');
      target?.focus({ preventScroll: true });
    }
  }
  async function copyEmail() {
    if (copyState === 'copying') return;
    copyState = 'copying';
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      copyState = 'copied';
    } catch (error) {
      logger.warn('Could not copy the support email', error);
      copyState = 'failed';
    }
  }
  function openSupport() {
    if (!support) return;
    support.open = true;
    support.querySelector('summary')?.focus();
    support.scrollIntoView({ block: 'nearest' });
  }
</script>

<div class="plus-page" class:plus-awaiting-initial={!flow.initialized && !initialIndicator.visible} bind:this={root}>
  <header class="plus-header">
    <button class="plus-icon-button" type="button" onclick={onBack} aria-label="Back to settings" title="Back to settings"><ArrowLeftIcon size={17} /></button>
    <div class="plus-wordmark"><PlusIcon size={21} /><span>LaterFeed Plus</span></div>
    {#if surface === 'popup'}
      <button class="plus-icon-button plus-expand" type="button" onclick={() => flow.openFullView()} aria-label="Open in a full tab" title="Open in a full tab"><ExternalLinkIcon size={17} /></button>
    {/if}
  </header>

  <div class="plus-layout">
    <section class="plus-intro" aria-labelledby="plus-title">
      <h2 id="plus-title" tabindex="-1">More ways to watch your saved videos.</h2>
      <ul class="plus-features" aria-label="Included with Plus">
        <li><CheckIcon /><span>Full Feed — only your saved videos</span></li>
        <li><CheckIcon /><span>Scrollable Top Row</span></li>
        <li><CheckIcon /><span>Choose another playlist</span></li>
        <li><CheckIcon /><span>Sync more than {FREE_SYNC_LIMIT} videos</span></li>
      </ul>
    </section>

    <section class="plus-panel" aria-busy={!flow.initialized} aria-label="Your Plus access">
      <div class="plus-card" class:plus-card-purchased={flow.initialized && flow.access === 'purchased'}>
        {#if !flow.initialized}
          <div class="plus-initial-loading" role="status">
            {#if initialIndicator.visible}
              <span class="plus-eyebrow">Your Plus access</span>
              <p class="plus-description">Checking your Plus access…</p>
            {/if}
          </div>
        {:else if flow.access === 'development'}
          <div class="plus-access-summary">
            <h3 tabindex="-1">Plus enabled for development</h3>
            <p class="plus-description">All Plus features are unlocked locally. No account or payment is required.</p>
          </div>
        {:else}
          {#if flow.hasAccess}
            <div class="plus-access-summary" class:plus-purchased-summary={flow.access === 'purchased'}>
              {#if flow.access === 'purchased'}
                <div class="plus-purchased-sparkles" aria-hidden="true"><PlusIcon size={38} /></div>
              {/if}
              <h3 tabindex="-1">{flow.access === 'trial' ? 'Your Plus trial is active' : 'Enjoy your LaterFeed Plus'}</h3>
              <p class="plus-description">{flow.access === 'trial' ? (trialEnd ? `Trial ends ${trialEnd}. No automatic charge.` : 'Your trial is active. No automatic charge.') : 'All Plus features are unlocked.'}</p>
              {#if flow.access === 'purchased'}
                <p class="plus-description plus-purchased-thanks">Thanks for supporting LaterFeed — it means a lot.</p>
              {/if}
            </div>
          {:else if flow.accessUnverified}
            <div class="plus-access-summary">
              <div role="alert"><h3 tabindex="-1">Couldn’t verify your Plus access.</h3></div>
            </div>
          {:else if flow.ended}
            <div class="plus-access-summary">
              <span class="plus-eyebrow">Free plan</span>
              <h3>Your Plus access has ended</h3>
              <p class="plus-description">Your saved videos are kept. Plus settings have returned to their free defaults.</p>
              <button class="plus-text-button plus-inline-action" type="button" onclick={onBack}>Continue with Free</button>
            </div>
          {:else if flow.account && !hasCheckout}
            <div class="plus-access-summary">
              <span class="plus-eyebrow">Free plan</span>
              <h3>Plus isn’t active for this account</h3>
              <p class="plus-description">{checkoutPaused ? 'Sign out to use a different Google account.' : 'Buy Plus below, or sign out to use a different Google account.'}</p>
            </div>
          {/if}

          {#if !flow.account && !flow.hasAccess && !hasCheckout && !flow.purchaseIntro}
            <div class="plus-sign-in">
              <div>
                <h3>{flow.ended ? 'Sign in to Plus' : offer ? `Try ${offer.trialDurationDays} days free` : 'Try Plus free'}</h3>
                <p class="plus-description">{flow.ended ? 'Use your Google account to check your trial or existing Plus access.' : 'No card. No automatic charge.'}</p>
              </div>
              {@render signInButton()}
              <p class="plus-description plus-small">Already purchased? Sign in with the same account.</p>
            </div>
          {/if}

          {#if flow.access !== 'purchased' && !flow.accessUnverified}
            <div class="plus-purchase" class:plus-purchase-separated={flow.hasAccess || flow.ended || (!hasCheckout && !flow.purchaseIntro)}>
              {#if flow.purchaseIntro && !hasCheckout && !checkoutPaused}
                <h3>{flow.purchaseIntro.heading}</h3>
                <p class="plus-description">{flow.purchaseIntro.description}</p>
                <button class="plus-text-button" type="button" onclick={() => flow.request()}>Back to Plus</button>
              {:else if hasCheckout}
                <div class="plus-checkout-status" role="status">
                  <span class="plus-eyebrow">Your purchase</span>
                  {#if flow.checkoutStatus === 'saved'}
                    <h3>Continue your purchase</h3>
                    <p class="plus-description">Your payment attempt is saved. Continue to open its payment page.</p>
                  {:else if flow.checkoutStatus === 'pending'}
                    <h3>Preparing your payment page</h3>
                    <p class="plus-description">Your payment page is being prepared. Check again shortly.</p>
                  {:else if flow.checkoutStatus === 'unknown'}
                    <h3>Payment status is unconfirmed</h3>
                    <p class="plus-description">We couldn’t confirm whether your payment page was created. Check again or contact support. Don’t start another payment.</p>
                  {:else if flow.checkoutStatus === 'ready'}
                    <h3>{waitingForPayment ? 'Confirming your payment' : 'Finish on the payment page'}</h3>
                    <p class="plus-description" role="status">
                      {#if waitingForPayment}
                        Waiting for payment confirmation. This may take a few moments.
                      {:else if paymentReturn}
                        Payment confirmation hasn’t arrived yet. Select Check payment to check again.
                      {:else}
                        Your payment link is ready. After paying, return here to check your access.
                      {/if}
                    </p>
                  {:else if flow.checkoutStatus === 'expired'}
                    <h3>Your payment link expired</h3>
                    {#if !checkoutPaused}<p class="plus-description">Your payment link has expired. Create a new link to continue.</p>{/if}
                  {:else if flow.checkoutStatus === 'failed'}
                    <h3>Payment page couldn’t be prepared</h3>
                    {#if !checkoutPaused}<p class="plus-description">The payment provider couldn’t create a link. Start a new attempt.</p>{/if}
                  {:else if flow.checkoutStatus === 'completed'}
                    <h3>Payment attempt closed</h3>
                    <p class="plus-description">This payment attempt has ended, but paid Plus access isn’t active. Check your access again or contact support if you paid. Refunded purchases don’t provide Plus.</p>
                  {/if}
                </div>
                {#if flow.checkoutStatus === 'pending' || flow.checkoutStatus === 'unknown'}
                  <button class="btn btn-primary plus-main-action" type="button" disabled={locked} onclick={() => perform('checkout', () => flow.checkout(surface))}>Check payment preparation</button>
                {:else if flow.checkoutStatus === 'expired' || flow.checkoutStatus === 'failed'}
                  {#if checkoutPaused}
                    {@render checkoutPauseNotice()}
                  {:else}
                    <button class="btn btn-primary plus-main-action" type="button" disabled={locked} onclick={() => perform('checkout', () => flow.restartCheckout(surface))}>{flow.checkoutStatus === 'expired' ? 'Create new payment link' : 'Try payment again'}</button>
                  {/if}
                {:else if flow.checkoutStatus !== 'completed'}
                  <button class="btn btn-primary plus-main-action" type="button" disabled={locked || waitingForPayment} onclick={() => perform('checkout', () => flow.checkout(surface))}>Continue payment <ExternalLinkIcon size={14} /></button>
                {/if}
                {#if flow.account && flow.checkoutStatus !== 'pending' && flow.checkoutStatus !== 'unknown'}
                  <button class="btn btn-secondary plus-main-action" type="button" disabled={waitingForPayment} aria-label={waitingForPayment || checkingPayment && actionIndicator.visible ? 'Checking payment…' : 'Check payment'} aria-disabled={locked || waitingForPayment} aria-busy={checkingPayment || waitingForPayment} onclick={() => perform('check-payment', () => flow.refreshAccess())}><span aria-live="polite">{waitingForPayment || checkingPayment && actionIndicator.visible ? 'Checking payment…' : 'Check payment'}</span></button>
                {/if}
                {#if flow.checkoutStatus === 'unknown' || flow.checkoutStatus === 'completed'}
                  <button class="plus-text-button" type="button" onclick={openSupport}>Get payment help</button>
                {/if}
              {:else}
                <div class="plus-offer-terms">
                  <div>
                    <div class="plus-offer-title">
                      <h3>Buy Plus, pay once</h3>
                      {#if checkoutPaused && price}<span class="plus-price">{price}</span>{/if}
                    </div>
                    <p class="plus-description">One-time purchase · All future features included</p>
                  </div>
                  {#if checkoutPaused}
                    {@render checkoutPauseNotice()}
                  {/if}
                  {#if flow.offerState.status === 'unavailable'}
                    <button class="btn plus-main-action" class:btn-primary={flow.account !== null} class:btn-secondary={flow.account === null} type="button" data-offer-retry onclick={retryOffer}>Retry loading offer</button>
                  {:else if !checkoutPaused}
                    <button class="btn btn-secondary plus-main-action plus-buy" type="button" data-buy disabled={locked || !offer} onclick={() => perform('checkout', () => flow.checkout(surface))}><span>{offer ? 'Buy Plus —' : 'Buy Plus'}</span>{#if offer}<span class="plus-price">{price}</span>{/if}</button>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}

          {#if needsSignInAgain}
            <p class="plus-description">{flow.hasAccess
              ? 'Your session has expired. Sign in again to continue using your active Plus access.'
              : 'Your session has ended. Sign in again to continue your saved purchase.'}</p>
            {@render signInButton()}
          {/if}

          {#if flow.account}
            <div class="plus-account">
              <div><span class="plus-eyebrow">Google account</span><p class="plus-description">{flow.account.email ?? 'Signed in with Google'}</p></div>
              <button class="plus-text-button" type="button" disabled={locked} onclick={() => perform('sign-out', () => flow.signOut())}>{pendingAction === 'sign-out' && actionIndicator.visible ? 'Signing out…' : 'Sign out'}</button>
            </div>
          {/if}
        {/if}
      </div>

      {#if flow.initialized && flow.access !== 'development'}
        <div class="plus-feedback">
          {#if feedbackError && pendingAction === null && !flow.busy && !flow.serviceBusy}
            <p class:plus-feedback-error={!flow.cancelled} role={flow.cancelled ? 'status' : 'alert'}>{feedbackError}
              {#if flow.retrySettingsReset}
                <button class="plus-text-button" type="button" disabled={locked} onclick={() => perform('sign-out', async () => { await flow.retrySettingsReset?.(); })}>Try again</button>
              {/if}
            </p>
          {:else}
            <p role="status">{progressMessage || (offerIndicator.visible && showOfferFeedback ? 'Loading current price and trial terms…' : '')}
              {#if progressMessage && flow.serviceBusy && !flow.busy}<button class="plus-text-button" type="button" onclick={() => flow.refreshAccess()}>Check status</button>{/if}
            </p>
          {/if}
        </div>
      {/if}
    </section>
  </div>

  {#if flow.access !== 'development'}
  <footer class="plus-footer">
    <details class="plus-details">
      <summary>Trial & purchase details</summary>
      <p>Trial is available once per account. Google sign-in starts it if eligible and also restores existing Plus access. After trial, you return to Free unless you’ve bought Plus. Free needs no account.</p>
      <p>No subscription. {#if !checkoutPaused}You can buy during trial. {/if}After activation, open settings to choose your Plus features.</p>
    </details>
    <details class="plus-details plus-support" bind:this={support}>
      <summary>Contact support</summary>
      <p>For payment or account help, email us from the mail service you use. Include your account email and what went wrong.</p>
      <div class="plus-support-address">
        <span>{SUPPORT_EMAIL}</span>
        <button class="plus-support-copy" class:is-copied={copyState === 'copied'} type="button" aria-label={copyLabel} title={copyLabel} aria-disabled={copyState === 'copying'} onclick={copyEmail}>
          {#if copyState === 'copied'}
            <CheckIcon size={15} />
          {:else}
            <CopyIcon size={15} />
          {/if}
          <span class="visually-hidden" aria-live="polite">{copyLabel}</span>
        </button>
      </div>
      <p class="plus-copy-feedback" class:plus-feedback-error={copyState === 'failed'} role="status">{copyState === 'failed' ? 'Couldn’t copy. Select and copy the address above.' : ''}</p>
    </details>
    <nav class="plus-legal-links" aria-label="Legal documents">
      <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">Privacy</a>
      <span aria-hidden="true">·</span>
      <a href={TERMS_OF_SERVICE_URL} target="_blank" rel="noopener noreferrer">Terms</a>
      <span aria-hidden="true">·</span>
      <a href={REFUND_POLICY_URL} target="_blank" rel="noopener noreferrer">Refunds</a>
    </nav>
  </footer>
  {/if}
</div>

{#snippet checkoutPauseNotice()}
  <p class="plus-description plus-checkout-notice" role="status" tabindex="-1" data-checkout-paused>
    <strong>Payment temporarily unavailable.</strong>
    <span>Please check back later.</span>
  </p>
{/snippet}

{#snippet signInButton()}
  <button class="btn btn-secondary plus-google-button plus-main-action" type="button" disabled={locked} onclick={() => perform('sign-in', () => flow.signIn())}>
    <img src={googleLogo} alt="" width="20" height="20" />{signingIn || pendingAction === 'sign-in' && actionIndicator.visible ? 'Signing in…' : 'Continue with Google'}
  </button>
{/snippet}
