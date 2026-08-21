<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { clampSyncInterval } from '../formatters';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';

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
        <QuickSyncIcon class="btn-icon {store.syncingType === 'quick' && store.isSyncing ? 'spinning' : ''}" />
        Quick Sync
      </button>
      <button id="full-sync-btn" class="btn btn-secondary" title="Deep syncs the entire playlist (up to max videos)" disabled={store.isSyncing} onclick={() => store.triggerSync('FULL_SYNC')}>
        <FullSyncIcon class="btn-icon {store.syncingType === 'full' && store.isSyncing ? 'spinning' : ''}" />
        Full Sync
      </button>
    </div>
  </div>

  <SyncStatusBar {store} />
</section>
