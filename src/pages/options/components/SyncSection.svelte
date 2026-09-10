<script lang="ts">
  import { getSettingsContext } from '../stores/settings.svelte';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';

  const store = getSettingsContext();
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Synchronization</h2>
  </div>
  <p class="section-intro">Manually sync your playlist to fetch recent changes immediately.</p>

  <SyncStatusBar />

  <div class="sync-actions-row">
    <button
      id="sync-btn"
      class="btn btn-secondary sync-btn"
      title="Syncs the latest 20 videos (Shortcut: Alt + Shift + S)"
      disabled={store.isSyncing}
      onclick={() => store.triggerSync('MANUAL_SYNC')}
    >
      <QuickSyncIcon class="btn-icon {store.syncingType === 'quick' && store.isSyncing ? 'spinning' : ''}" />
      <span>Quick Sync</span>
    </button>

    <button
      id="full-sync-btn"
      class="btn btn-secondary sync-btn"
      title="Deep syncs the entire playlist (up to {store.settings.maxVideos} videos)"
      disabled={store.isSyncing}
      onclick={() => store.triggerSync('FULL_SYNC')}
    >
      <FullSyncIcon class="btn-icon {store.syncingType === 'full' && store.isSyncing ? 'spinning' : ''}" />
      <span>Full Sync</span>
    </button>
  </div>
</section>

<style>
.sync-actions-row {
    display: flex;
    gap: 10px;
    width: 100%;
}

.sync-btn {
    flex: 1;
    justify-content: center;
    padding: 8px 12px;
    font-size: var(--text-sm);
    font-weight: 500;
}

@media (max-width: 600px) {
    .sync-actions-row {
        gap: 8px;
    }

    .sync-btn {
        padding: 8px 10px;
        font-size: var(--text-xs);
    }
}
</style>
