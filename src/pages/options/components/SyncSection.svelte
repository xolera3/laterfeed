<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { clampSyncInterval } from '../formatters';
  import { SYNC_INTERVAL_PRESETS } from '../constants';
  import PresetSelectInput from './PresetSelectInput.svelte';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';

  const { store }: { store: SettingsStore } = $props();

  function handleSyncIntervalChange(val: string) {
    store.updateSetting('syncInterval', val);
    store.save();
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Synchronization & Controls</h2>
  </div>

  <PresetSelectInput
    id="sync-interval"
    label="Sync Interval"
    description="Background check frequency for playlist updates"
    value={store.settings.syncInterval}
    presets={SYNC_INTERVAL_PRESETS}
    allowCustom={true}
    customUnit="min"
    customMin={1}
    customMax={1440}
    customPlaceholder="Min…"
    customInputId="custom-sync-interval"
    clampCustom={clampSyncInterval}
    onchange={handleSyncIntervalChange}
  />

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
