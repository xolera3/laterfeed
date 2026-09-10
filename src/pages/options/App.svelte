<script lang="ts">
  import { onMount } from 'svelte';
  import { SettingsStore, setSettingsContext } from './stores/settings.svelte';
  import AppHeader from './components/AppHeader.svelte';
  import AboutPage from './components/AboutPage.svelte';
  import DisplayModeSection from './components/DisplayModeSection.svelte';
  import SyncSection from './components/SyncSection.svelte';
  import FiltersSection from './components/FiltersSection.svelte';
  import AdvancedSection from './components/AdvancedSection.svelte';
  import DiagnosticsSection from './components/DiagnosticsSection.svelte';
  import AppFooter from './components/AppFooter.svelte';
  import Toast from './components/Toast.svelte';
  import StatusBanner from './components/StatusBanner.svelte';
  import VideoCardIcon from './icons/VideoCardIcon.svelte';
  import ListIcon from './icons/ListIcon.svelte';

  const store = new SettingsStore();
  setSettingsContext(store);

  let currentView = $state<'settings' | 'about'>('settings');

  onMount(() => {
    void store.loadAll();
    store.setupStorageListeners();

    return () => {
      store.destroy();
    };
  });
</script>

<div class="settings-container">
  <AppHeader {currentView} onNavigate={(v) => { currentView = v; }} />

  <main class="settings-card">
    {#if currentView === 'about'}
      <AboutPage />
    {:else}
      <!-- Session Onboarding / Logged Out Warnings -->
      {#if store.needsYouTubeVisit}
        <StatusBanner
          id="needs-visit-warning"
          variant="warning"
          title="YouTube Tab Required"
          description="Open or refresh YouTube to get started."
          actionText="Open"
          actionHref="https://www.youtube.com"
        />
      {:else if store.isLoggedOut}
        <StatusBanner
          id="logged-out-warning"
          variant="error"
          title="YouTube Account Required"
          description="Sign in to YouTube to sync your Watch Later playlist."
        />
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
    {/if}
  </main>

  <Toast />

  <AppFooter />
</div>

<style>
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
    font-size: var(--text-xs);
    color: var(--text-muted);
    line-height: 1.4;
    text-wrap: pretty;
}
</style>
