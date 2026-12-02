<script lang="ts">
  import { DEFAULT_PLAYLIST_ID, type SyncType } from '../../../shared/types';
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { extractPlaylistId, getPlaylistDisplayName } from '../formatters';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import EditIcon from '../icons/EditIcon.svelte';
  import { getPlusContext } from '../plus/flow';
  import PlusEditIcon from '../icons/PlusEditIcon.svelte';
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
  let draftPlaylistId = $state('');
  let inputRef = $state<HTMLInputElement | null>(null);
  let editButton = $state<HTMLButtonElement | null>(null);

  function startEditing() {
    if (!store.canEdit || editor !== 'view') return;
    // A saved custom source must remain editable so Free users can return to WL.
    if (needsPlaylistAccess && plus) {
      plus.request();
      return;
    }
    draftPlaylistId = currentTargetId === DEFAULT_PLAYLIST_ID ? '' : currentTargetId;
    editor = 'edit';
    queueMicrotask(() => {
      inputRef?.focus();
      inputRef?.select();
    });
  }

  function cancelEditing() {
    editor = 'view';
    queueMicrotask(() => editButton?.focus());
  }

  async function saveEditing(raw = draftPlaylistId) {
    if (editor !== 'edit') return;
    const restoreFocus = document.activeElement === inputRef;
    const previous = store.settings.playlistId;
    const playlistId = extractPlaylistId(raw);
    editor = 'saving';
    try {
      if (playlistId !== previous) {
        if (settingRequiresPlus('playlistId', playlistId) && plus && !plus.hasAccess) {
          plus.request();
          return;
        }
        await store.savePlaylistId(playlistId);
      }
    } finally {
      editor = 'view';
      if (restoreFocus) queueMicrotask(() => editButton?.focus());
    }
  }

  function handleBlur() {
    void saveEditing();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void saveEditing();
    } else if (e.key === 'Escape' && editor === 'edit') {
      e.preventDefault();
      cancelEditing();
    }
  }

  function handleCardKeyDown(e: KeyboardEvent) {
    if (editor === 'view' && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      startEditing();
    }
  }

  function handlePlaylistIdPaste(e: ClipboardEvent) {
    const pasted = e.clipboardData?.getData('text');
    if (pasted && /[?&]list=/i.test(pasted)) {
      e.preventDefault();
      void saveEditing(pasted);
    }
  }

  const currentTargetId = $derived(store.settings.playlistId);
  const syncedTargetId = $derived(store.syncMeta.syncedPlaylistId);
  const isPlaylistChanged = $derived(currentTargetId !== syncedTargetId);
  const activePlaylistTitle = $derived(
    !isPlaylistChanged ? store.syncMeta.syncedPlaylistTitle : undefined
  );
  const playlistDisplayName = $derived(
    getPlaylistDisplayName(currentTargetId, activePlaylistTitle)
  );
  const playlistUrl = $derived(`https://www.youtube.com/playlist?list=${encodeURIComponent(currentTargetId)}`);

  const syncActions = [
    { type: 'quick', id: 'sync-btn', label: 'Quick Sync', Icon: QuickSyncIcon },
    { type: 'full', id: 'full-sync-btn', label: 'Full Sync', Icon: FullSyncIcon },
  ] as const;
  const cancelLabel = 'Cancel Sync';

  async function handleSync(type: SyncType) {
    if (store.isSyncing) {
      if (store.syncingType === type && store.canCancelSync) await store.cancelSync();
    } else if (editor === 'edit') {
      const changed = extractPlaylistId(draftPlaylistId) !== currentTargetId;
      await saveEditing();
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

  <!-- Living Input Container / Card -->
  <div
    class="playlist-card {editor !== 'view' ? 'editing' : ''}"
    role="button"
    tabindex={store.canEdit && editor === 'view' ? 0 : -1}
    aria-disabled={!store.canEdit}
    onclick={startEditing}
    onkeydown={handleCardKeyDown}
    title={editor !== 'view' ? '' : 'Click to change playlist ID or URL'}
  >
    {#if editor === 'view'}
      <div class="playlist-meta">
        <span class="playlist-title" title={playlistDisplayName}>
          {playlistDisplayName}
        </span>
        <span class="playlist-separator" aria-hidden="true">|</span>
        <span class="playlist-id" title={`Playlist ID: ${currentTargetId}`}>
          {currentTargetId}
        </span>
      </div>

      <div class="playlist-actions">
        <a
          href={playlistUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="ghost-icon-btn"
          title="Open playlist on YouTube"
          aria-label="Open playlist on YouTube"
          onclick={(e) => e.stopPropagation()}
        >
          <ExternalLinkIcon size={14} />
        </a>
        <button
          bind:this={editButton}
          type="button"
          class="ghost-icon-btn"
          class:playlist-edit-plus={showPlaylistPlusMarker}
          title={showPlaylistPlusMarker ? 'Edit playlist · Available with LaterFeed Plus' : 'Edit playlist'}
          aria-label="Edit playlist"
          onclick={(e) => {
            e.stopPropagation();
            startEditing();
          }}
        >
          {#if showPlaylistPlusMarker}
            <PlusEditIcon />
          {:else}
            <EditIcon size={14} />
          {/if}
        </button>
      </div>
    {:else}
      <input
        bind:this={inputRef}
        type="text"
        id="playlist-id"
        aria-label="Playlist ID or URL"
        placeholder={DEFAULT_PLAYLIST_ID}
        class="playlist-inline-input"
        autocomplete="off"
        spellcheck="false"
        readonly={editor === 'saving'}
        bind:value={draftPlaylistId}
        onblur={handleBlur}
        onkeydown={handleKeyDown}
        onpaste={handlePlaylistIdPaste}
      />
    {/if}
  </div>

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
.playlist-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    height: 42px;
    padding: 0 8px 0 14px;
    background-color: var(--input-bg);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    cursor: pointer;
    transition: border-color var(--transition-fast), background-color var(--transition-fast);
}

.playlist-card:hover {
    border-color: var(--border-hover);
}

.playlist-card:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 1px;
}

.playlist-card.editing {
    border-color: var(--border-focus);
    cursor: text;
}

.playlist-meta {
    display: flex;
    align-items: baseline;
    min-width: 0;
    flex: 1;
    user-select: none;
}

.playlist-title {
    font-size: var(--text-md); /* 14px */
    font-weight: 500;
    color: var(--text-main);
    line-height: 1.4;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 0 0 auto;
    max-width: 60%;
}

.playlist-separator {
    color: var(--text-muted);
    opacity: 0.75;
    font-size: var(--text-sm); /* 13px */
    font-weight: 300;
    margin: 0 10px;
    user-select: none;
    flex-shrink: 0;
}

.playlist-id {
    font-size: var(--text-sm); /* 13px */
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    line-height: 1.4;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 0 1 auto;
}

.playlist-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
    margin-left: 8px;
}

.ghost-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    cursor: pointer;
    text-decoration: none;
    padding: 0;
    transition:
        color var(--transition-fast),
        border-color var(--transition-fast),
        background-color var(--transition-fast);
}

.ghost-icon-btn:hover {
    color: var(--text-main);
    border-color: var(--border-color);
    background-color: rgba(255, 255, 255, 0.04);
}

.playlist-edit-plus {
    width: auto;
    min-width: 28px;
    padding-inline: 3px;
}

.ghost-icon-btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 1px;
    color: var(--text-main);
}

.ghost-icon-btn :global(svg) {
    transition: transform var(--transition-smooth);
}

a.ghost-icon-btn:hover :global(svg) {
    transform: translate(1px, -1px);
}

.playlist-inline-input {
    width: 100%;
    height: 100%;
    background: transparent;
    border: none;
    outline: none;
    font-family: inherit;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    color: var(--text-main);
    padding: 0;
}

.playlist-inline-input::placeholder {
    color: var(--text-muted);
    opacity: 0.5;
}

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

:global(:where(html.is-compact)) .playlist-card {
    height: 40px;
    padding: 0 6px 0 12px;
}

:global(:where(html.is-compact)) .playlist-separator {
    margin: 0 8px;
}

:global(:where(html.is-compact)) .sync-actions-row {
    gap: 8px;
}

:global(:where(html.is-compact)) .sync-btn {
    padding: 8px 10px;
    font-size: var(--text-xs);
}
</style>

