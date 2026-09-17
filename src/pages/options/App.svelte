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

      <!-- Help & FAQ -->
      <section class="settings-group nav-group">
        <button
          type="button"
          class="nav-row-btn"
          onclick={() => { currentView = 'about'; }}
        >
          <div class="setting-info">
            <span class="nav-tile-title">
              <span class="info-prefix" aria-hidden="true">[i]</span>
              <span>Help & FAQ</span>
            </span>
            <span class="description">Keyboard controls, sorting rules, and guides</span>
          </div>
          <svg
            class="nav-row-chevron"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </section>

      <AdvancedSection />

      <!-- Diagnostics & Export: hidden per user request, preserved for debugging -->
      {#if false}
        <DiagnosticsSection />
      {/if}
    {/if}
  </main>

  <Toast />

  <AppFooter />
</div>

<style>
.nav-group {
  padding: 0;
  transition: border-color var(--transition-fast);
}

.nav-group:hover {
  border-color: var(--border-hover);
}

.nav-row-btn {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 18px 22px;
  margin: 0;
  background: transparent;
  border: none;
  border-radius: var(--radius-lg);
  cursor: pointer;
  text-align: left;
  font-family: inherit;
  color: inherit;
}

.nav-row-btn:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: -2px;
}

@media (max-width: 600px) {
  .nav-group .nav-row-btn {
    padding: 14px 0;
    border-radius: 0;
  }

  .nav-tile-title {
    font-size: var(--text-lg);
    letter-spacing: -0.1px;
  }

  .info-prefix {
    font-size: 12.5px;
  }
}

.nav-tile-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-xl);
  font-weight: 600;
  letter-spacing: -0.15px;
  color: var(--text-main);
  line-height: 1.3;
}

.info-prefix {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: -0.2px;
  user-select: none;
  line-height: 1;
  transform: translateY(0.5px);
}

.nav-row-chevron {
  color: var(--text-muted);
  opacity: 0.7;
  flex-shrink: 0;
  transition:
    color var(--transition-fast),
    opacity var(--transition-fast),
    transform var(--transition-smooth);
}

.nav-row-btn:hover .nav-row-chevron {
  color: var(--text-main);
  opacity: 1;
  transform: translateX(2px);
}
</style>
