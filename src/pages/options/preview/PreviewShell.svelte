<script lang="ts">
  import { onMount } from 'svelte';
  import {
    createPreviewState, downgradePreviewState, PREVIEW_ACCOUNTS, PREVIEW_STORAGE_KEY,
    readPreviewState, writePreviewState, type PlusPreviewState,
  } from '../plus/previewState';
  import { PlusPreviewStore } from '../plus/preview.svelte';
  import { logger } from '../../../shared/logger';

  const params = new URLSearchParams(window.location.search);
  let surface = $state<'popup' | 'full'>(params.get('surface') === 'full' ? 'full' : 'popup');
  let revision = $state(0);
  let error = $state('');
  let snapshot = $state(readPreviewState());
  const scenario = $derived(snapshot.phase === 'ended' ? 'ended' : snapshot.access);
  let icon = $state(params.get('icon') === 'diamond' ? 'diamond' : 'sparkles');
  let edit = $state(params.get('edit') === 'corner' ? 'corner' : params.get('edit') === 'inline' ? 'inline' : 'combined');
  let compare = $state(params.get('compare') === '1');
  let offerScenario = $state(['loading', 'unavailable'].includes(params.get('offer') ?? '') ? params.get('offer') ?? 'ready' : 'ready');
  const offerQuery = $derived(offerScenario === 'ready' ? '' : `&offer=${offerScenario}`);
  let checkoutScenario = $state(params.get('checkout') ?? 'none');
  const checkoutQuery = $derived(checkoutScenario === 'none' ? '' : `&checkout=${encodeURIComponent(checkoutScenario)}`);
  let uiScenario = $state(params.get('ui') ?? 'ready');
  const uiQuery = $derived(uiScenario === 'ready' ? '' : `&ui=${encodeURIComponent(uiScenario)}`);
  let page = $state(['plus', 'about', 'identity'].includes(params.get('page') ?? '') ? (params.get('page') ?? 'settings') : 'settings');
  let identityScenario = $state(['signed-in', 'no-email', 'long-email', 'cancelled', 'unavailable', 'session-unavailable', 'busy', 'resume'].includes(params.get('identityScenario') ?? '') ? (params.get('identityScenario') ?? 'signed-out') : 'signed-out');
  const appUrl = $derived(page === 'identity'
    ? `./identity.html?surface=${surface}&scenario=${identityScenario}`
    : `./app.html?surface=${surface}&icon=${icon}&edit=${edit}${offerQuery}${checkoutQuery}${uiQuery}${page === 'plus' ? '#plus' : page === 'about' ? '#about' : ''}`);
  const baselineUrl = $derived(`./app.html?surface=${surface}&icon=sparkles&edit=combined${offerQuery}${checkoutQuery}${uiQuery}${page === 'plus' ? '#plus' : page === 'about' ? '#about' : ''}`);

  onMount(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === PREVIEW_STORAGE_KEY || event.key === null) snapshot = readPreviewState();
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  });

  $effect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('surface', surface);
    url.searchParams.set('icon', icon);
    url.searchParams.set('edit', edit);
    url.searchParams.set('page', page);
    url.searchParams.set('identityScenario', identityScenario);
    url.searchParams.set('compare', compare ? '1' : '0');
    url.searchParams.set('offer', offerScenario);
    url.searchParams.set('checkout', checkoutScenario);
    if (uiScenario !== 'ready') url.searchParams.set('ui', uiScenario);
    else url.searchParams.delete('ui');
    try { window.history.replaceState(null, '', url); }
    catch (cause) { logger.error('Failed to preserve UI studio view in URL', cause); }
  });

  function resetScenario(nextScenario: string) {
    const state = nextScenario === 'ended' ? downgradePreviewState(createPreviewState('trial')) :
      createPreviewState(nextScenario === 'purchased' || nextScenario === 'trial' ? nextScenario : 'free');
    if (saveState(state)) revision += 1;
  }

  function saveState(state: PlusPreviewState): boolean {
    const saved = writePreviewState(state);
    if (saved) { snapshot = readPreviewState(); error = ''; }
    else error = 'Preview storage is unavailable.';
    return saved;
  }

  function selectProfile(id: string) {
    const account = PREVIEW_ACCOUNTS.find(account => account.id === id);
    if (account) saveState({ ...readPreviewState(), selectedAccountId: account.id });
  }

  function simulateOutcome(outcome: 'purchased' | 'unavailable') {
    const preview = new PlusPreviewStore();
    if (outcome === 'purchased') preview.simulateAccess('purchased');
    else preview.setPhase(outcome);
    snapshot = readPreviewState();
    error = preview.error;
    preview.destroy();
  }
