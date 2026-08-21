<script lang="ts">
  import { onMount } from 'svelte';
  import { createSettingsStore } from './stores/settings.svelte';
  import AppHeader from './components/AppHeader.svelte';
  import DisplayModeSection from './components/DisplayModeSection.svelte';
  import SyncSection from './components/SyncSection.svelte';
  import FiltersSection from './components/FiltersSection.svelte';
  import AdvancedSection from './components/AdvancedSection.svelte';
  import DiagnosticsSection from './components/DiagnosticsSection.svelte';
  import Toast from './components/Toast.svelte';

  const store = createSettingsStore();

  // footer version
  let footerVersion = $state('');

  onMount(() => {
    store.loadAll();

    const manifest = chrome.runtime?.getManifest?.();
    if (manifest?.version) {
      footerVersion = `v${manifest.version}`;
    }

    const cleanup = store.setupStorageListeners();
    return cleanup; // Svelte calls this on component destroy
  });
</script>

<div class="settings-container">
  <AppHeader {store} />

  <main class="settings-card">
    <!-- Logged Out Warning -->
    {#if store.isLoggedOut}
      <div id="logged-out-warning" class="error-banner" role="alert">
        <svg viewBox="0 0 24 24" class="error-banner-icon" aria-hidden="true"><path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
        <div class="error-banner-content">
          <strong class="error-banner-title">YouTube Account Required</strong>
          <p class="error-banner-desc">Sign in to YouTube to sync your Watch Later playlist.</p>
        </div>
      </div>
    {/if}

    <DisplayModeSection {store} />
    <SyncSection {store} />

    <!-- Section 4: Operating Notes (static, no store needed) -->
    <section class="settings-group info-group">
      <div class="group-header"><h2>Operating Notes</h2></div>
      <div class="info-card">
        <div class="info-item">
          <svg viewBox="0 0 24 24" class="info-item-icon" aria-hidden="true"><path fill="currentColor" d="M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H3V5h18v14zM8 15c0-1.66 1.34-3 3-3s3 1.34 3 3H8z"/></svg>
          <div>
            <strong>Thumbnail Hover Previews</strong>
            <p>Animated hover playback is disabled on injected cards due to YouTube API restrictions.</p>
          </div>
        </div>
        <div class="info-item">
          <svg viewBox="0 0 24 24" class="info-item-icon" aria-hidden="true"><path fill="currentColor" d="M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z"/></svg>
          <div>
            <strong>Playlist Sorting</strong>
            <p>Videos are fetched using the sort order currently active on your YouTube playlist.</p>
          </div>
        </div>
      </div>
    </section>

    <FiltersSection {store} />
    <AdvancedSection {store} />
    <DiagnosticsSection {store} />
  </main>

  <Toast {store} />

  <footer>
    <p>Watch Later Feed for YouTube™ <span id="footer-version" class="footer-version">{footerVersion}</span></p>
  </footer>
</div>
