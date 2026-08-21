<script lang="ts">
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { formatRelativeTime } from '../formatters';

  interface Props {
    store?: SettingsStore;
  }

  const { store: propStore }: Props = $props();
  const store = $derived(propStore ?? getSettingsContext());

  const dotClass = $derived(
    store.syncStatus === 'syncing' ? 'status-dot warning spinning' :
    store.syncStatus === 'error' ? 'status-dot error' :
    store.syncStatus === 'success' ? 'status-dot success' :
    'status-dot idle'
  );

  // For idle state, compute primary/secondary from syncMeta
  const idleSecondaryQuick = $derived(formatRelativeTime(store.syncMeta.lastQuickSyncTime));
  const idleSecondaryFull = $derived(formatRelativeTime(store.syncMeta.lastFullSyncTime));
</script>

<div id="sync-overview" class="sync-info-compact" aria-live="polite">
  <span class="status-dot {dotClass}" aria-hidden="true"></span>
  <span class="sync-info-text" id="sync-info-content">
    {#if store.syncStatus === 'idle'}
      <span class="sync-primary-row"><strong>{store.syncMeta.cachedVideoCount ?? 0}</strong> videos cached</span>
      <span class="sync-secondary-row">
        <span class="sync-stat-item">Quick sync: <strong>{idleSecondaryQuick}</strong></span>
        <span class="sync-stat-divider">•</span>
        <span class="sync-stat-item">Full sync: <strong>{idleSecondaryFull}</strong></span>
      </span>
    {:else}
      <span class="sync-primary-row">
        {#if store.syncStatus === 'error'}<span class="sync-error-text">{store.syncStatusPrimary}</span>
        {:else}{store.syncStatusPrimary}{/if}
      </span>
      {#if store.syncStatusSecondary}
        <span class="sync-secondary-row"><span>{store.syncStatusSecondary}</span></span>
      {/if}
    {/if}
  </span>
</div>
