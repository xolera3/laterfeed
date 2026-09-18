<script lang="ts">
  import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';
  import { getSettingsContext, type SettingsStore } from '../stores/settings.svelte';
  import { extractPlaylistId, getPlaylistDisplayName } from '../formatters';
  import SyncStatusBar from './SyncStatusBar.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';
  import FullSyncIcon from '../icons/FullSyncIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';

  interface Props {
    store?: SettingsStore;
  }

  const props: Props = $props();
  const store = $derived(props.store ?? getSettingsContext());

  function getInitialPlaylistId(): string {
    const s = props.store ?? getSettingsContext();
    return s.settings.playlistId === DEFAULT_PLAYLIST_ID ? '' : s.settings.playlistId;
  }

  let localPlaylistId = $state(getInitialPlaylistId());

  $effect(() => {
    // Keep local input in sync if store changes from storage (e.g. sync between tabs)
    const normalized =
      store.settings.playlistId === DEFAULT_PLAYLIST_ID ? '' : store.settings.playlistId;
    if (localPlaylistId !== normalized && document.activeElement?.id !== 'playlist-id') {
      localPlaylistId = normalized;
    }
  });

  async function applyPlaylistId(raw: string) {
    const extracted = extractPlaylistId(raw);
    const finalVal = extracted === DEFAULT_PLAYLIST_ID ? DEFAULT_PLAYLIST_ID : extracted;
    localPlaylistId = finalVal === DEFAULT_PLAYLIST_ID ? '' : finalVal;

    if (store.settings.playlistId !== finalVal) {
      store.updateSetting('playlistId', finalVal);
      await store.save();
    }
  }

  function handlePlaylistIdChange() {
    void applyPlaylistId(localPlaylistId);
  }

  function handlePlaylistIdPaste(e: ClipboardEvent) {
    const pasted = e.clipboardData?.getData('text');
    if (pasted && /[?&]list=/i.test(pasted)) {
      e.preventDefault();
      void applyPlaylistId(pasted);
    }
  }

  const currentTargetId = $derived(extractPlaylistId(localPlaylistId));
  const playlistDisplayName = $derived(getPlaylistDisplayName(currentTargetId));
  const playlistUrl = $derived(`https://www.youtube.com/playlist?list=${currentTargetId}`);
  const syncedTargetId = $derived((store.syncMeta.syncedPlaylistId || '').trim() || DEFAULT_PLAYLIST_ID);
  const isPlaylistChanged = $derived(currentTargetId !== syncedTargetId);

  async function handleQuickSync() {
    await applyPlaylistId(localPlaylistId);
    store.triggerSync('MANUAL_SYNC');
  }

  async function handleFullSync() {
    await applyPlaylistId(localPlaylistId);
    store.triggerSync('FULL_SYNC');
  }
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Synchronization</h2>
  </div>
  <p class="section-intro">Paste a playlist URL or ID to populate your homepage feed.</p>

  <div class="playlist-input-container">
    <label for="playlist-id" class="playlist-prefix" title={playlistDisplayName}>
      {playlistDisplayName}
    </label>
    <span class="prefix-divider" aria-hidden="true"></span>
    <input
      type="text"
      id="playlist-id"
      placeholder={DEFAULT_PLAYLIST_ID}
      class="playlist-inline-input"
      autocomplete="off"
      spellcheck="false"
      title={localPlaylistId ? `Playlist ID: ${localPlaylistId}` : `Target playlist ID or YouTube URL (Default: ${DEFAULT_PLAYLIST_ID})`}
      bind:value={localPlaylistId}
      onchange={handlePlaylistIdChange}
      onpaste={handlePlaylistIdPaste}
      onkeydown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
    <a
      href={playlistUrl}
      target="_blank"
      rel="noopener noreferrer"
      class="playlist-link-btn"
      aria-label="Open playlist on YouTube"
      title="Open playlist on YouTube"
    >
      <ExternalLinkIcon size={13} />
    </a>
  </div>

  <SyncStatusBar store={store} {isPlaylistChanged} />

  <div class="sync-actions-row">
    <button
      id="sync-btn"
      class="btn btn-secondary sync-btn"
      title={isPlaylistChanged ? 'Full Sync is required when changing playlist' : 'Syncs the latest 20 videos (Shortcut: Alt + Shift + S)'}
      disabled={store.isSyncing || isPlaylistChanged}
      onclick={handleQuickSync}
    >
      <QuickSyncIcon class="btn-icon {store.syncingType === 'quick' && store.isSyncing ? 'spinning' : ''}" />
      <span>Quick Sync</span>
    </button>

    <button
      id="full-sync-btn"
      class="btn {isPlaylistChanged ? 'btn-primary' : 'btn-secondary'} sync-btn"
      title="Deep syncs the entire playlist (up to {store.settings.maxVideos} videos)"
      disabled={store.isSyncing}
      onclick={handleFullSync}
    >
      <FullSyncIcon class="btn-icon {store.syncingType === 'full' && store.isSyncing ? 'spinning' : ''}" />
      <span>Full Sync</span>
    </button>
  </div>
</section>

<style>
.playlist-input-container {
    display: flex;
    align-items: center;
    background-color: var(--input-bg);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    width: 100%;
    min-height: 38px;
    transition: border-color var(--transition-fast), background-color var(--transition-fast);
}

.playlist-input-container:hover {
    border-color: var(--border-hover);
}

.playlist-input-container:focus-within {
    border-color: var(--border-focus);
    background-color: var(--input-bg);
}

.playlist-input-container:hover .prefix-divider,
.playlist-input-container:focus-within .prefix-divider {
    background-color: var(--border-hover);
}

.playlist-prefix {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-light);
    padding: 0 8px 0 10px;
    user-select: none;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 300px;
    line-height: 1;
    flex-shrink: 0;
    transition: color var(--transition-fast);
}

.playlist-prefix:hover {
    color: var(--text-main);
}

.prefix-divider {
    width: 1px;
    height: 14px;
    background-color: var(--border-color);
    flex-shrink: 0;
    transition: background-color var(--transition-fast);
}

.playlist-inline-input {
    flex: 1;
    min-width: 80px;
    background: transparent;
    border: none;
    outline: none;
    color: var(--text-main);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    letter-spacing: -0.2px;
    padding: 8px 6px 8px 8px;
}

.playlist-inline-input::placeholder {
    color: var(--text-muted);
    opacity: 0.65;
    font-family: inherit;
}

.playlist-link-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    background: transparent;
    border: none;
    padding: 3px;
    margin-right: 6px;
    border-radius: var(--radius-sm);
    text-decoration: none;
    opacity: 0.55;
    flex-shrink: 0;
    transition: opacity var(--transition-fast), color var(--transition-fast);
}

.playlist-link-btn:hover {
    opacity: 1;
    color: var(--text-main);
}

.playlist-link-btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 1px;
    opacity: 1;
    color: var(--text-main);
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

@media (max-width: 600px) {
    .playlist-prefix {
        max-width: 195px;
        padding: 0 6px 0 8px;
    }

    .playlist-inline-input {
        font-size: 11.5px;
        padding: 8px 4px 8px 6px;
    }

    .sync-actions-row {
        gap: 8px;
    }

    .sync-btn {
        padding: 8px 10px;
        font-size: var(--text-xs);
    }
}
</style>

