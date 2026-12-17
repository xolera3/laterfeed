<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';
  import { canMoveBetweenPlaylists, isSystemLikedPlaylist } from '../../../shared/schemas';
  import { DEFAULT_PLAYLIST_ID, type UserPlaylist } from '../../../shared/types';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import PlaylistIcon from '../icons/PlaylistIcon.svelte';
  import QuickSyncIcon from '../icons/QuickSyncIcon.svelte';

  export interface PlaylistPickerConstraint {
    disabled: boolean;
    reason?: string;
    shortReason?: string;
  }

  interface Props {
    mode: 'source' | 'destination';
    selectedPlaylistId: string;
    sourcePlaylistId?: string;
    playlists: UserPlaylist[];
    status: 'idle' | 'loading' | 'loaded' | 'error';
    error?: string | null;
    canRefresh?: boolean;
    onSelect: (playlist: UserPlaylist) => void;
    onRefresh: () => void;
    onEscape?: () => void;
    onNavigateOutTop?: () => void;
  }

  const {
    mode,
    selectedPlaylistId,
    sourcePlaylistId,
    playlists,
    status,
    error = null,
    canRefresh = true,
    onSelect,
    onRefresh,
    onEscape,
    onNavigateOutTop,
  }: Props = $props();

  let listRef = $state<HTMLDivElement | null>(null);
  const failedThumbnails = new SvelteSet<string>();

  function getConstraint(playlist: UserPlaylist): PlaylistPickerConstraint {
    if (playlist.kind === 'mix') {
      return { disabled: true, shortReason: 'Mix', reason: 'YouTube Mixes cannot be used' };
    }
    if (playlist.kind === 'shorts') {
      return { disabled: true, shortReason: 'Shorts', reason: 'Saved Shorts playlists are not supported' };
    }
    if (mode === 'destination') {
      if (isSystemLikedPlaylist(playlist.id)) {
        return { disabled: true, shortReason: 'Read-only', reason: 'Liked playlists cannot be used as a destination' };
      }
      if (sourcePlaylistId && !canMoveBetweenPlaylists(sourcePlaylistId, playlist.id)) {
        return { disabled: true, shortReason: 'Current source', reason: 'Already selected as your synced playlist' };
      }
    }
    return { disabled: false };
  }

  function getIconVariant(playlist: UserPlaylist): 'playlist' | 'watch-later' | 'liked' | 'course' | 'podcast' | 'mix' {
    if (playlist.id === DEFAULT_PLAYLIST_ID) return 'watch-later';
    if (isSystemLikedPlaylist(playlist.id)) return 'liked';
    if (playlist.kind === 'course') return 'course';
    if (playlist.kind === 'podcast') return 'podcast';
    if (playlist.kind === 'mix') return 'mix';
    return 'playlist';
  }

  function formatMeta(playlist: UserPlaylist): string {
    const parts: string[] = [];
    if (playlist.videoCountText) parts.push(playlist.videoCountText);
    if (playlist.subtitle) parts.push(playlist.subtitle);
    return parts.join(' · ');
  }

  function getFocusableOptions(): HTMLButtonElement[] {
    if (!listRef) return [];
    return Array.from(listRef.querySelectorAll<HTMLButtonElement>('button.picker-item:not([aria-disabled="true"])'));
  }

  export function focusFirstOption(): boolean {
    const first = getFocusableOptions()[0];
    if (!first) return false;
    first.focus();
    return true;
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onEscape?.();
      return;
    }

    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const options = getFocusableOptions();
    if (options.length === 0) return;

    const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIndex === -1) return;

    e.preventDefault();
    if (e.key === 'ArrowDown') {
      const next = options[currentIndex + 1];
      if (next) next.focus();
    } else if (currentIndex === 0) {
      onNavigateOutTop?.();
    } else {
      options[currentIndex - 1]?.focus();
    }
  }

  function handleMouseDown(e: MouseEvent) {
    // Allow native scrollbar dragging inside the scrollable playlist list.
    if (e.target === listRef && listRef && (e.offsetX >= listRef.clientWidth || e.offsetY >= listRef.clientHeight)) {
      return;
    }
    // Keep focus on the input for mouse clicks inside the picker so Refresh, disabled rows,
    // or transient error buttons never trigger focus-outside closing.
    e.preventDefault();
  }

  function handleRefreshClick() {
    if (status === 'loading') return;
    onRefresh();
  }

  function handleRetryClick() {
    if (status === 'loading') return;
    onNavigateOutTop?.();
    onRefresh();
  }

  const isLoading = $derived(status === 'loading' || status === 'idle');
  const skeletonRows = [0, 1, 2, 3];
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="playlist-picker"
  onmousedown={handleMouseDown}
  onkeydown={handleKeyDown}