</script>

<svelte:head><title>LaterFeed — Plus UI Studio</title></svelte:head>

<div class="studio">
  <header>
    <div><h1>LaterFeed <span>/ Plus UI</span></h1><p>Interactive sandbox · No real payments or YouTube changes</p></div>
    <a href={appUrl.replace(`surface=${surface}`, 'surface=full')} target="_blank" rel="noopener noreferrer">Open standalone ↗</a>
  </header>
  <div class="toolbar">
    <div class="surfaces" aria-label="Preview size">
      <button type="button" class:active={surface === 'popup'} aria-pressed={surface === 'popup'} onclick={() => surface = 'popup'}>Popup · 90%</button>
      <button type="button" class:active={surface === 'full'} aria-pressed={surface === 'full'} onclick={() => surface = 'full'}>Full page</button>
    </div>
    <button type="button" class:active={compare} aria-pressed={compare} disabled={page === 'identity'} onclick={() => compare = !compare}>Compare A/B</button>
    <label>Start page
      <select bind:value={page}><option value="settings">Settings</option><option value="plus">LaterFeed Plus</option><option value="about">Help & FAQ</option><option value="identity">LaterFeed account</option></select>
    </label>
    {#if page === 'identity'}
      <label>Account scenario
        <select bind:value={identityScenario}>
          <option value="signed-out">Signed out</option><option value="signed-in">Signed in</option>
          <option value="no-email">Email unavailable</option><option value="long-email">Long email</option>
          <option value="cancelled">Cancel sign-in</option><option value="unavailable">Service unavailable</option>
          <option value="session-unavailable">Saved account · Check unavailable</option>
          <option value="busy">Pending sign-in</option><option value="resume">Resume saved session</option>
        </select>
      </label>
    {:else}
    <label>Plus icon
      <select bind:value={icon}>
        <option value="sparkles">✨ Sparkles</option><option value="diamond">Diamond</option>
      </select>
    </label>
    <label>Playlist edit
      <select bind:value={edit}>
        <option value="combined">Combined</option>
        <option value="corner">Sparkle top right</option>
        <option value="inline">Inline</option>
      </select>
    </label>
    <label>Start from
      <select value={scenario} onchange={(event) => resetScenario(event.currentTarget.value)}>
        <option value="free">Free</option><option value="purchased">Purchased preview</option>
        <option value="trial">Trial with Plus settings</option><option value="ended">Trial ended → Free</option>
      </select>
    </label>
    <label>Public offer
      <select bind:value={offerScenario}>
        <option value="ready">Available · example price</option>
        <option value="loading">Loading</option>
        <option value="unavailable">Unavailable · retry</option>
      </select>
    </label>
    <label>YouTube profile
      <select value={snapshot.selectedAccountId} onchange={(event) => selectProfile(event.currentTarget.value)}>
        {#each PREVIEW_ACCOUNTS as account (account.id)}<option value={account.id}>{account.name}</option>{/each}
      </select>
    </label>
    <label>Checkout
      <select bind:value={checkoutScenario}>
        <option value="none">None</option><option value="saved">Saved attempt</option><option value="pending">Preparing</option>
        <option value="unknown">Unknown · support</option><option value="ready">Ready to continue</option>
        <option value="failed">Failed · try again</option><option value="expired">Expired · new link</option><option value="completed">Completed · no paid access</option>
      </select>
    </label>
    {#if page === 'plus'}
      <label>Plus UI state
        <select bind:value={uiScenario}>
          <option value="ready">Default</option><option value="checking">Initial access check</option>
          <option value="signing-in">Google window open</option><option value="worker-busy">Another panel is busy</option>
          <option value="cancelled">Sign-in cancelled</option><option value="access-error">Access check failed</option>
          <option value="signout-error">Sign-out failed</option><option value="signed-in-free">Signed in · Free</option>
          <option value="long-email">Long account email</option>
        </select>
      </label>
    {/if}
    <button type="button" disabled={snapshot.access === 'free'} onclick={() => saveState(downgradePreviewState(readPreviewState()))}>End access</button>
    <button type="button" onclick={() => resetScenario('free')}>Reset to Free</button>
    {/if}
  </div>
  {#if page !== 'identity'}
  <div class="simulation-controls" role="group" aria-label="Simulate service outcome">
    <span>Service simulation</span>
    <button type="button" onclick={() => simulateOutcome('purchased')}>Confirm purchase</button>
    <button type="button" onclick={() => simulateOutcome('unavailable')}>Service unavailable</button>
    <p>Simulated cache for Personal: {snapshot.syncMeta.cachedVideoCount} videos · Source: {snapshot.syncMeta.syncedPlaylistId}. No YouTube sync is performed.</p>
  </div>
  {:else}
    <p class="comparison-note">Simulated identity only. For cancellation, pending and service failure, select the scenario then press Continue with Google.</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if compare && page !== 'identity'}<p class="comparison-note">Both previews share the scenario. Navigation and scrolling are independent.</p>{/if}
  <main class="preview-board">
    {#if compare && page !== 'identity'}
      <figure class="preview-panel" class:popup={surface === 'popup'} class:full={surface === 'full'}>
        <figcaption>A · Accepted <span>Sparkles · Combined</span></figcaption>
        {#key `${surface}-${page}-${offerScenario}-${revision}`}<iframe title="Accepted LaterFeed preview" src={baselineUrl}></iframe>{/key}
      </figure>
    {/if}
    {#key `${surface}-${icon}-${edit}-${page}-${identityScenario}-${offerScenario}-${revision}`}
      <figure class="preview-panel" class:popup={surface === 'popup'} class:full={surface === 'full'}>
        {#if compare && page !== 'identity'}<figcaption>B · Candidate <span>{icon} · {edit}</span></figcaption>{/if}
        <iframe title="LaterFeed extension preview" src={appUrl}></iframe>
      </figure>
    {/key}
  </main>
</div>

<style>
  :global(*) { box-sizing: border-box; }
  :global(body) { margin: 0; background: #0b0b0b; color: #f1f1f1; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  .studio { max-width: 1180px; margin: 0 auto; padding: 28px 24px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 20px; }
  h1 { margin: 0; font-size: 18px; font-weight: 600; } h1 span { color: #999; font-weight: 400; }
  p { color: #999; font-size: 12px; margin: 8px 0 0; } a { color: #999; font-size: 13px; text-decoration: none; }
  .toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin: 24px 0; padding: 14px 0; border-block: 1px solid #262626; }
  .surfaces { display: flex; gap: 4px; margin-right: auto; }
  button, select { background: #141414; border: 1px solid #262626; color: #d4d4d4; padding: 8px 12px; border-radius: 6px; font: inherit; font-size: 12px; cursor: pointer; }
  button.active { background: #1a1a1a; border-color: #3a3a3a; color: #f1f1f1; }
  button:hover, select:hover { border-color: #555; }
  button:disabled { opacity: 0.45; cursor: default; }
  .simulation-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: -8px 0 20px; font-size: 12px; color: #999; }
  .simulation-controls p { flex-basis: 100%; margin: 0; }
  label { font-size: 12px; color: #999; display: flex; align-items: center; gap: 8px; }
  .comparison-note { margin: -12px 0 14px; }
  .preview-board { display: flex; justify-content: safe center; align-items: flex-start; gap: 20px; overflow-x: auto; }
  .preview-panel { margin: 0; min-width: 0; flex: 1; }
  /* Production popup: 380px content at the accepted 90% scale, plus the frame border. */
  .preview-panel.popup { flex: 0 0 344px; }
  .preview-panel.popup iframe { height: 600px; min-height: 0; }
  .preview-panel.full { min-width: 760px; }
  figcaption { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; color: #f1f1f1; font-size: 12px; }
  figcaption span { color: #999; font-size: 11px; }
  iframe { display: block; width: 100%; height: calc(100vh - 205px); min-height: 520px; border: 1px solid #262626; border-radius: 10px; background: #0f0f0f; }
  :global(:focus-visible) { outline: 2px solid #2b89f5; outline-offset: 3px; }
  @media (max-width: 600px) { .studio { padding: 16px 8px; } header { align-items: flex-start; } .toolbar { gap: 8px; } .surfaces { width: 100%; } }
</style>
