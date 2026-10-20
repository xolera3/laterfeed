<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import { logger } from '../../../shared/logger';
  import { getPlusPreviewContext } from '../plus/preview.svelte';

  const store = getSettingsContext();
  const plusPreview = getPlusPreviewContext();

  function handleMasterSwitchChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('enabled', checked);
    void store.save();
  }

  function openInTab() {
    if (plusPreview) {
      const url = new URL(window.location.href);
      url.searchParams.set('surface', 'full');
      window.open(url.href, 'laterfeed-settings-preview');
      return;
    }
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
</script>

<header class="app-header">
  <div class="brand">
    <div class="logo-badge">
      <img src="/icon-128.png" alt="LaterFeed" class="logo-icon" width="44" height="44">
    </div>
    <div class="brand-text">
      <div class="title-row">
        <h1>LaterFeed</h1>
        <button
          id="open-tab-btn"
          class="open-tab-inline-btn"
          title="Open options in new tab"
          aria-label="Open options in new tab"
          onclick={openInTab}
        >
          <ExternalLinkIcon />
        </button>
      </div>
      <p class="subtitle">Customize your YouTube feed</p>
    </div>
  </div>
  <div class="header-actions">
    {#key store.displayedAccountId}
      <div class="header-switch-badge" id="master-switch-badge" class:active-master={store.hasSettings && store.settings.enabled}>
        {#if store.hasSettings}
          <span class="master-switch-label" id="master-switch-label">{store.settings.enabled ? 'On' : 'Off'}</span>
        {/if}
        <label class="switch master-switch" title="Enable for this account">
          <input type="checkbox" id="enable-extension" aria-label="Enable for this account" disabled={!store.canEdit} checked={store.hasSettings && store.settings.enabled} onchange={handleMasterSwitchChange}>
          <span class="slider master-slider"></span>
        </label>
      </div>
    {/key}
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
    font-size: 24px;
    font-weight: 600;
    letter-spacing: 0.3px;
    line-height: 1.25;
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
    position: relative;
    top: -1.5px;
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
    padding: 3px 4px;
    transition: border-color var(--transition-fast), background-color var(--transition-fast);
}

.header-switch-badge:has(.master-switch-label) {
    padding-left: 10px;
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

:global(:where(html:not(.is-compact))) .open-tab-inline-btn {
    display: none;
}

:global(:where(html.is-compact)) .app-header {
    padding: 4px 0 12px 0;
    border-bottom: 1px solid var(--border-color);
    gap: 10px;
}

:global(:where(html.is-compact)) .brand {
    gap: 12px;
    min-width: 0;
}

:global(:where(html.is-compact)) .logo-icon {
    width: 40px;
    height: 40px;
}

:global(:where(html.is-compact)) .brand-text {
    min-width: 0;
}

:global(:where(html.is-compact)) .title-row {
    gap: 5px;
}

:global(:where(html.is-compact)) h1 {
    font-size: 20px;
    letter-spacing: 0.3px;
    white-space: nowrap;
}

:global(:where(html.is-compact)) .open-tab-inline-btn {
    top: -1px;
}

:global(:where(html.is-compact)) .subtitle {
    font-size: 12px;
    white-space: nowrap;
}

:global(:where(html.is-compact:not(.is-popup))) .subtitle {
    white-space: normal;
}

:global(:where(html.is-compact)) .header-switch-badge {
    padding: 3px 5px;
    gap: 6px;
    flex-shrink: 0;
}

:global(:where(html.is-compact)) .master-switch-label {
    font-size: 11.5px;
    font-weight: 600;
}
</style>
