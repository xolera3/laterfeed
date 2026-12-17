<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { SettingsStore, setSettingsContext } from './stores/settings.svelte';
  import AppHeader from './components/AppHeader.svelte';
  import AboutPage from './components/AboutPage.svelte';
  import DisplayModeSection from './components/DisplayModeSection.svelte';
  import SyncSection from './components/SyncSection.svelte';
  import ArchiveSection from './components/ArchiveSection.svelte';
  import FiltersSection from './components/FiltersSection.svelte';
  import AdvancedSection from './components/AdvancedSection.svelte';
  import AppFooter from './components/AppFooter.svelte';
  import Toast from './components/Toast.svelte';
  import StatusBanner from './components/StatusBanner.svelte';
  import type { Announcement } from '../../shared/announcement';
  import { logger } from '../../shared/logger';
  import type { StorageErrorCode } from '../../shared/storageAccess';
  import PlusPage from './plus/PlusPage.svelte';
  import PlusIcon from './icons/PlusIcon.svelte';
  import { setPlusContext, type PlusFlow } from './plus/flow';
  import { PlusStore } from './plus/plus.svelte';
  import type { DiagnosticsControls } from './diagnosticsControls';
  import type { AnnouncementControls } from './announcementControls';

  const { settingsStore, plusFlow, diagnostics, announcements, surface = 'full' }: {
    settingsStore?: SettingsStore;
    plusFlow?: PlusFlow;
    diagnostics?: DiagnosticsControls;
    announcements?: AnnouncementControls;
    surface?: 'popup' | 'full';
  } = $props();
  // Context services are fixed for the lifetime of this app instance.
  const store = untrack(() => settingsStore ?? new SettingsStore());
  setSettingsContext(store);
  const plus = untrack(() => plusFlow ?? new PlusStore());
  setPlusContext(plus);
  const announcementControls = untrack(() => surface === 'popup' ? announcements : undefined);
  let announcement = $state.raw<Announcement | null>(null);
  let mainContent = $state<HTMLElement>();

  function dismissAnnouncement() {
    if (!announcement || !announcementControls) return;
    const { id } = announcement;
    announcement = null;
    mainContent?.focus({ preventScroll: true });
    void announcementControls.dismiss(id).catch(error => logger.warn('Could not send announcement dismissal:', error));
  }

  function viewFromHash(): 'settings' | 'about' | 'plus' {
    const rawHash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
    if (rawHash === 'plus') return 'plus';
    if (rawHash === 'about' || rawHash === 'help' || rawHash === 'faq') return 'about';
    return 'settings';
  }

  let currentView = $state<'settings' | 'about' | 'plus'>(viewFromHash());

  type StorageRecoveryAction = 'retry' | 'reload' | 'reset';
  const storageRecovery: Record<StorageErrorCode, {
    message: string;
    action: StorageRecoveryAction;
    label: string;
    pendingLabel: string;
    showHelp?: boolean;
  }> = {
    'storage-io-failed': {
      message: 'The extension could not access saved settings. Retry storage access.',
      action: 'retry',
      label: 'Retry',
      pendingLabel: 'Retrying…',
    },
    'readiness-timeout': {
      message: 'Storage is taking longer than expected to respond. Check again.',
      action: 'retry',
      label: 'Check again',
      pendingLabel: 'Checking…',
    },
    'invalid-storage': {
      message: 'Saved settings could not be read. Reset extension data to recover, or view diagnostics first.',
      action: 'reset',
      label: 'Reset extension data',
      pendingLabel: 'Resetting…',
      showHelp: true,
    },
    'unsupported-version': {
      message: 'These settings were created by a newer version. Update the extension or reset extension data.',
      action: 'reset',
      label: 'Reset extension data',
      pendingLabel: 'Resetting…',
      showHelp: true,
    },
    'migration-failed': {
      message: 'The extension could not prepare saved settings. Reset extension data to recover, or view diagnostics first.',
      action: 'reset',
      label: 'Reset extension data',
      pendingLabel: 'Resetting…',
      showHelp: true,
    },
    'client-version-mismatch': {
      message: 'This options page is out of date. Reload it to continue.',
      action: 'reload',
      label: 'Reload page',
      pendingLabel: 'Retrying…',
    },
  };

  const selectedStorageRecovery = $derived(
    store.storageError ? storageRecovery[store.storageError] : undefined,
  );
  const isStorageActionPending = $derived(store.isRetryingStorage || store.isResettingStorage);

  function runStorageRecovery() {
    switch (selectedStorageRecovery?.action) {
      case 'retry':
        void store.recoverStorage();
        break;
      case 'reload':
        window.location.reload();
        break;
      case 'reset':
        void store.resetStorage().then(reset => {
          if (reset) void plus.initialize();
        });
        break;
    }
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    // Fixed-height popups scroll inside body; options tabs scroll the document.
    document.body.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }

  function navigateTo(view: 'settings' | 'about') {
    if (view === 'about') {
      if (window.location.hash !== '#help') {
        window.location.hash = 'help';
      }
    } else {
      if (window.location.hash) {
        history.back();
        setTimeout(() => {
          if (window.location.hash) {
            window.location.hash = '';
          }
        }, 50);
      } else {
        currentView = 'settings';
        scrollToTop();
      }
    }
  }

  onMount(() => {
    store.setupListeners();
    void store.loadAll();
    void plus.initialize();
    const stopAccessListener = plus.setupAccessListener();
    let destroyed = false;
    if (announcementControls) {
      void announcementControls.load().then(value => {
        if (!destroyed) announcement = value;
      }).catch(error => logger.warn('Could not display the extension announcement:', error));
    }

    function syncViewFromHash() {
      const targetView = viewFromHash();
      if (currentView !== targetView) {
        currentView = targetView;
      }
      scrollToTop();
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('main h2')?.focus({ preventScroll: true });
      });
    }

    if (window.location.hash) {
      syncViewFromHash();
    }

    window.addEventListener('hashchange', syncViewFromHash);

    return () => {
      destroyed = true;
      stopAccessListener();
      store.destroy();
      window.removeEventListener('hashchange', syncViewFromHash);
    };
  });
