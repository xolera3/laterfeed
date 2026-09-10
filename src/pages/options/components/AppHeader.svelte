<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import InfoCircleIcon from '../icons/InfoCircleIcon.svelte';
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import { logger } from '../../../shared/logger';

  interface Props {
    currentView: 'settings' | 'about';
    onNavigate: (view: 'settings' | 'about') => void;
  }

  const { currentView, onNavigate }: Props = $props();

  const store = getSettingsContext();

  function handleMasterSwitchChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('enabled', checked);
    void store.save();
  }

  function openInTab() {
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage().catch((err) => {
        logger.warn('Failed to open options page, falling back to tab', err);
        chrome.tabs?.create({ url: chrome.runtime.getURL('src/pages/options/index.html') })
          .catch((tabErr) => logger.error('Failed to open options in new tab', tabErr));
      });
    } else if (chrome.tabs?.create) {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/options/index.html') })
        .catch((err) => logger.error('Failed to open options in new tab', err));
    } else {
      window.open(chrome.runtime.getURL('src/pages/options/index.html'));
    }
  }

  function toggleAbout() {
    onNavigate(currentView === 'about' ? 'settings' : 'about');
  }
</script>

<header class="app-header">
  <div class="brand">
    <div class="logo-badge">
      <img src="/icon-128.png" alt="Watch Later Feed" class="logo-icon" width="44" height="44">
    </div>
    <div class="brand-text">
      <div class="title-row">
        <h1>Watch Later Feed</h1>
        {#if currentView === 'about'}
          <button
            class="nav-btn nav-btn--back"
            title="Back to Settings"
            aria-label="Back to Settings"
            onclick={toggleAbout}
          >
            <ArrowLeftIcon size={16} />
          </button>
        {:else}
          <button
            id="open-tab-btn"
            class="open-tab-inline-btn"
            title="Open options in new tab"
            aria-label="Open options in new tab"
            onclick={openInTab}
          >
            <ExternalLinkIcon />
          </button>
          <button
            class="nav-btn nav-btn--about"
            title="About"
            aria-label="About Watch Later Feed"
            onclick={toggleAbout}
          >
            <InfoCircleIcon size={16} />
          </button>
        {/if}
      </div>
      <p class="subtitle">Customize your YouTube feed</p>
    </div>
  </div>
  <div class="header-actions">
    <div class="header-switch-badge" id="master-switch-badge" class:active-master={store.settings.enabled}>
      <span class="master-switch-label" id="master-switch-label">{store.settings.enabled ? 'On' : 'Off'}</span>
      <label class="switch master-switch" title="Enable / Disable Extension">
        <input type="checkbox" id="enable-extension" aria-label="Toggle Extension Enabled" checked={store.settings.enabled} onchange={handleMasterSwitchChange}>
        <span class="slider master-slider"></span>
      </label>
    </div>
  </div>
</header>

<style>
.app-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 0 14px 0;
}

.brand {
    display: flex;
    align-items: center;
    gap: 16px;
}

.logo-badge {
    display: flex;
    align-items: center;
    justify-content: center;
}

.logo-icon {
    width: 48px;
    height: 48px;
    border-radius: var(--radius-md);
    object-fit: contain;
}

.brand-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.title-row {
    display: flex;
    align-items: center;
    gap: 6px;
}

h1 {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.25px;
    color: var(--text-main);
}

.subtitle {
    font-size: 13.5px;
    color: var(--text-muted);
}

.open-tab-inline-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 20px;
    width: 20px;
    opacity: 0.7;
    transition: color var(--transition-fast), opacity var(--transition-fast), transform var(--transition-fast);
}

.open-tab-inline-btn:hover {
    color: var(--text-main);
    opacity: 1;
}

.open-tab-inline-btn:active {
    transform: scale(0.9);
}

.open-tab-inline-btn :global(svg) {
    width: 16px;
    height: 16px;
}

.nav-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 20px;
    width: 20px;
    opacity: 0.7;
    transition: color var(--transition-fast), opacity var(--transition-fast), transform var(--transition-fast);
}

.nav-btn:hover {
    color: var(--text-main);
    opacity: 1;
}

.nav-btn:active {
    transform: scale(0.9);
}

.nav-btn--back {
    opacity: 0.85;
    color: var(--text-light);
}

.header-actions {
    display: flex;
    align-items: center;
    gap: 12px;
}

.header-switch-badge {
    display: flex;
    align-items: center;
    gap: 8px;
    background-color: var(--card-hover-bg);
    border: 1px solid var(--border-color);
    border-radius: 18px;
    padding: 3px 4px 3px 10px;
    transition: border-color var(--transition-fast), background-color var(--transition-fast);
}

.master-switch-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-muted);
    user-select: none;
}

.header-switch-badge:hover {
    border-color: var(--border-hover);
    background-color: var(--border-color);
}

.header-switch-badge.active-master,
.header-switch-badge:has(input:checked) {
    border-color: rgba(var(--accent-blue-rgb), 0.35);
    background-color: rgba(var(--accent-blue-rgb), 0.08);
}

.header-switch-badge.active-master .master-switch-label,
.header-switch-badge:has(input:checked) .master-switch-label {
    color: var(--text-main);
}

@media (max-width: 600px) {
    .app-header {
        padding: 4px 0 12px 0;
        border-bottom: 1px solid var(--border-color);
        gap: 10px;
    }

    .brand {
        gap: 12px;
        min-width: 0;
    }

    .logo-icon {
        width: 40px;
        height: 40px;
    }

    .brand-text {
        min-width: 0;
    }

    .title-row {
        gap: 5px;
    }

    h1 {
        font-size: 17.5px;
        white-space: nowrap;
    }

    .subtitle {
        font-size: 12px;
        white-space: nowrap;
    }

    .header-switch-badge {
        padding: 3px 5px 3px 10px;
        gap: 6px;
        flex-shrink: 0;
    }

    .master-switch-label {
        font-size: 11.5px;
        font-weight: 600;
    }
}
</style>
