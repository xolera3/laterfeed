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
  import AlertCircleIcon from './icons/AlertCircleIcon.svelte';
  import VideoCardIcon from './icons/VideoCardIcon.svelte';
  import ListIcon from './icons/ListIcon.svelte';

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
        <AlertCircleIcon class="error-banner-icon" />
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
          <VideoCardIcon class="info-item-icon" />
          <div>
            <strong>Thumbnail Hover Previews</strong>
            <p>Animated hover playback is disabled on injected cards due to YouTube API restrictions.</p>
          </div>
        </div>
        <div class="info-item">
          <ListIcon class="info-item-icon" />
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
