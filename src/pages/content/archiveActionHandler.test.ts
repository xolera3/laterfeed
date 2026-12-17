import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createArchiveActionHandler, type ArchiveActionHandler } from './archiveActionHandler';
import { FeedSessionManager } from './FeedSessionManager';
import type { ModifyContext } from './feedModifier';
import { DEFAULT_SETTINGS, type YtWindow } from '../../shared/types';
import {
  MOVE_PLAYLIST_VIDEO_EVENT,
  MOVE_PLAYLIST_VIDEO_RESULT_EVENT,
  emit,
} from '../../shared/bridge';
import {
  MOVED_TO_ARCHIVE_LABEL,
  MOVE_MENU_TARGET_ID_PREFIX,
  MOVE_TO_ARCHIVE_LABEL,
} from '../../adapters/youtube/archiveAction';

function buildLockupCard(videoId: string): { lockup: HTMLElement; toggleHost: HTMLElement; getButton: () => HTMLButtonElement } {
  const lockup = document.createElement('yt-lockup-view-model');
  const actions = document.createElement('yt-thumbnail-hover-overlay-toggle-actions-view-model');
  const toggleHost = document.createElement('toggle-button-view-model');

  const mountButton = (isMoved: boolean): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', isMoved ? MOVED_TO_ARCHIVE_LABEL : MOVE_TO_ARCHIVE_LABEL);
    button.setAttribute('aria-pressed', String(isMoved));
    // Simulate YouTube E(f, { cond: iconImage }) replacing the inner <button> on toggle
    button.addEventListener('click', () => {
      toggleHost.replaceChildren(mountButton(!isMoved));
    });
    return button;
  };

  toggleHost.appendChild(mountButton(false));
  const link = document.createElement('a');
  link.href = `/watch?v=${videoId}`;

  actions.appendChild(toggleHost);
  lockup.append(actions, link);
  document.body.appendChild(lockup);
  return {
    lockup,
    toggleHost,
    getButton: () => toggleHost.querySelector('button')!,
  };
}

