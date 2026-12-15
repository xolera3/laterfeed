<script lang="ts">
  import type { UserPlaylist } from '../../../shared/types';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import EditIcon from '../icons/EditIcon.svelte';
  import PlusEditIcon from '../icons/PlusEditIcon.svelte';
  import PlaylistPicker from './PlaylistPicker.svelte';

  export interface PlaylistPickerProps {
    mode: 'source' | 'destination';
    sourcePlaylistId?: string;
    playlists: UserPlaylist[];
    status: 'idle' | 'loading' | 'loaded' | 'error';
    error?: string | null;
    canRefresh?: boolean;
    onOpen: () => void;
    onRefresh: () => void;
  }

  interface Props {
    playlistId: string;
    displayName?: string;
    inputId: string;
    inputAriaLabel?: string;
    inputPlaceholder?: string;
    emptyLabel?: string;
    cardTitle?: string;
    editTitle?: string;
    disabled?: boolean;
    editBlocked?: boolean;
    showPlusMarker?: boolean;
    clearDraftWhenValue?: string;
    picker?: PlaylistPickerProps;
    extractId: (raw?: string) => string;
    onBlockedEdit?: () => void;
    onEditorChange?: (state: 'view' | 'edit' | 'saving') => void;
    onSave: (nextId: string) => Promise<void> | void;
  }

  const {
    playlistId,
    displayName = '',
    inputId,
    inputAriaLabel = 'Playlist ID or URL',
    inputPlaceholder = 'Playlist URL or ID',
    emptyLabel = 'Not configured',
    cardTitle = 'Click to change playlist ID or URL',
    editTitle = 'Edit playlist',
    disabled = false,
    editBlocked = false,
    showPlusMarker = false,
    clearDraftWhenValue,
    picker,
    extractId,
    onBlockedEdit,
    onEditorChange,
    onSave,
  }: Props = $props();

  let editor = $state<'view' | 'edit' | 'saving'>('view');
  let draftPlaylistId = $state('');
  let fieldRef = $state<HTMLDivElement | null>(null);
  let inputRef = $state<HTMLInputElement | null>(null);
  let editButton = $state<HTMLButtonElement | null>(null);
  let pickerRef = $state<PlaylistPicker | null>(null);

  function setEditor(next: 'view' | 'edit' | 'saving') {
    editor = next;
    onEditorChange?.(next);
  }

  const playlistUrl = $derived(
    playlistId ? `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}` : ''
  );

  export function hasPendingChange(): boolean {
    return editor === 'edit' && extractId(draftPlaylistId) !== playlistId;
  }

  export async function commitPendingEdit(raw = draftPlaylistId): Promise<void> {
    if (editor !== 'edit') return;
    const activeElement = document.activeElement;
    const restoreFocus = activeElement === inputRef
      || (activeElement instanceof Node && Boolean(fieldRef?.contains(activeElement)));
    const nextId = extractId(raw);
    setEditor('saving');
    try {
      if (nextId !== playlistId) {
        await onSave(nextId);
      }
    } finally {
      setEditor('view');
      if (restoreFocus) queueMicrotask(() => editButton?.focus());
    }
  }

  function startEditing() {
    if (disabled || editor !== 'view') return;
    if (editBlocked) {
      onBlockedEdit?.();
      return;
    }
    draftPlaylistId = clearDraftWhenValue !== undefined && playlistId === clearDraftWhenValue ? '' : playlistId;
    setEditor('edit');
    picker?.onOpen();
    queueMicrotask(() => {
      inputRef?.focus();
      inputRef?.select();
    });
  }

  function cancelEditing() {
    setEditor('view');
    queueMicrotask(() => editButton?.focus());
  }

  function isFocusInsideField(target: EventTarget | null): boolean {
    return target instanceof Node && Boolean(fieldRef?.contains(target));
  }

  function handleBlur(e: FocusEvent) {
    if (isFocusInsideField(e.relatedTarget)) return;
    void commitPendingEdit();
  }

  function handleFieldFocusOut(e: FocusEvent) {
    if (editor !== 'edit' || e.target === inputRef) return;
    if (isFocusInsideField(e.relatedTarget)) return;
    void commitPendingEdit();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commitPendingEdit();
    } else if (e.key === 'Escape' && editor === 'edit') {
      e.preventDefault();
      cancelEditing();
    } else if (e.key === 'ArrowDown' && editor === 'edit' && picker) {
      if (pickerRef?.focusFirstOption()) {
        e.preventDefault();
      }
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
      void commitPendingEdit(pasted);
    }
  }
</script>

<div
  bind:this={fieldRef}
  class="playlist-field"
  onfocusout={handleFieldFocusOut}
>
  <div
    class="playlist-card {editor !== 'view' ? 'editing' : ''}"
    role="button"
    tabindex={!disabled && editor === 'view' ? 0 : -1}
    aria-disabled={disabled}
    aria-expanded={picker ? editor === 'edit' : undefined}
    onclick={startEditing}
    onkeydown={handleCardKeyDown}
    title={editor !== 'view' ? '' : cardTitle}
  >
    {#if editor === 'view'}
      <div class="playlist-meta">
        {#if playlistId}
          <span class="playlist-title" title={displayName}>
            {displayName}
          </span>
          <span class="playlist-separator" aria-hidden="true">|</span>
          <span class="playlist-id" title={`Playlist ID: ${playlistId}`}>
            {playlistId}
          </span>
        {:else}
          <span class="playlist-empty">{emptyLabel}</span>
        {/if}
      </div>

      <div class="playlist-actions">
        {#if playlistId}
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
        {/if}
        <button
          bind:this={editButton}
          type="button"
          class="ghost-icon-btn"
          class:playlist-edit-plus={showPlusMarker}
          title={showPlusMarker ? `${editTitle} · Available with LaterFeed Plus` : editTitle}
          aria-label={editTitle}
          onclick={(e) => {
            e.stopPropagation();
            startEditing();
          }}
        >
          {#if showPlusMarker}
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
        id={inputId}
        aria-label={inputAriaLabel}
        placeholder={inputPlaceholder}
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

  {#if editor === 'edit' && picker}
    <PlaylistPicker
      bind:this={pickerRef}
      mode={picker.mode}
      selectedPlaylistId={playlistId}
      sourcePlaylistId={picker.sourcePlaylistId}
      playlists={picker.playlists}
      status={picker.status}
      error={picker.error}
      canRefresh={picker.canRefresh}
      onSelect={(playlist) => { void commitPendingEdit(playlist.id); }}
      onRefresh={picker.onRefresh}
      onEscape={cancelEditing}
      onNavigateOutTop={() => { inputRef?.focus(); }}
    />
  {/if}
</div>

<style>
.playlist-field {
    width: 100%;
    min-width: 0;
}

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
    font-size: var(--text-md);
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
    font-size: var(--text-sm);
    font-weight: 300;
    margin: 0 10px;
    user-select: none;
    flex-shrink: 0;
}

.playlist-id,
.playlist-empty {
    font-size: var(--text-sm);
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

:global(:where(html.is-compact)) .playlist-card {
    height: 40px;
    padding: 0 6px 0 12px;
}

:global(:where(html.is-compact)) .playlist-separator {
    margin: 0 8px;
}
</style>
