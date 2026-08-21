<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';

  const { store }: { store: SettingsStore } = $props();

  function handleMasterSwitchChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    store.updateSetting('enabled', checked);
    store.save();
  }

  function openInTab() {
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else if (chrome.tabs?.create) {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/options/index.html') });
    } else {
      window.open(chrome.runtime.getURL('src/pages/options/index.html'));
    }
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
        <button id="open-tab-btn" class="open-tab-inline-btn" title="Open options in new tab" aria-label="Open options in new tab" onclick={openInTab}>
          <ExternalLinkIcon />
        </button>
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