>
  <div class="picker-header">
    <span class="picker-heading">Your YouTube playlists</span>
    {#if canRefresh && !(status === 'error' && playlists.length === 0)}
      <button
        type="button"
        class="picker-refresh-btn"
        title="Refresh playlists"
        aria-label="Refresh playlists"
        aria-disabled={status === 'loading'}
        onclick={handleRefreshClick}
      >
        <QuickSyncIcon size={13} class={status === 'loading' ? 'spinning' : ''} />
      </button>
    {/if}
  </div>

  {#if isLoading && playlists.length === 0}
    <div class="picker-list" aria-busy="true" aria-label="Loading playlists">
      {#each skeletonRows as row (row)}
        <div class="picker-skeleton-row" aria-hidden="true">
          <div class="picker-thumb picker-skeleton-block"></div>
          <div class="picker-compact-icon picker-skeleton-icon"></div>
          <div class="picker-skeleton-lines">
            <div class="picker-skeleton-title"></div>
            <div class="picker-skeleton-meta"></div>
          </div>
        </div>
      {/each}
    </div>
  {:else if status === 'error' && playlists.length === 0}
    <div class="picker-message" role="status">
      <p class="picker-message-text">{error ?? 'Could not load playlists from YouTube.'}</p>
      {#if canRefresh}
        <button type="button" class="picker-retry-btn" onclick={handleRetryClick}>Try again</button>
      {/if}
    </div>
  {:else if playlists.length === 0}
    <div class="picker-message" role="status">
      <p class="picker-message-text">No playlists found on this account.</p>
    </div>
  {:else}
    <div
      bind:this={listRef}
      class="picker-list"
      role="listbox"
      aria-label="Your YouTube playlists"
    >
      {#each playlists as playlist (playlist.id)}
        {@const constraint = getConstraint(playlist)}
        {@const selected = selectedPlaylistId !== '' && playlist.id === selectedPlaylistId}
        {@const meta = formatMeta(playlist)}
        {@const showThumbImg = Boolean(playlist.thumbnailUrl) && !failedThumbnails.has(playlist.id)}
        {@const iconVariant = getIconVariant(playlist)}
        <button
          type="button"
          role="option"
          class="picker-item"
          class:is-selected={selected}
          class:is-disabled={constraint.disabled}
          aria-selected={selected}
          aria-disabled={constraint.disabled}
          tabindex={constraint.disabled ? -1 : 0}
          title={constraint.disabled ? constraint.reason : playlist.title}
          onclick={() => {
            if (!constraint.disabled) onSelect(playlist);
          }}
        >
          <span class="picker-thumb" aria-hidden="true">
            {#if showThumbImg}
              <img
                src={playlist.thumbnailUrl}
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
                onerror={() => { failedThumbnails.add(playlist.id); }}
              />
            {:else}
              <PlaylistIcon variant={iconVariant} size={16} />
            {/if}
          </span>

          <span class="picker-compact-icon" aria-hidden="true">
            <PlaylistIcon variant={iconVariant} size={15} />
          </span>

          <span class="picker-item-body">
            <span class="picker-item-title">{playlist.title}</span>
            {#if meta || constraint.shortReason}
              <span class="picker-item-meta">
                {#if constraint.shortReason}
                  <span class="picker-compact-reason">{meta ? `${constraint.shortReason} · ` : constraint.shortReason}</span>
                {/if}{meta}
              </span>
            {/if}
          </span>

          {#if selected}
            <span class="picker-selected-mark" aria-hidden="true">
              <CheckIcon size={15} />
            </span>
          {:else if constraint.shortReason}
            <span class="picker-reason-label">{constraint.shortReason}</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
.playlist-picker {
    margin-top: 6px;
    background-color: var(--input-bg);
    border: 1px solid var(--border-hover);
    border-radius: var(--radius-md);
    overflow: hidden;
    animation: picker-enter 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes picker-enter {
    from {
        opacity: 0;
        transform: translateY(-4px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

.picker-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px 6px 12px;
    border-bottom: 1px solid var(--border-color);
    background-color: var(--card-bg);
}

.picker-heading {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-muted);
    line-height: 1.3;
    user-select: none;
}

.picker-refresh-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    cursor: pointer;
    transition:
        color var(--transition-fast),
        border-color var(--transition-fast),
        background-color var(--transition-fast);
}

.picker-refresh-btn:hover:not([aria-disabled='true']) {
    color: var(--text-main);
    border-color: var(--border-color);
    background-color: rgba(255, 255, 255, 0.04);
}

.picker-refresh-btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 1px;
    color: var(--text-main);
}

.picker-refresh-btn[aria-disabled='true'] {
    cursor: wait;
    opacity: 0.65;
}

.picker-refresh-btn :global(.spinning) {
    animation: btn-spin 1s linear infinite;
}

.picker-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 300px;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 4px;
}

.picker-item {
    display: flex;
    align-items: center;
    gap: 11px;
    width: 100%;
    padding: 6px 8px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-main);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color var(--transition-fast), border-color var(--transition-fast);
}

.picker-item:hover:not(.is-disabled) {
    background-color: rgba(255, 255, 255, 0.06);
}

.picker-item:focus-visible {
    outline: 1.5px solid var(--border-focus);
    outline-offset: -1px;
    background-color: rgba(255, 255, 255, 0.06);
}

.picker-item.is-selected {
    background-color: rgba(var(--accent-blue-rgb), 0.14);
}

.picker-item.is-selected:hover:not(.is-disabled) {
    background-color: rgba(var(--accent-blue-rgb), 0.2);
}

.picker-item.is-disabled {
    opacity: 0.42;
    cursor: not-allowed;
}

.picker-thumb {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 64px;
    height: 36px;
    flex-shrink: 0;
    border-radius: var(--radius-sm);
    overflow: hidden;
    background-color: var(--card-bg);
    border: 1px solid rgba(255, 255, 255, 0.07);
    color: var(--text-muted);
}

.picker-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.picker-item.is-disabled .picker-thumb img {
    filter: grayscale(0.5);
}

.picker-compact-icon {
    display: none;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--text-muted);
}

.picker-item.is-selected .picker-compact-icon {
    color: var(--accent-blue);
}

.picker-item-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
}

.picker-item-title {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-main);
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.picker-item-meta {
    font-size: 12px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.picker-compact-reason {
    display: none;
}

.picker-reason-label {
    font-size: 11.5px;
    color: var(--text-muted);
    white-space: nowrap;
    flex-shrink: 0;
    padding-left: 4px;
}

.picker-selected-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--accent-blue);
    flex-shrink: 0;
}

.picker-message {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px;
}

.picker-message-text {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
    line-height: 1.4;
}

.picker-retry-btn {
    flex-shrink: 0;
    padding: 4px 10px;
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-light);
    background-color: var(--card-bg);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: border-color var(--transition-fast), color var(--transition-fast);
}

.picker-retry-btn:hover {
    color: var(--text-main);
    border-color: var(--border-hover);
}

.picker-retry-btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 1px;
}

.picker-skeleton-row {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 6px 8px;
}

.picker-skeleton-block,
.picker-skeleton-icon,
.picker-skeleton-title,
.picker-skeleton-meta {
    background-color: rgba(255, 255, 255, 0.06);
    border-radius: var(--radius-sm);
    animation: picker-pulse 1.4s ease-in-out infinite;
}

.picker-skeleton-icon {
    width: 16px;
    height: 16px;
}

.picker-skeleton-lines {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1;
    min-width: 0;
}

.picker-skeleton-title {
    height: 12px;
    width: 58%;
}

.picker-skeleton-meta {
    height: 10px;
    width: 36%;
    opacity: 0.7;
}

@keyframes picker-pulse {
    0%, 100% { opacity: 0.45; }
    50% { opacity: 0.85; }
}

:global(:where(html.is-compact)) .picker-list {
    max-height: 232px;
}

:global(:where(html.is-compact)) .picker-item {
    gap: 9px;
    padding: 7px 8px;
}

:global(:where(html.is-compact)) .picker-thumb {
    display: none;
}

:global(:where(html.is-compact)) .picker-compact-icon {
    display: inline-flex;
}

:global(:where(html.is-compact)) .picker-reason-label {
    display: none;
}

:global(:where(html.is-compact)) .picker-compact-reason {
    display: inline;
}

:global(:where(html.is-compact)) .picker-skeleton-row {
    gap: 9px;
    padding: 8px;
}

@media (prefers-reduced-motion: reduce) {
    .playlist-picker,
    .picker-refresh-btn :global(.spinning),
    .picker-skeleton-block,
    .picker-skeleton-icon,
    .picker-skeleton-title,
    .picker-skeleton-meta {
        animation: none;
    }
}
</style>
