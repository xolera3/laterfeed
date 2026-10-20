<script lang="ts">
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import PlusIcon from '../icons/PlusIcon.svelte';
  import DisplayModeDiagram from '../components/DisplayModeDiagram.svelte';
  import type { PlusPreviewStore } from './preview.svelte';
  import './plus.css';

  const { preview, surface, onBack }: {
    preview: PlusPreviewStore;
    surface: 'popup' | 'full';
    onBack: () => void;
  } = $props();

  const context = $derived(preview.feature);
  const title = $derived(context === 'displayMode' ? 'Only the videos you saved.' :
    context === 'playlistId' ? 'Give any playlist a home.' :
    context === 'maxVideos' ? 'Bring more of your library.' : 'Your saved videos. More possibilities.');
  const description = $derived(context === 'displayMode' ? 'Fill your homepage with saved videos, from the first row to the last.' :
    context === 'playlistId' ? 'Choose the playlist you want to see when you open YouTube.' :
    context === 'maxVideos' ? 'Choose a larger Full Sync limit for the videos you want to come back to.' :
    'Choose your playlist, make room for more videos, and give them the whole feed.');
  const inService = $derived(['checkout', 'restore'].includes(preview.phase));
  const handoff = $derived(surface === 'popup' && inService);
  const activeLabel = $derived(preview.access === 'trial' ? 'Trial preview is active' :
    preview.access === 'temporary' ? 'Temporary preview access is active' : 'Plus preview is active');
  let pageRoot: HTMLDivElement;

  $effect(() => {
    const phase = preview.phase;
    const access = preview.access;
    const frame = requestAnimationFrame(() => {
      if (preview.phase === phase && preview.access === access) {
        pageRoot?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  function start(phase: 'checkout' | 'restore') {
    if (surface === 'popup') preview.openFullView(phase);
    else preview.setPhase(phase);
  }

  function continueSelection() {
    if (preview.continueSelection()) onBack();
  }
</script>

<div class="plus-page" bind:this={pageRoot}>
  {#if preview.hasAccess && !inService}
    <section class="settings-group plus-access" aria-labelledby="plus-active-title">
      {@render plusHeader()}
      <h2 id="plus-active-title" tabindex="-1">{activeLabel}</h2>
      <p class="plus-description">All three Plus features are available in this preview.</p>
      <div class="plus-included"><CheckIcon /><span>Full Feed · Custom playlists · Larger sync limits</span></div>
      <button type="button" class="btn btn-primary plus-main-action" onclick={continueSelection}>
        {preview.pending ? 'Continue with my selection' : 'Back to settings'}
      </button>
      <p class="plus-preview-note">UI preview only. No purchase or license was created.</p>
    </section>
  {:else if handoff}
    <section class="settings-group plus-access" aria-labelledby="plus-handoff-title">
      {@render plusHeader()}
      <h2 id="plus-handoff-title" tabindex="-1">Continue in the full view</h2>
      <p class="plus-description">Your selection is saved. You can close this popup and finish in the tab you opened.</p>
      <button class="btn btn-primary plus-main-action" type="button" onclick={() => preview.openFullView(preview.phase === 'restore' ? 'restore' : 'checkout')}>
        Open full view <ExternalLinkIcon size={14} />
      </button>
      <button class="plus-text-button" type="button" onclick={() => preview.setPhase('offer')}>Back to Plus</button>
    </section>
  {:else if inService}
    <section class="settings-group plus-access" aria-labelledby="plus-service-title">
      {@render plusHeader()}
      <h2 id="plus-service-title" tabindex="-1">{preview.phase === 'restore' ? 'Restore your access' : 'One purchase. More possibilities.'}</h2>
      <p class="plus-description">{preview.phase === 'restore' ? 'Bring your Plus access to this browser.' : 'Full Feed, custom playlists, and larger sync limits. No subscription.'}</p>
      <div class="plus-simulation">
        <span class="plus-simulation-label">Interactive preview</span>
        <p>Payments and purchase verification are not connected. Choose an outcome to try the flow.</p>
        <button type="button" class="btn btn-primary plus-main-action" onclick={() => preview.simulateAccess('purchased')}>
          {preview.phase === 'restore' ? 'Simulate restored access' : 'Simulate successful purchase'}
        </button>
        {#if preview.phase === 'restore'}
          <button class="btn btn-secondary plus-main-action" type="button" onclick={() => preview.setPhase('not-found')}>Simulate no purchase found</button>
        {/if}
        <button class="plus-text-button" type="button" onclick={() => preview.setPhase('unavailable')}>Simulate service unavailable</button>
      </div>
      <button class="plus-text-button" type="button" onclick={() => preview.setPhase('offer')}>Cancel</button>
    </section>
  {:else if preview.phase === 'unavailable' || preview.phase === 'not-found'}
    <section class="settings-group plus-access" aria-labelledby="plus-result-title">
      {@render plusHeader()}
      <h2 id="plus-result-title" tabindex="-1">{preview.phase === 'unavailable' ? 'We couldn’t verify your access' : 'No purchase found'}</h2>
      <p class="plus-description">{preview.phase === 'unavailable' ? 'The service is unavailable in this simulated outcome. You can try again or continue with temporary preview access.' : 'This simulated check found no purchase. You can try restoring again or return to Plus.'}</p>
      {#if preview.phase === 'unavailable'}
        <button type="button" class="btn btn-primary plus-main-action" onclick={() => preview.simulateAccess('temporary')}>Continue with temporary preview access</button>
      {/if}
      <button type="button" class="btn btn-secondary plus-main-action" onclick={() => start('restore')}>Try restoring again</button>
      <button class="plus-text-button" type="button" onclick={() => preview.setPhase('offer')}>Back to Plus</button>
    </section>
  {:else}
    <section class="settings-group plus-offer" aria-labelledby="plus-offer-title">
      {@render plusHeader()}
      <div class="plus-heading"><h2 id="plus-offer-title" tabindex="-1">{title}</h2><p class="plus-description">{description}</p></div>
      <div class="plus-feed-preview" aria-hidden="true">
        <DisplayModeDiagram mode="full-feed" />
      </div>
      <div class="plus-feature-list">
        <div class="plus-feature" class:highlighted={context === 'displayMode'}><CheckIcon /><div><h3>Full Feed</h3><p>A homepage filled with your saved videos.</p></div></div>
        <div class="plus-feature" class:highlighted={context === 'playlistId'}><CheckIcon /><div><h3>Your playlists</h3><p>Use a playlist beyond Watch Later.</p></div></div>
        <div class="plus-feature" class:highlighted={context === 'maxVideos'}><CheckIcon /><div><h3>A larger library</h3><p>Set your Full Sync limit above 500 videos.</p></div></div>
      </div>
      <div class="plus-purchase">
        <div><p class="plus-purchase-title">One-time purchase. No subscription.</p><p class="plus-description">Support LaterFeed. Future Plus features included.</p></div>
        <button class="btn btn-primary plus-main-action" type="button" onclick={() => start('checkout')}>Get LaterFeed Plus <ExternalLinkIcon size={14} /></button>
        <button class="plus-text-button" type="button" onclick={() => start('restore')}>Already purchased? Restore access</button>
      </div>
      <p class="plus-preview-note">UI preview · Purchase and restoration are simulated.</p>
    </section>
    {#if surface === 'popup'}
      <button class="plus-text-button plus-expand" type="button" onclick={() => preview.openFullView('offer')}>Open in a full tab <ExternalLinkIcon size={13} /></button>
    {/if}
  {/if}

  {#if preview.error}<p class="plus-error" role="alert">{preview.error}</p>{/if}
</div>

{#snippet plusHeader()}
  <div class="plus-header">
    <button class="plus-back" type="button" onclick={onBack} aria-label="Back to settings" title="Back to settings">
      <ArrowLeftIcon size={16} />
    </button>
    <div class="plus-wordmark"><PlusIcon size={20} /><span>LaterFeed Plus</span></div>
  </div>
{/snippet}