describe('archiveActionHandler', () => {
  let handler: ArchiveActionHandler;
  let context: ModifyContext;
  let emittedMoves: unknown[];
  let onMoved: ReturnType<typeof vi.fn<(videoId: string) => void>>;
  let stopListen: EventListener;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    (window as unknown as YtWindow).ytcfg = {
      get: (key: string) => (key === 'SESSION_INDEX' ? '0' : key === 'DATASYNC_ID' ? 'acc-1||' : undefined),
    };
    emittedMoves = [];
    onMoved = vi.fn();
    stopListen = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      emittedMoves.push(JSON.parse(detail));
    };
    document.addEventListener(MOVE_PLAYLIST_VIDEO_EVENT, stopListen);

    context = {
      currentPage: 'home',
      feedSession: new FeedSessionManager(),
      bridgeData: {
        videos: [{ id: 'vid_1', title: 'Test', thumbnailUrl: 'https://i.ytimg.com/vi/vid_1/hqdefault.jpg' }],
        settings: { ...DEFAULT_SETTINGS, archivePlaylistId: 'PL_ARCHIVE' },
        cachePlaylistId: 'WL',
        settingsAccountId: 'acc-1||',
        cacheOwnerDataSyncId: 'acc-1||',
        cacheStatus: 'ready',
        cacheOwnerSessionIndex: 0,
        cacheOwnerDelegatedSessionId: undefined,
      },
    };
    handler = createArchiveActionHandler(() => context, { onMoved });
  });

  afterEach(() => {
    handler.dispose();
    document.removeEventListener(MOVE_PLAYLIST_VIDEO_EVENT, stopListen);
  });

  it('injects icon-alignment stylesheet on creation and removes it on dispose', () => {
    const css = document.head.querySelector('style')?.textContent ?? '';
    expect(css).toContain(MOVE_TO_ARCHIVE_LABEL);
    expect(css).toContain('width: 24px !important');
    expect(css).not.toContain('yt-thumbnail-hover-overlay-toggle-actions-view-model');
    handler.dispose();
    expect(document.head.querySelector('style')).toBeNull();
  });

  it('emits move event once on hover button click, ignores duplicate while in flight, and locks moved state on success', () => {
    const { getButton } = buildLockupCard('vid_1');

    getButton().click();
    expect(emittedMoves).toEqual([
      { videoId: 'vid_1', dataSyncId: 'acc-1||', playlistId: 'WL' },
    ]);
    expect(getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);

    // Click while still in flight should be stopped before toggling back
    getButton().click();
    expect(emittedMoves).toHaveLength(1);
    expect(getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);

    // Confirm move success
    emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId: 'vid_1', ok: true });
    expect(handler.movedVideoIds.has('vid_1')).toBe(true);
    expect(onMoved).toHaveBeenCalledWith('vid_1');

    // Subsequent click after completion stays toggled and does not re-emit
    getButton().click();
    expect(emittedMoves).toHaveLength(1);
    expect(getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);
  });

  it('reverts optimistic CHECK toggle back to unmoved even when YouTube replaces the inner button on failure', () => {
    const { getButton } = buildLockupCard('vid_1');

    getButton().click();
    expect(getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);

    emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId: 'vid_1', ok: false });
    expect(handler.movedVideoIds.has('vid_1')).toBe(false);
    expect(onMoved).not.toHaveBeenCalled();
    expect(getButton().getAttribute('aria-label')).toBe(MOVE_TO_ARCHIVE_LABEL);

    // User can retry after failure
    getButton().click();
    expect(emittedMoves).toHaveLength(2);
  });

  it('handles 3-dots menu item click, syncs card hover button to CHECK, and invokes onMoved on success', () => {
    const { getButton } = buildLockupCard('vid_1');
    const menuItem = document.createElement('yt-list-item-view-model');
    menuItem.setAttribute('data-target-id', `${MOVE_MENU_TARGET_ID_PREFIX}vid_1`);
    document.body.appendChild(menuItem);

    const ytActionListener = vi.fn();
    document.addEventListener('yt-action', ytActionListener);

    menuItem.click();

    expect(ytActionListener).toHaveBeenCalledTimes(1);
    const detail = (ytActionListener.mock.calls[0][0] as CustomEvent).detail;
    expect(detail.actionName).toBe('yt-close-popup-action');
    expect(emittedMoves).toEqual([
      { videoId: 'vid_1', dataSyncId: 'acc-1||', playlistId: 'WL' },
    ]);
    expect(getButton().getAttribute('aria-label')).toBe(MOVE_TO_ARCHIVE_LABEL);

    emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId: 'vid_1', ok: true });
    expect(handler.movedVideoIds.has('vid_1')).toBe(true);
    expect(onMoved).toHaveBeenCalledWith('vid_1');
    expect(getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);
    document.removeEventListener('yt-action', ytActionListener);
  });

  it('ignores stale move results after reset and syncs all visible duplicate cards while skipping hidden pages', () => {
    const hiddenPage = document.createElement('ytd-browse');
    hiddenPage.hidden = true;
    const hiddenCard = buildLockupCard('vid_1');
    hiddenPage.appendChild(hiddenCard.lockup);
    document.body.appendChild(hiddenPage);

    const visibleCard1 = buildLockupCard('vid_1');
    const visibleCard2 = buildLockupCard('vid_1');

    // Stale result when no move is in flight must be ignored
    emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId: 'vid_1', ok: true });
    expect(handler.movedVideoIds.has('vid_1')).toBe(false);
    expect(onMoved).not.toHaveBeenCalled();

    // Start move via 3-dots menu -> both visible cards toggle, hidden page stays untouched
    const menuItem = document.createElement('yt-list-item-view-model');
    menuItem.setAttribute('data-target-id', `${MOVE_MENU_TARGET_ID_PREFIX}vid_1`);
    document.body.appendChild(menuItem);
    menuItem.click();
    emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId: 'vid_1', ok: true });

    expect(visibleCard1.getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);
    expect(visibleCard2.getButton().getAttribute('aria-label')).toBe(MOVED_TO_ARCHIVE_LABEL);
    expect(hiddenCard.getButton().getAttribute('aria-label')).toBe(MOVE_TO_ARCHIVE_LABEL);

    // Reset clears in-flight state so a delayed result cannot affect the new session
    handler.reset();
    onMoved.mockClear();
    emit(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, { videoId: 'vid_1', ok: true });
    expect(handler.movedVideoIds.has('vid_1')).toBe(false);
    expect(onMoved).not.toHaveBeenCalled();
  });
});
