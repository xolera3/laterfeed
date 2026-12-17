/** MAIN-world capture-phase handler for "Move to archive playlist" hover buttons and menu items. */

import * as v from 'valibot';
import { canMoveBetweenPlaylists } from '../../shared/schemas';
import {
  emit,
  MOVE_PLAYLIST_VIDEO_EVENT,
  MOVE_PLAYLIST_VIDEO_RESULT_EVENT,
  on,
} from '../../shared/bridge';
import {
  MOVED_TO_ARCHIVE_LABEL,
  MOVE_MENU_TARGET_ID_PREFIX,
  MOVE_TO_ARCHIVE_LABEL,
} from '../../adapters/youtube/archiveAction';
import { closeNativePopup } from '../../adapters/youtube/horizontalControls';
import { isCacheOwnerValid, type ModifyContext } from './feedModifier';

const MoveResultSchema = v.object({
  videoId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  ok: v.boolean(),
});

/**
 * YouTube's compact button-view-model renders `iconImage` at 16–18px inside a 24×24
 * non-flex icon wrapper, leaving custom SVG images slightly small and pinned to the top.
 * Explicit 24px sizing fills the wrapper and prevents flex-shrink collapse inside the button.
 */
const ARCHIVE_BUTTON_STYLE = `
yt-lockup-view-model button[aria-label="${MOVE_TO_ARCHIVE_LABEL}"] img {
  display: block;
  width: 24px !important;
  height: 24px !important;
}
`;

function stopAndPrevent(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
  event.stopPropagation();
}

function isArchiveHoverButton(button: HTMLButtonElement): boolean {
  const label = button.getAttribute('aria-label');
  return label === MOVE_TO_ARCHIVE_LABEL || label === MOVED_TO_ARCHIVE_LABEL;
}

function isButtonInMovedState(button: HTMLButtonElement): boolean {
  return (
    button.getAttribute('aria-label') === MOVED_TO_ARCHIVE_LABEL
    || button.getAttribute('aria-pressed') === 'true'
  );
}

