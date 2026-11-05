<script lang="ts">
  import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { extractPlaylistId, getPlaylistDisplayName } from '../formatters';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import EditIcon from '../icons/EditIcon.svelte';
  import { getPlusContext } from '../plus/flow';
  import PlusEditIcon from '../icons/PlusEditIcon.svelte';

  interface Props {
    store?: SettingsStore;
  }

  const props: Props = $props();
  const store = $derived(props.store ?? getSettingsContext());
  const plus = getPlusContext();
  const needsPlaylistAccess = $derived(store.settings.playlistId === DEFAULT_PLAYLIST_ID && plus?.canUsePlaylist === false);

  function getInitialPlaylistId(): string {
    const s = props.store ?? getSettingsContext();
    return s.settings.playlistId === DEFAULT_PLAYLIST_ID ? '' : s.settings.playlistId;
  }

  let localPlaylistId = $state(getInitialPlaylistId());
  let isEditing = $state(false);
  let draftPlaylistId = $state(getInitialPlaylistId());
  let inputRef = $state<HTMLInputElement | null>(null);
  let editButton = $state<HTMLButtonElement | null>(null);

  $effect(() => {
    // Keep local input in sync if store changes from storage (e.g. sync between tabs)
    const normalized =
      store.settings.playlistId === DEFAULT_PLAYLIST_ID ? '' : store.settings.playlistId;
    if (!isEditing && localPlaylistId !== normalized) {
      localPlaylistId = normalized;
      draftPlaylistId = normalized;
    }
  });

  async function applyPlaylistId(raw: string) {
    const extracted = extractPlaylistId(raw);
    const finalVal = extracted === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_ID : extracted;
    if (finalVal !== store.settings.playlistId && finalVal !== DEFAULT_PLAYLIST_ID && plus && !plus.canUsePlaylist) {
      plus.request({ key: 'playlistId', value: finalVal, previous: store.settings.playlistId });
      return false;
    }
    localPlaylistId = finalVal === DEFAULT_PLAYLIST_ID ? '' : finalVal;
    draftPlaylistId = localPlaylistId;

    if (store.settings.playlistId !== finalVal) {
      store.updateSetting('playlistId', finalVal);
      await store.save();
    }
    return true;
  }

  function startEditing() {
    if (!store.canEdit) return;
    // A saved custom source must remain editable so Free users can return to WL.
    if (needsPlaylistAccess && plus) {
      plus.request(undefined, 'playlistId');
      return;
    }
    draftPlaylistId = localPlaylistId;
    isEditing = true;
    queueMicrotask(() => {
      inputRef?.focus();
      inputRef?.select();
    });
  }

  function cancelEditing() {
    draftPlaylistId = localPlaylistId;
    isEditing = false;
    queueMicrotask(() => editButton?.focus());
  }

  async function saveEditing() {
    if (!isEditing) return true;
    const restoreFocus = document.activeElement === inputRef;
    const applied = await applyPlaylistId(draftPlaylistId);
    isEditing = false;
    if (applied && restoreFocus) queueMicrotask(() => editButton?.focus());
    return applied;
  }

  function handleBlur() {
    void saveEditing();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void saveEditing();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEditing();
    }
  }

  function handleCardClick() {
    if (!isEditing) {
      startEditing();
    }
  }

  function handleCardKeyDown(e: KeyboardEvent) {
    if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      startEditing();
    }
  }

  function handlePlaylistIdPaste(e: ClipboardEvent) {
    const pasted = e.clipboardData?.getData('text');
    if (pasted && /[?&]list=/i.test(pasted)) {
      e.preventDefault();
      void applyPlaylistId(pasted).then(() => {
        isEditing = false;
      });
    }
  }

  const currentTargetId = $derived(extractPlaylistId(localPlaylistId));
  const syncedTargetId = $derived(store.syncMeta.syncedPlaylistId);
  const isPlaylistChanged = $derived(currentTargetId !== syncedTargetId);
  const activePlaylistTitle = $derived(
    !isPlaylistChanged ? store.syncMeta.syncedPlaylistTitle : undefined
  );
  const playlistDisplayName = $derived(
    getPlaylistDisplayName(currentTargetId, activePlaylistTitle)
  );
  const playlistUrl = $derived(`https://www.youtube.com/playlist?list=${currentTargetId}`);

  async function handleQuickSync() {
    if (isEditing) {
      if (!await saveEditing()) return;
    } else {
      if (!await applyPlaylistId(localPlaylistId)) return;
    }
    store.triggerSync('MANUAL_SYNC');
  }

  async function handleFullSync() {
    if (isEditing) {
      if (!await saveEditing()) return;
    } else {
      if (!await applyPlaylistId(localPlaylistId)) return;
    }
    store.triggerSync('FULL_SYNC');
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Synchronization</h2>
  </div>
  <p class="section-intro">Paste a playlist URL or ID to sync and display.</p>

  <!-- Living Input Container / Card -->
  <div
    class="playlist-card {isEditing ? 'editing' : ''}"
    role="button"
    tabindex={store.canEdit && !isEditing ? 0 : -1}
    aria-disabled={!store.canEdit}
    onclick={handleCardClick}
    onkeydown={handleCardKeyDown}
    title={isEditing ? '' : 'Click to change playlist ID or URL'}
  >
    {#if !isEditing}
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
          class:playlist-edit-plus={needsPlaylistAccess}
          title={needsPlaylistAccess ? 'Edit playlist · Available with LaterFeed Plus' : 'Edit playlist'}
          aria-label="Edit playlist"
          onclick={(e) => {
            e.stopPropagation();
            startEditing();
          }}
        >
          {#if needsPlaylistAccess}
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
    <button
      id="sync-btn"
      class="btn btn-secondary sync-btn"
      title={isPlaylistChanged ? 'Full Sync is required when changing playlist' : 'Syncs the latest 20 videos (Shortcut: Alt + Shift + S)'}
      disabled={!store.canSync || store.isSyncing || isPlaylistChanged}
      onclick={handleQuickSync}
    >
      <QuickSyncIcon class="btn-icon {store.syncingType === 'quick' && store.isSyncing ? 'spinning' : ''}" />
      <span>Quick Sync</span>
    </button>

    <button
      id="full-sync-btn"
      class="btn {isPlaylistChanged ? 'btn-primary' : 'btn-secondary'} sync-btn"
      title="Deep syncs the entire playlist (up to {store.settings.maxVideos} videos)"
      disabled={!store.canSync || store.isSyncing}
      onclick={handleFullSync}
    >
      <FullSyncIcon class="btn-icon {store.syncingType === 'full' && store.isSyncing ? 'spinning' : ''}" />
      <span>Full Sync</span>
    </button>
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

