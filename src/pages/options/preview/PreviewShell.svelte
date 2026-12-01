<script lang="ts">
  import { onMount } from 'svelte';
  import {
    createPreviewState, downgradePreviewState, PREVIEW_ACCOUNTS, PREVIEW_STORAGE_KEY,
    readPreviewState, writePreviewState, type PlusPreviewState,
  } from '../plus/previewState';
  import { PlusPreviewStore } from '../plus/preview.svelte';
  import { applyPreviewQuery } from './scenario';
  import { logger } from '../../../shared/logger';

  const params = new URLSearchParams(window.location.search);
  const initialized = params.get('page') === 'identity' || applyPreviewQuery(params);
  let seedScenario = $state(params.get('scenario'));
  let seedProfile = $state(params.get('profile'));
  let surface = $state<'popup' | 'full'>(params.get('surface') === 'full' ? 'full' : 'popup');
  let revision = $state(0);
  let error = $state(initialized ? '' : 'Preview storage is unavailable.');
  let snapshot = $state(readPreviewState());
  const scenario = $derived(snapshot.phase === 'ended' ? 'ended' : snapshot.access);
  let offerScenario = $state(['loading', 'unavailable', 'paused'].includes(params.get('offer') ?? '') ? params.get('offer') ?? 'ready' : 'ready');
  const offerQuery = $derived(offerScenario === 'ready' ? '' : `&offer=${offerScenario}`);
  let checkoutScenario = $state(params.get('checkout') ?? 'none');
  const checkoutQuery = $derived(checkoutScenario === 'none' ? '' : `&checkout=${encodeURIComponent(checkoutScenario)}`);
  let uiScenario = $state(params.get('ui') ?? 'ready');
  const uiQuery = $derived(uiScenario === 'ready' ? '' : `&ui=${encodeURIComponent(uiScenario)}`);
  let page = $state(['plus', 'about', 'identity'].includes(params.get('page') ?? '') ? (params.get('page') ?? 'settings') : 'settings');
  let identityScenario = $state(['signed-in', 'no-email', 'long-email', 'cancelled', 'unavailable', 'session-unavailable', 'busy', 'resume'].includes(params.get('identityScenario') ?? '') ? (params.get('identityScenario') ?? 'signed-out') : 'signed-out');
  const appUrl = $derived(page === 'identity'
    ? `./identity.html?surface=${surface}&scenario=${identityScenario}`
    : `./app.html?surface=${surface}${offerQuery}${checkoutQuery}${uiQuery}${page === 'plus' ? '#plus' : page === 'about' ? '#about' : ''}`);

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
    for (const key of ['icon', 'edit', 'compare']) url.searchParams.delete(key);
    if (seedScenario) url.searchParams.set('scenario', seedScenario);
    if (seedProfile) url.searchParams.set('profile', seedProfile);
    url.searchParams.set('page', page);
    if (page === 'identity') url.searchParams.set('identityScenario', identityScenario);
    else url.searchParams.delete('identityScenario');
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
    if (saveState(state)) { seedScenario = nextScenario; seedProfile = 'personal'; revision += 1; }
  }

  function saveState(state: PlusPreviewState): boolean {
    const saved = writePreviewState(state);
    if (saved) { snapshot = readPreviewState(); error = ''; }
    else error = 'Preview storage is unavailable.';
    return saved;
  }

  function selectProfile(id: string) {
    const account = PREVIEW_ACCOUNTS.find(account => account.id === id);
    if (account && saveState({ ...readPreviewState(), selectedAccountId: account.id })) {
      seedProfile = account.id === PREVIEW_ACCOUNTS[0].id ? 'personal' : 'work';
    }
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
  <div class="toolbar">
    <h1>LaterFeed <span>/ UI Studio</span></h1>
    <div class="surfaces" aria-label="Preview size">
      <button type="button" class:active={surface === 'popup'} aria-pressed={surface === 'popup'} onclick={() => surface = 'popup'}>Popup · 90%</button>
      <button type="button" class:active={surface === 'full'} aria-pressed={surface === 'full'} onclick={() => surface = 'full'}>Full page</button>
    </div>
    <label>Start page
      <select bind:value={page}><option value="settings">Settings</option><option value="plus">LaterFeed Plus</option><option value="about">Help & FAQ</option><option value="identity">LaterFeed account</option></select>
    </label>
    <a href={appUrl} target="_blank" rel="noopener noreferrer">Preview only ↗</a>
  </div>
  <details class="controls">
    <summary>Scenarios & simulation <span>{page === 'identity' ? identityScenario : `${scenario} · ${snapshot.selectedAccountId === PREVIEW_ACCOUNTS[0].id ? 'Personal' : 'Work'} · ${offerScenario} offer · ${checkoutScenario} checkout · ${uiScenario} UI`}</span></summary>
    <p>Interactive sandbox · No real payments or YouTube changes</p>
    <div class="scenario-controls">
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
    <label>Start from
      <select value={scenario} onchange={(event) => resetScenario(event.currentTarget.value)}>
        <option value="free">Free</option><option value="purchased">Purchased preview</option>
        <option value="trial">Trial with Plus settings</option><option value="ended">Trial ended → Free</option>
      </select>
    </label>
    <label>Public offer
      <select bind:value={offerScenario}>
        <option value="ready">Available · example price</option>
        <option value="paused">Payments paused · example price</option>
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
  </details>
  {#if error}<p role="alert">{error}</p>{/if}
  <main class="preview-board">
    {#key `${surface}-${page}-${identityScenario}-${offerScenario}-${revision}`}
      <div class="preview-panel" class:popup={surface === 'popup'} class:full={surface === 'full'}>
        <iframe title="LaterFeed extension preview" src={appUrl}></iframe>
      </div>
    {/key}
  </main>
</div>

<style>
  :global(*) { box-sizing: border-box; }
  :global(body) { margin: 0; background: #0b0b0b; color: #f1f1f1; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  .studio { max-width: 1180px; height: 100dvh; margin: 0 auto; padding: 12px 16px; display: flex; flex-direction: column; }
  h1 { margin: 0; font-size: 18px; font-weight: 600; } h1 span { color: #999; font-weight: 400; }
  p { color: #999; font-size: 12px; margin: 8px 0 0; } a { color: #999; font-size: 13px; text-decoration: none; }
  .toolbar, .scenario-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
  .toolbar { margin-bottom: 8px; flex-shrink: 0; }
  .toolbar a { margin-left: auto; }
  .surfaces { display: flex; gap: 4px; }
  .controls { margin-bottom: 12px; border-bottom: 1px solid #262626; padding-bottom: 8px; flex-shrink: 0; }
  summary { cursor: pointer; font-size: 12px; color: #d4d4d4; padding: 6px 0; }
  summary span { margin-left: 12px; color: #999; overflow-wrap: anywhere; }
  .scenario-controls { margin: 12px 0; }
  button, select { background: #141414; border: 1px solid #262626; color: #d4d4d4; padding: 8px 12px; border-radius: 6px; font: inherit; font-size: 12px; cursor: pointer; }
  button.active { background: #1a1a1a; border-color: #3a3a3a; color: #f1f1f1; }
  button:hover, select:hover { border-color: #555; }
  button:disabled { opacity: 0.45; cursor: default; }
  .simulation-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0; font-size: 12px; color: #999; }
  .simulation-controls p { flex-basis: 100%; margin: 0; }
  label { font-size: 12px; color: #999; display: flex; align-items: center; gap: 8px; }
  .comparison-note { margin: 12px 0; }
  .preview-board { display: flex; flex: 1; min-height: 0; justify-content: safe center; align-items: flex-start; overflow: auto; }
  .preview-panel { margin: 0; min-width: 0; flex: 1; }
  /* Production popup: 380px content at the accepted 90% scale, plus the frame border. */
  .preview-panel.popup { flex: 0 0 344px; }
  .preview-panel.popup iframe { height: 600px; min-height: 0; }
  .preview-panel.full { width: 100%; height: 100%; }
  iframe { display: block; width: 100%; height: 100%; border: 1px solid #262626; border-radius: 10px; background: #0f0f0f; }
  :global(:focus-visible) { outline: 2px solid #2b89f5; outline-offset: 3px; }
  @media (max-width: 600px) { .studio { padding: 8px; } .toolbar { gap: 8px; } h1 { width: 100%; } summary span { display: block; margin: 6px 0 0; } }
</style>
