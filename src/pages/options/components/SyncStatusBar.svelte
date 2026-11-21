<script lang="ts">
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { formatRelativeTime } from '../formatters';

  interface Props {
    store?: SettingsStore;
    isPlaylistChanged?: boolean;
  }

  const { store: propStore, isPlaylistChanged = false }: Props = $props();
  const store = $derived(propStore ?? getSettingsContext());

  const effectiveStatus = $derived.by(() => {
    if (store.isCancellingSync || store.syncProgress != null) return 'syncing';
    if (store.syncStatus === 'error') return 'error';
    if (store.syncStatus === 'success') return 'success';
    if (store.syncStatus === 'cancelled') return 'cancelled';
    if (store.syncStatus === 'syncing') return 'syncing';
    return 'idle';
  });

  const isTruncated = $derived(Boolean(store.syncMeta.isTruncated));

  const dotClass = $derived(
    effectiveStatus === 'syncing' ? 'status-dot warning spinning' :
    effectiveStatus === 'error' ? 'status-dot error' :
    effectiveStatus === 'success' ? 'status-dot success' :
    isPlaylistChanged || isTruncated ? 'status-dot warning' :
    'status-dot idle'
  );

  // For idle state, compute primary/secondary from syncMeta
  const idleSecondaryQuick = $derived(formatRelativeTime(store.syncMeta.lastQuickSyncTime));
  const idleSecondaryFull = $derived(formatRelativeTime(store.syncMeta.lastFullSyncTime));

  const displayStatus = $derived.by(() => {
    if (store.isCancellingSync) return { isError: false, primary: 'Cancelling sync…', secondary: '' };
    if (effectiveStatus === 'syncing' && store.syncProgress) {
      const p = store.syncProgress;
      const typeStr = p.type === 'full' ? 'Full sync' : 'Quick sync';
      
      const primary = p.phase === 'saving' ? `Saving ${p.fetched} videos…`
        : p.page === 0 ? 'Connecting to YouTube…' : `Fetching page ${p.page} (${p.fetched} videos)…`;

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
      {#if isPlaylistChanged}
        <span class="sync-primary-row">Playlist changed</span>
        <span class="sync-secondary-row">
          <span class="sync-stat-item">Run Full Sync to load videos</span>
        </span>
      {:else if isTruncated}
        <span
          class="sync-primary-row"
          title="YouTube stopped pagination early. Existing videos were merged and preserved."
        >
          Partial sync <span class="sync-subtext">(YouTube limited)</span>
        </span>
        <span class="sync-secondary-row">
          <span class="sync-stat-item"><strong>{store.syncMeta.cachedVideoCount}</strong> videos preserved</span>
          <span class="sync-stat-divider">•</span>
          <span class="sync-stat-item">Full sync: <strong>{idleSecondaryFull}</strong></span>
        </span>
      {:else}
        <span class="sync-primary-row"><strong>{store.syncMeta.cachedVideoCount}</strong> videos cached</span>
        <span class="sync-secondary-row">
          <span class="sync-stat-item">Quick sync: <strong>{idleSecondaryQuick}</strong></span>
          <span class="sync-stat-divider">•</span>
          <span class="sync-stat-item">Full sync: <strong>{idleSecondaryFull}</strong></span>
        </span>
      {/if}
    {:else}
      <span class="sync-primary-row">
        {#if displayStatus.isError}<span class="sync-error-text">{displayStatus.primary}</span>
        {:else}{displayStatus.primary}{/if}
      </span>
      <span class="sync-secondary-row">
        {#if displayStatus.secondary}<span>{displayStatus.secondary}</span>{/if}
      </span>
    {/if}
  </span>
</div>

<style>
.sync-info-compact {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 11px 14px;
    background-color: var(--bg-color);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    font-size: 13px;
    color: var(--text-muted);
}

.sync-info-compact .status-dot {
    margin-top: 5px;
}

.sync-info-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1;
    min-width: 0;
}

.sync-primary-row,
.sync-secondary-row {
    min-block-size: 1lh;
}

.sync-primary-row {
    font-size: 13px;
    font-weight: 400;
    color: var(--text-main);
    display: flex;
    align-items: center;
    gap: 6px;
    line-height: 1.35;
}

.sync-primary-row strong {
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--text-main);
}

.sync-subtext {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 400;
}

.sync-secondary-row {
    font-size: 12px;
    color: var(--text-muted);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    line-height: 1.35;
    word-wrap: break-word;
    word-break: break-word;
}

.sync-secondary-row strong {
    color: var(--text-main);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
}

.sync-stat-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}

.sync-stat-divider {
    color: var(--border-hover);
    font-size: 10px;
    user-select: none;
}

.status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
}

.status-dot.idle {
    background-color: var(--accent-blue);
}

.status-dot.success {
    background-color: var(--success-color);
}

.status-dot.warning {
    background-color: var(--warning-color);
}

.status-dot.error {
    background-color: var(--error-color);
}

.status-dot.spinning {
    animation: pulse-dot 1.2s ease-in-out infinite;
    background-color: var(--warning-color);
    will-change: transform, opacity;
}

@keyframes pulse-dot {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.4); opacity: 0.6; }
}

.sync-error-text {
    color: var(--error-color);
    font-weight: 500;
}
</style>