</script>

<div class="settings-container">
  {#if currentView !== 'plus'}<AppHeader />{/if}

  <main class="settings-card" tabindex="-1" bind:this={mainContent}>
    {#if currentView === 'about'}
      <AboutPage onBack={() => navigateTo('settings')} {diagnostics} />
    {:else if currentView === 'plus'}
      <PlusPage flow={plus} {surface} onBack={() => { window.location.hash = ''; }} />
    {:else}
      {#if store.storageError}
        <section class="storage-error" role="alert" aria-live="assertive">
          <div>
            <strong>Settings are unavailable</strong>
            <p>{selectedStorageRecovery?.message ?? ''}</p>
          </div>
          <div class="storage-error-actions">
            <button
              type="button"
              class="retry-storage-btn"
              onclick={runStorageRecovery}
              disabled={isStorageActionPending}
            >
              {isStorageActionPending
                ? (selectedStorageRecovery?.pendingLabel ?? '')
                : (selectedStorageRecovery?.label ?? '')}
            </button>
            {#if selectedStorageRecovery?.showHelp}
              <button
                type="button"
                class="retry-storage-btn storage-help-btn"
                onclick={() => navigateTo('about')}
                disabled={isStorageActionPending}
              >
                Open help & diagnostics
              </button>
            {/if}
          </div>
        </section>
      {/if}

      {#if store.accountNotice === 'visit-needed'}
        <StatusBanner
          id="needs-visit-warning"
          variant="warning"
          title="YouTube Tab Required"
          description="Open YouTube to connect your account."
          actionText="Open"
          actionHref="https://www.youtube.com"
        />
      {:else if store.accountNotice === 'unavailable'}
        <StatusBanner
          id="account-unavailable-warning"
          variant="warning"
          title="Couldn’t read your YouTube account"
          description="Open or reload YouTube."
        />
      {:else if store.accountNotice === 'signed-out'}
        <StatusBanner
          id="logged-out-warning"
          variant="error"
          title="YouTube Account Required"
          description="Sign in to YouTube to sync your Watch Later playlist."
        />
      {/if}

      {#if announcement}
        <StatusBanner
          id="extension-announcement"
          variant="warning"
          title={announcement.title}
          description={announcement.body}
          onDismiss={dismissAnnouncement}
        />
      {/if}

      <fieldset class="account-settings" disabled={!store.canEdit} aria-label="Account settings">
        {#key store.displayedAccountId}
          <DisplayModeSection />
          <FiltersSection />
          <SyncSection />
          <ArchiveSection />
          <AdvancedSection />
        {/key}
      </fieldset>

      <!-- Help & FAQ -->
      <section class="settings-group nav-group">
        <button
          type="button"
          class="nav-row-btn"
          onclick={() => navigateTo('about')}
        >
          <div class="setting-info">
            <span class="nav-tile-title">Help & FAQ</span>
            <span class="description">Playlist sorting rules, common questions, and support</span>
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

      <section class="settings-group nav-group">
        <button type="button" class="nav-row-btn" aria-describedby="plus-nav-description" onclick={() => plus.request()}>
          <div class="setting-info">
            <span class="nav-tile-title"><PlusIcon size={18} /> LaterFeed Plus</span>
            <span class="description" id="plus-nav-description">Sign in to your account to unlock more feed options with Plus.</span>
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
    {/if}
  </main>

  <Toast />

  {#if currentView !== 'plus'}<AppFooter />{/if}
</div>

<style>
.settings-card > :global(.status-banner + #extension-announcement) {
  margin-top: 8px;
}

.account-settings {
  display: flex;
  flex-direction: column;
  gap: inherit;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.storage-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 18px;
  margin-bottom: 14px;
  border: 1px solid var(--color-error, #c83b3b);
  border-radius: var(--radius-lg);
  color: var(--text-main);
}

.storage-error > div {
  flex: 1 1 220px;
  min-width: 0;
}

.storage-error p {
  margin: 4px 0 0;
  color: var(--text-muted);
}

.storage-error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  flex: 0 0 auto;
}

.retry-storage-btn {
  flex: 0 0 auto;
  padding: 8px 14px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--surface-raised, var(--surface-color));
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.storage-help-btn {
  background: transparent;
}

.retry-storage-btn:disabled {
  cursor: wait;
  opacity: 0.65;
}

:global(:where(html.is-compact)) .account-settings:not(:first-child) > :global(.settings-group:first-child) {
  border-top: 1px solid var(--border-color);
  padding-top: 14px;
}

.nav-group {
  padding: 0;
}

.nav-row-btn {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 20px 22px;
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

.nav-tile-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-xl);
  font-weight: 600;
  letter-spacing: -0.15px;
  color: var(--text-main);
  line-height: 1.3;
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

:global(:where(html.is-compact)) .nav-group .nav-row-btn {
  padding: 14px 0;
  border-radius: 0;
}

:global(:where(html.is-compact)) .nav-tile-title {
  font-size: var(--text-lg);
  letter-spacing: -0.1px;
}
</style>
