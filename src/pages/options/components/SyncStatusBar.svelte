<script lang="ts">
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { formatRelativeTime } from '../formatters';

  interface Props {
    store?: SettingsStore;
  }

  const { store: propStore }: Props = $props();
  const store = $derived(propStore ?? getSettingsContext());

  const effectiveStatus = $derived.by(() => {
    if (store.syncStatus === 'error') return 'error';
    if (store.syncStatus === 'success') return 'success';
    if (store.syncStatus === 'syncing' || store.syncProgress != null) return 'syncing';
    return 'idle';
  });

  const dotClass = $derived(
    effectiveStatus === 'syncing' ? 'status-dot warning spinning' :
    effectiveStatus === 'error' ? 'status-dot error' :
    effectiveStatus === 'success' ? 'status-dot success' :
    'status-dot idle'
  );

  // For idle state, compute primary/secondary from syncMeta
  const idleSecondaryQuick = $derived(formatRelativeTime(store.syncMeta.lastQuickSyncTime));
  const idleSecondaryFull = $derived(formatRelativeTime(store.syncMeta.lastFullSyncTime));

  const displayStatus = $derived.by(() => {
    if (effectiveStatus === 'syncing' && store.syncProgress) {
      const p = store.syncProgress;
      const typeStr = p.type === 'full' ? 'Full sync' : 'Quick sync';
      
      let primary = '';
      if (p.phase === 'saving') {
        primary = `Saving ${p.fetched} videos…`;
      } else {
        primary = `Fetching page ${p.page} (${p.fetched} videos)…`;
      }

      return {
        isError: false,
        primary,
        secondary: typeStr
      };
    }
    
    return {
      isError: effectiveStatus === 'error',
      primary: store.syncStatusPrimary,
      secondary: store.syncStatusSecondary
    };
  });
</script>

<div id="sync-overview" class="sync-info-compact" aria-live="polite">
  <span class="status-dot {dotClass}" aria-hidden="true"></span>
  <span class="sync-info-text" id="sync-info-content">
    {#if effectiveStatus === 'idle'}
      <span class="sync-primary-row"><strong>{store.syncMeta.cachedVideoCount ?? 0}</strong> videos cached</span>
      <span class="sync-secondary-row">
        <span class="sync-stat-item">Quick sync: <strong>{idleSecondaryQuick}</strong></span>
        <span class="sync-stat-divider">•</span>
        <span class="sync-stat-item">Full sync: <strong>{idleSecondaryFull}</strong></span>
      </span>
    {:else}
      <span class="sync-primary-row">
        {#if displayStatus.isError}<span class="sync-error-text">{displayStatus.primary}</span>
        {:else}{displayStatus.primary}{/if}
      </span>
      {#if displayStatus.secondary}
        <span class="sync-secondary-row"><span>{displayStatus.secondary}</span></span>
      {/if}
    {/if}
  </span>
</div>
