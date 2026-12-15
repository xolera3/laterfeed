<script lang="ts">
  import { DEFAULT_PLAYLIST_ID, type SyncType } from '../../../shared/types';
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { extractPlaylistId, getPlaylistDisplayName } from '../formatters';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import PlaylistCardField from './PlaylistCardField.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';
  import { getPlusContext } from '../plus/flow';
  import { settingRequiresPlus } from '../../../shared/plusSettings';

  interface Props {
    store?: SettingsStore;
  }

  const props: Props = $props();
  const store = $derived(props.store ?? getSettingsContext());
  const plus = getPlusContext();
  const needsPlaylistAccess = $derived(store.settings.playlistId === DEFAULT_PLAYLIST_ID && plus?.hasAccess === false);
  const showPlaylistPlusMarker = $derived(needsPlaylistAccess && plus?.initialized === true);

  let editor = $state<'view' | 'edit' | 'saving'>('view');
  let playlistField = $state<PlaylistCardField | null>(null);

  const currentTargetId = $derived(store.settings.playlistId);
  const syncedTargetId = $derived(store.syncMeta.syncedPlaylistId);
  const isPlaylistChanged = $derived(currentTargetId !== syncedTargetId);
  const activePlaylistTitle = $derived(
    (!isPlaylistChanged ? store.syncMeta.syncedPlaylistTitle : undefined)
    ?? store.getKnownPlaylistTitle(currentTargetId)
  );
  const playlistDisplayName = $derived(
    getPlaylistDisplayName(currentTargetId, activePlaylistTitle)
  );

  const syncActions = [
    { type: 'quick', id: 'sync-btn', label: 'Quick Sync', Icon: QuickSyncIcon },
    { type: 'full', id: 'full-sync-btn', label: 'Full Sync', Icon: FullSyncIcon },
  ] as const;
  const cancelLabel = 'Cancel Sync';

  function savePlaylist(playlistId: string): Promise<void> {
    if (settingRequiresPlus('playlistId', playlistId) && plus && !plus.hasAccess) {
      plus.request();
      return Promise.resolve();
    }
    return store.savePlaylistId(playlistId);
  }

  async function handleSync(type: SyncType) {
    if (store.isSyncing) {
      if (store.syncingType === type && store.canCancelSync) await store.cancelSync();
    } else if (editor === 'edit') {
      const changed = playlistField?.hasPendingChange() ?? false;
      await playlistField?.commitPendingEdit();
      if (!changed && store.canSync && (type === 'full' || !isPlaylistChanged)) {
        store.triggerSync(type === 'full' ? 'FULL_SYNC' : 'MANUAL_SYNC');
      }
    } else if (editor === 'view' && store.canSync && (type === 'full' || !isPlaylistChanged)) {
      store.triggerSync(type === 'full' ? 'FULL_SYNC' : 'MANUAL_SYNC');
    }
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Synchronization</h2>
  </div>
  <p class="section-intro">Paste a playlist URL or ID to sync and display.</p>

  <PlaylistCardField
    bind:this={playlistField}
    playlistId={currentTargetId}
    displayName={playlistDisplayName}
    inputId="playlist-id"
    inputAriaLabel="Playlist ID or URL"
    inputPlaceholder={DEFAULT_PLAYLIST_ID}
    disabled={!store.canEdit}
    editBlocked={needsPlaylistAccess}
    showPlusMarker={showPlaylistPlusMarker}
    clearDraftWhenValue={DEFAULT_PLAYLIST_ID}
    picker={plus?.hasAccess === false ? undefined : {
      mode: 'source',
      playlists: store.userPlaylists,
      status: store.userPlaylistsStatus,
      error: store.userPlaylistsError,
      canRefresh: store.selectedAccountIsActive,
      onOpen: () => { void store.loadUserPlaylists(); },
      onRefresh: () => { void store.loadUserPlaylists({ force: true }); },
    }}
    extractId={extractPlaylistId}
    onEditorChange={(next) => { editor = next; }}
    onBlockedEdit={() => plus?.request()}
    onSave={savePlaylist}
  />

  {#if !store.selectedAccountIsActive}
    <p class="section-intro">Open this account on YouTube to sync its playlist.</p>
  {:else}
    <SyncStatusBar store={store} {isPlaylistChanged} />
  {/if}

  <div class="sync-actions-row">
    {#each syncActions as { type, id, label, Icon } (type)}
      {@const active = store.syncingType === type}
      {@const canCancel = active && store.canCancelSync}
      {@const idleTitle = type === 'full' ? `Syncs the playlist (up to ${store.settings.maxVideos} videos)`
        : isPlaylistChanged ? 'Full Sync is required after changing playlists' : 'Syncs the latest 20 videos (Shortcut: Alt + Shift + S)'}
      <button
        {id}
        type="button"
        class="btn {type === 'full' && isPlaylistChanged && !store.isSyncing ? 'btn-primary' : 'btn-secondary'} sync-btn"
        class:can-cancel={canCancel}
        aria-label={canCancel ? cancelLabel : label}
        title={canCancel ? cancelLabel : active ? undefined : idleTitle}
        disabled={!active && (!store.canSync || store.isSyncing || editor === 'saving' || (type === 'quick' && isPlaylistChanged))}
        aria-disabled={active && !canCancel}
        onpointerdown={(event) => {
          // The click handles an open draft. Blur would save first and could turn this click into Cancel Sync.
          if (editor === 'edit' && event.button === 0) event.preventDefault();
        }}
        onclick={() => { void handleSync(type); }}
      >
        <span class="sync-button-content sync-label" aria-hidden="true">
          <Icon class="btn-icon {active ? 'spinning' : ''}" />
          {label}
        </span>
        <span class="sync-button-content cancel-label" aria-hidden="true">
          <svg class="btn-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <rect x="4" y="4" width="8" height="8" rx="1" />
          </svg>
          {cancelLabel}
        </span>
      </button>
    {/each}
  </div>
</section>

<style>
.sync-actions-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    width: 100%;
}

.sync-btn {
    display: grid;
    justify-content: center;
    padding: 8px 12px;
    font-size: var(--text-sm);
    font-weight: 500;
}

/* Both labels occupy the same grid cell so changing visibility preserves its size. */
.sync-button-content {
    grid-area: 1 / 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: inherit;
}

.sync-label {
    visibility: var(--sync-label-visibility, visible);
}

.cancel-label {
    visibility: var(--cancel-label-visibility, hidden);
}

.sync-btn.can-cancel:is(:hover, :focus-visible) {
    --sync-label-visibility: hidden;
    --cancel-label-visibility: visible;
}

@media (hover: none) {
    .sync-btn.can-cancel {
        --sync-label-visibility: hidden;
        --cancel-label-visibility: visible;
    }
}

.sync-btn[aria-disabled='true'] {
    cursor: wait;
}

:global(:where(html.is-compact)) .sync-actions-row {
    gap: 8px;
}

:global(:where(html.is-compact)) .sync-btn {
    padding: 8px 10px;
    font-size: var(--text-xs);
}
</style>