function extractVideoIdFromLockup(lockup: Element): string | null {
  const link = lockup.querySelector<HTMLAnchorElement>('a[href*="/watch"]');
  const href = link?.getAttribute('href');
  if (!href) return null;
  try {
    const id = new URL(href, window.location.origin).searchParams.get('v');
    return id && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

function findArchiveButtonInLockup(lockup: Element): HTMLButtonElement | null {
  const buttons = lockup.querySelectorAll<HTMLButtonElement>('button');
  for (const button of buttons) {
    if (isArchiveHoverButton(button)) return button;
  }
  return null;
}

function resolveClickTarget(event: Event): Element | null {
  for (const node of event.composedPath()) {
    if (node instanceof Element) return node;
  }
  return event.target instanceof Element ? event.target : null;
}

function findVisibleHoverButtonsForVideo(doc: Document, videoId: string): HTMLButtonElement[] {
  const matches: HTMLButtonElement[] = [];
  const lockups = doc.querySelectorAll('yt-lockup-view-model');
  for (const lockup of lockups) {
    if (lockup.closest('[hidden]')) continue;
    if (extractVideoIdFromLockup(lockup) !== videoId) continue;
    const button = findArchiveButtonInLockup(lockup);
    if (button) matches.push(button);
  }
  return matches;
}

export interface ArchiveActionHandler {
  movedVideoIds: ReadonlySet<string>;
  reset: () => void;
  dispose: () => void;
}

export interface ArchiveActionHandlerOptions {
  doc?: Document;
  onMoved?: (videoId: string) => void;
}

export function createArchiveActionHandler(
  getContext: () => ModifyContext,
  options: ArchiveActionHandlerOptions = {},
): ArchiveActionHandler {
  const doc = options.doc ?? document;
  const movedVideoIds = new Set<string>();
  const inFlightVideoIds = new Set<string>();
  const programmaticToggleVideoIds = new Set<string>();
  const lockupByVideoId = new Map<string, WeakRef<Element>>();

  let styleEl: HTMLStyleElement | null = null;
  const mountStyle = (): void => {
    if (styleEl?.isConnected || !('createElement' in doc)) return;
    // Wait for <head> rather than attaching to <html> at document_start.
    const container = doc.head;
    if (!container || !('appendChild' in container)) return;
    styleEl = doc.createElement('style');
    styleEl.textContent = ARCHIVE_BUTTON_STYLE;
    container.appendChild(styleEl);
  };
  mountStyle();
  if (!styleEl) {
    doc.addEventListener('DOMContentLoaded', mountStyle, { once: true });
  }

  function getMovableOwner(): { dataSyncId: string; playlistId: string } | null {
    const ctx = getContext();
    const bridge = ctx.bridgeData;
    if (!bridge?.cacheOwnerDataSyncId || !bridge.cachePlaylistId || !isCacheOwnerValid(ctx)) {
      return null;
    }
    if (bridge.cachePlaylistEditable === false) {
      return null;
    }
    if (!canMoveBetweenPlaylists(bridge.cachePlaylistId, bridge.settings.archivePlaylistId)) {
      return null;
    }
    return {
      dataSyncId: bridge.cacheOwnerDataSyncId,
      playlistId: bridge.cachePlaylistId,
    };
  }

  function toggleButtonProgrammatically(videoId: string, button: HTMLButtonElement): void {
    programmaticToggleVideoIds.add(videoId);
    try {
      button.click();
    } finally {
      programmaticToggleVideoIds.delete(videoId);
    }
  }

  function startMove(videoId: string, lockup?: Element): boolean {
    const owner = getMovableOwner();
    if (!owner) return false;
    inFlightVideoIds.add(videoId);
    if (lockup) {
      lockupByVideoId.set(videoId, new WeakRef(lockup));
    }
    emit(MOVE_PLAYLIST_VIDEO_EVENT, {
      videoId,
      dataSyncId: owner.dataSyncId,
      playlistId: owner.playlistId,
    });
    return true;
  }

  const handleCaptureClick = (event: Event) => {
    if (event instanceof MouseEvent && event.button !== 0) return;
    const target = resolveClickTarget(event);
    if (!target) return;

    const menuItem = target.closest<HTMLElement>(`[data-target-id^="${MOVE_MENU_TARGET_ID_PREFIX}"]`);
    if (menuItem) {
      const targetId = menuItem.getAttribute('data-target-id') ?? '';
      const videoId = targetId.slice(MOVE_MENU_TARGET_ID_PREFIX.length);
      stopAndPrevent(event);
      closeNativePopup(menuItem);
      if (!videoId || inFlightVideoIds.has(videoId) || movedVideoIds.has(videoId)) return;
      startMove(videoId);
      return;
    }

    const candidateButton = target.closest<HTMLButtonElement>('yt-lockup-view-model button');
    if (!candidateButton || !isArchiveHoverButton(candidateButton)) return;

    const lockup = candidateButton.closest('yt-lockup-view-model');
    const videoId = lockup ? extractVideoIdFromLockup(lockup) : null;
    if (!lockup || !videoId) return;

    if (programmaticToggleVideoIds.has(videoId)) {
      return;
    }

    if (inFlightVideoIds.has(videoId)) {
      stopAndPrevent(event);
      return;
    }

    if (movedVideoIds.has(videoId)) {
      // Keep the moved CHECK icon locked; only allow flipping if somehow still in unmoved UI state.
      if (isButtonInMovedState(candidateButton)) {
        stopAndPrevent(event);
      }
      return;
    }

    if (!startMove(videoId, lockup)) {
      stopAndPrevent(event);
    }
  };

  doc.addEventListener('click', handleCaptureClick, { capture: true });
  const stopResultListener = on(MOVE_PLAYLIST_VIDEO_RESULT_EVENT, (rawPayload) => {
    const parsed = v.safeParse(MoveResultSchema, rawPayload);
    if (!parsed.success) return;
    const { videoId, ok } = parsed.output;
    if (!inFlightVideoIds.has(videoId)) return;
    inFlightVideoIds.delete(videoId);

    const trackedLockup = lockupByVideoId.get(videoId)?.deref();
    lockupByVideoId.delete(videoId);

    const trackedButton = trackedLockup?.isConnected ? findArchiveButtonInLockup(trackedLockup) : null;

    if (ok) {
      movedVideoIds.add(videoId);
      options.onMoved?.(videoId);
      const buttons = new Set<HTMLButtonElement>(findVisibleHoverButtonsForVideo(doc, videoId));
      if (trackedButton && trackedButton.isConnected) buttons.add(trackedButton);
      for (const cardButton of buttons) {
        if (cardButton.isConnected && !isButtonInMovedState(cardButton)) {
          toggleButtonProgrammatically(videoId, cardButton);
        }
      }
      return;
    }

    if (trackedButton && trackedButton.isConnected && isButtonInMovedState(trackedButton)) {
      toggleButtonProgrammatically(videoId, trackedButton);
    }
  });

  return {
    movedVideoIds,
    reset() {
      movedVideoIds.clear();
      inFlightVideoIds.clear();
      programmaticToggleVideoIds.clear();
      lockupByVideoId.clear();
    },
    dispose() {
      doc.removeEventListener('click', handleCaptureClick, { capture: true });
      doc.removeEventListener('DOMContentLoaded', mountStyle);
      stopResultListener();
      styleEl?.remove();
      styleEl = null;
    },
  };
}
