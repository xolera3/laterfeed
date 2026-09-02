<script lang="ts">
  import { onMount } from 'svelte';
  import { SettingsStore, setSettingsContext } from './stores/settings.svelte';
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

  const store = new SettingsStore();
  setSettingsContext(store);

  const manifestVersion = chrome.runtime?.getManifest?.()?.version;
  const footerVersion = manifestVersion ? `v${manifestVersion}` : '';

  onMount(() => {
    void store.loadAll();
    store.setupStorageListeners();

    return () => {
      store.destroy();
    };
  });
</script>

<div class="settings-container">
  <AppHeader />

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

    <DisplayModeSection />
    <FiltersSection />
    <SyncSection />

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

    <AdvancedSection />
    <DiagnosticsSection />
  </main>

  <Toast />

  <footer>
    <p>Watch Later Feed for YouTube™ <span id="footer-version" class="footer-version">{footerVersion}</span></p>
  </footer>
</div>

<style>
.error-banner {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    background-color: rgba(var(--error-color-rgb), 0.08);
    border: 1px solid rgba(var(--error-color-rgb), 0.25);
    border-radius: var(--radius-md);
    padding: 10px 14px;
}

.error-banner :global(.error-banner-icon) {
    width: 16px;
    height: 16px;
    color: var(--error-color);
    flex-shrink: 0;
    margin-top: 1px;
}

.error-banner-content {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.error-banner-title {
    color: var(--error-color);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
}

.error-banner-desc {
    color: var(--text-muted);
    font-size: 12.5px;
    line-height: 1.35;
    margin: 0;
}

.info-card {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.info-item {
    display: flex;
    align-items: flex-start;
    gap: 12px;
}

.info-item :global(.info-item-icon) {
    width: 16px;
    height: 16px;
    color: var(--text-muted);
    flex-shrink: 0;
    margin-top: 2px;
}

.info-item strong {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--text-main);
    display: block;
    margin-bottom: 2px;
}

.info-item p {
    font-size: 12.5px;
    color: var(--text-muted);
    line-height: 1.4;
}

footer {
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
    padding: 16px 0;
}

.footer-version {
    font-weight: 500;
    opacity: 0.8;
}
</style>
