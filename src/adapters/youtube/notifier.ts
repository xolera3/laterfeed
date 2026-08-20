/**
 * Kevlar Notifier — dispatches YouTube-native popup commands via ytd-app.resolveCommand.
 *
 * Operates exclusively in the MAIN world (content script).
 * Only TOAST is used by this project; other types are documented for completeness
 * but not exposed publicly to keep the API surface minimal.
 *
 * Reference: dev-data/research/internals/kevlar-feed-replacement.md
 */

import type { KevlarCommand } from '../../shared/types';
import { logger } from '../../shared/logger';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * Configuration options for a TOAST notification.
 *
 * @example
 * // Minimal — 4 s, auto-replace
 * toast('Sync done');
 *
 * @example
 * // Long-running indicator, no auto-replace (queues after current toast)
 * toast('Fetching videos…', { duration: 10_000, replace: false });
 *
 * @example
 * // With an action button (label only — no Kevlar command, button is decorative)
 * toast('Added to queue', { action: { label: 'UNDO' } });
 *
 * @example
 * // With a real Kevlar command attached to the button (advanced)
 * toast('Video removed', {
 *   action: { label: 'UNDO', command: { undoDeleteEndpoint: { videoId: 'abc' } } },
 * });
 */
export interface ToastOptions {
  /**
   * Optional unique identifier for the toast.
   * If provided, and replace is true, it will replace the currently visible toast with the same ID.
   * Defaults to 'ytwl-toast' to ensure the extension's toasts replace each other by default.
   */
  id?: string;

  /**
   * Only show this toast once per session for this specific ID.
   * Kevlar will ignore subsequent toasts with the same uniqueId.
   */
  showOnce?: boolean;

  /**
   * How long to show the toast, in milliseconds.
   * @default 4000
   */
  duration?: number;

  /**
   * When `true` (default), the new toast immediately replaces any currently visible toast.
   * When `false`, the new toast is queued after the current one.
   * @default true
   */
  replace?: boolean;

  /**
   * Optional action button rendered inside the toast (right-aligned, text style).
   * If `command` is omitted the button is visible but does nothing when clicked.
   */
  action?: {
    /** Button label, e.g. `'UNDO'`, `'DISMISS'`, `'VIEW'`. */
    label: string;
    /**
     * A Kevlar Action / Endpoint payload executed when the user clicks the button.
     * Omit if you only need a decorative / dismiss button.
     */
    command?: KevlarCommand;
  };
}

// ---------------------------------------------------------------------------
// Internal command builders
// ---------------------------------------------------------------------------

const DEFAULT_DURATION_MS = 4000;

/** Builds the `openPopupAction` TOAST payload from resolved options. */
function buildToastCommand(text: string, options: Required<ToastOptions>): KevlarCommand {
  const notificationActionRenderer: Record<string, unknown> = {
    responseText: { runs: [{ text }] },
  };

  if (options.action) {
    notificationActionRenderer['actionButton'] = {
      buttonRenderer: {
        style: 'STYLE_TEXT',
        text: { runs: [{ text: options.action.label }] },
        command: options.action.command ?? {},
      },
    };
  }

  return {
    openPopupAction: {
      popupType: 'TOAST',
      uniqueId: options.id,
      showOncePerUniqueId: options.showOnce,
      durationHintMs: options.duration,
      replacePopup: options.replace,
      popup: { notificationActionRenderer },
    },
  };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/**
 * Sends a Kevlar command to `ytd-app.resolveCommand`.
 * Returns `true` if the command was dispatched, `false` if ytd-app is not ready.
 *
 * Must be called from the MAIN world — not from an isolated content script context.
 */
function resolveCommand(command: KevlarCommand, retriesLeft = 20): boolean {
  const app = document.querySelector('ytd-app') as (HTMLElement & { resolveCommand?: (c: KevlarCommand) => void }) | null;
  if (app && typeof app.resolveCommand === 'function') {
    app.resolveCommand(command);
    return true;
  }
  
  if (retriesLeft > 0) {
    setTimeout(() => resolveCommand(command, retriesLeft - 1), 250);
    return false;
  }

  logger.warn('[notifier] ytd-app.resolveCommand is unavailable — ytd-app may not be mounted yet.');
  return false;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Shows a short YouTube-native Toast (snackbar) notification.
 *
 * @param text    - The message to display.
 * @param options - Optional configuration (duration, replace, action button).
 * @returns `true` if the toast was dispatched; `false` if ytd-app is not ready.
 */
export function toast(text: string, options?: ToastOptions): boolean {
  const resolved: Required<ToastOptions> = {
    duration: options?.duration ?? DEFAULT_DURATION_MS,
    replace: options?.replace ?? true,
    action: options?.action ?? null!,
    id: options?.id ?? 'ytwl-toast',
    showOnce: options?.showOnce ?? false,
  };
  return resolveCommand(buildToastCommand(text, resolved));
}

/**
 * Programmatically closes a toast by its unique ID.
 *
 * @param id - The unique identifier of the toast to close. Defaults to 'ytwl-toast'.
 * @returns `true` if the close command was dispatched; `false` if ytd-app is not ready.
 */
export function closeToast(id = 'ytwl-toast'): boolean {
  return resolveCommand({
    closePopupCommand: {
      uniquePopupId: id,
    },
  });
}
