<script lang="ts">
  import { createPreviewState, readPreviewState, writePreviewState, FREE_SYNC_LIMIT, type PlusPreviewState } from '../plus/previewState';
  import { logger } from '../../../shared/logger';
  import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';

  const params = new URLSearchParams(window.location.search);
  let surface = $state<'popup' | 'full'>(params.get('surface') === 'full' ? 'full' : 'popup');
  let revision = $state(0);
  let error = $state('');
  const initialPreview = readPreviewState();
  const hasExistingFeatures = initialPreview.settings.displayMode === 'full-feed' ||
    initialPreview.settings.playlistId !== DEFAULT_PLAYLIST_ID || initialPreview.settings.maxVideos > FREE_SYNC_LIMIT;
  let scenario = $state(initialPreview.access !== 'free' ? initialPreview.access :
    hasExistingFeatures ? 'existing' : 'free');
  let icon = $state(params.get('icon') === 'diamond' ? 'diamond' : 'sparkles');
  let edit = $state(params.get('edit') === 'corner' ? 'corner' : params.get('edit') === 'inline' ? 'inline' : 'combined');
  let compare = $state(params.get('compare') === '1');
  let page = $state(params.get('page') === 'plus' ? 'plus' : 'settings');
  const appUrl = $derived(`./app.html?surface=${surface}&icon=${icon}&edit=${edit}${page === 'plus' ? '#plus' : ''}`);
  const baselineUrl = $derived(`./app.html?surface=${surface}&icon=sparkles&edit=combined${page === 'plus' ? '#plus' : ''}`);

  $effect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('surface', surface);
    url.searchParams.set('icon', icon);
    url.searchParams.set('edit', edit);
    url.searchParams.set('page', page);
    url.searchParams.set('compare', compare ? '1' : '0');
    try { window.history.replaceState(null, '', url); }
    catch (cause) { logger.error('Failed to preserve UI studio view in URL', cause); }
  });

  function resetScenario(nextScenario: string) {
    const state = createPreviewState();
    if (nextScenario === 'existing') {
      state.settings.displayMode = 'full-feed';
      state.settings.playlistId = 'PL_PREVIEW_LIBRARY';
      state.settings.maxVideos = 2000;
    } else if (nextScenario === 'purchased' || nextScenario === 'trial' || nextScenario === 'temporary') {
      state.access = nextScenario satisfies PlusPreviewState['access'];
    }
    if (writePreviewState(state)) { scenario = nextScenario; revision += 1; error = ''; }
    else error = 'Preview storage is unavailable.';
  }
</script>

<svelte:head><title>LaterFeed — Plus UI Studio</title></svelte:head>

<div class="studio">
  <header>
    <div><h1>LaterFeed <span>/ Plus UI</span></h1><p>Interactive sandbox · No real payments or YouTube changes</p></div>
    <a href={`./app.html?surface=full&icon=${icon}&edit=${edit}${page === 'plus' ? '#plus' : ''}`} target="_blank" rel="noopener noreferrer">Open standalone ↗</a>
  </header>
  <div class="toolbar">
    <div class="surfaces" aria-label="Preview size">
      <button type="button" class:active={surface === 'popup'} aria-pressed={surface === 'popup'} onclick={() => surface = 'popup'}>Popup · 380 px</button>
      <button type="button" class:active={surface === 'full'} aria-pressed={surface === 'full'} onclick={() => surface = 'full'}>Full page</button>
    </div>
    <button type="button" class:active={compare} aria-pressed={compare} onclick={() => compare = !compare}>Compare A/B</button>
    <label>Start page
      <select bind:value={page}><option value="settings">Settings</option><option value="plus">LaterFeed Plus</option></select>
    </label>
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
      <select bind:value={scenario} onchange={(event) => resetScenario(event.currentTarget.value)}>
        <option value="free">Free</option><option value="existing">Existing active features</option>
        <option value="purchased">Purchased preview</option><option value="trial">Trial preview</option><option value="temporary">Temporary access</option>
      </select>
    </label>
    <button type="button" onclick={() => resetScenario('free')}>Reset to Free</button>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if compare}<p class="comparison-note">Both previews share the scenario. Navigation and scrolling are independent.</p>{/if}
  <main class="preview-board">
    {#if compare}
      <figure class="preview-panel" class:popup={surface === 'popup'} class:full={surface === 'full'}>
        <figcaption>A · Accepted <span>Sparkles · Combined</span></figcaption>
        {#key `${surface}-${page}-${revision}`}<iframe title="Accepted LaterFeed preview" src={baselineUrl}></iframe>{/key}
      </figure>
    {/if}
    {#key `${surface}-${icon}-${edit}-${page}-${revision}`}
      <figure class="preview-panel" class:popup={surface === 'popup'} class:full={surface === 'full'}>
        {#if compare}<figcaption>B · Candidate <span>{icon} · {edit}</span></figcaption>{/if}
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
  label { font-size: 12px; color: #999; display: flex; align-items: center; gap: 8px; }
  .comparison-note { margin: -12px 0 14px; }
  .preview-board { display: flex; justify-content: safe center; align-items: flex-start; gap: 20px; overflow-x: auto; }
  .preview-panel { margin: 0; min-width: 0; flex: 1; }
  .preview-panel.popup { flex: 0 0 382px; }
  .preview-panel.full { min-width: 760px; }
  figcaption { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; color: #f1f1f1; font-size: 12px; }
  figcaption span { color: #999; font-size: 11px; }
  iframe { display: block; width: 100%; height: calc(100vh - 205px); min-height: 520px; border: 1px solid #262626; border-radius: 10px; background: #0f0f0f; }
  :global(:focus-visible) { outline: 2px solid #2b89f5; outline-offset: 3px; }
  @media (max-width: 600px) { .studio { padding: 16px 8px; } header { align-items: flex-start; } .toolbar { gap: 8px; } .surfaces { width: 100%; } }
</style>
