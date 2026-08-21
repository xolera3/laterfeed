<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { clampSyncInterval } from '../formatters';
  import SyncStatusBar from './SyncStatusBar.svelte';

  const { store }: { store: SettingsStore } = $props();

  function handleIntervalChange(e: Event) {
    const val = (e.target as HTMLSelectElement).value;
    store.updateSetting('syncInterval', val);
    if (val !== 'custom') {
      store.save();
    }
  }

  function handleCustomIntervalChange(e: Event) {
    const val = (e.target as HTMLInputElement).value;
    store.updateSetting('syncInterval', clampSyncInterval(val));
    store.save();
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Synchronization & Controls</h2>
  </div>

  <div class="setting-item vertical-mobile">
    <div class="setting-info">
      <label for="sync-interval">Sync Interval</label>
      <span class="description">Background check frequency for playlist updates</span>
    </div>
    <div class="setting-control sync-control-group">
      <select id="sync-interval" class="custom-select" aria-label="Sync Interval" value={store.settings.syncInterval} onchange={handleIntervalChange}>
        <option value="5">Every 5 minutes</option>
        <option value="10">Every 10 minutes</option>
        <option value="15">Every 15 minutes</option>
        <option value="30">Every 30 minutes (Default)</option>
        <option value="45">Every 45 minutes</option>
        <option value="60">Every 1 hour</option>
        <option value="120">Every 2 hours</option>
        <option value="180">Every 3 hours</option>
        <option value="360">Every 6 hours</option>
        <option value="720">Every 12 hours</option>
        <option value="1440">Every 24 hours</option>
        <option value="custom">Custom (minutes)…</option>
      </select>
      
      <div id="custom-interval-wrapper" class="custom-interval-wrapper" class:hidden={store.settings.syncInterval !== 'custom'}>
        <input type="number" id="custom-sync-interval" min="1" max="1440" placeholder="Min…" class="custom-input" inputmode="numeric" autocomplete="off" aria-label="Custom Sync Interval in minutes" value={store.settings.syncInterval === 'custom' ? '' : store.settings.syncInterval} onchange={handleCustomIntervalChange}>
        <span class="input-unit">min</span>
      </div>
    </div>
  </div>

  <div class="setting-item vertical-mobile">
    <div class="setting-info">
      <span class="setting-title">Manual Sync</span>
      <span class="description">Fetch your latest videos now</span>
    </div>
    <div class="setting-control manual-sync-actions">
      <button id="sync-btn" class="btn btn-secondary" title="Syncs the latest 20 videos" disabled={store.isSyncing} onclick={() => store.triggerSync('MANUAL_SYNC')}>
        <svg class="btn-icon" class:spinning={store.syncingType === 'quick' && store.isSyncing} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>
        Quick Sync
      </button>
      <button id="full-sync-btn" class="btn btn-secondary" title="Deep syncs the entire playlist (up to max videos)" disabled={store.isSyncing} onclick={() => store.triggerSync('FULL_SYNC')}>
        <svg class="btn-icon" class:spinning={store.syncingType === 'full' && store.isSyncing} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-7.35 16.76l1.42-1.42A8 8 0 1 1 12 20H8v2h4A10 10 0 0 0 12 2zm-1 5v6l5 3 .98-1.74L13 11.86V7h-2z"/></svg>
        Full Sync
      </button>
    </div>
  </div>

  <SyncStatusBar {store} />
</section>
