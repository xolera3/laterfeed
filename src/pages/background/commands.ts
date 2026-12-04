/** Background command dispatcher for extension keyboard shortcuts. */

import { resolvePageType } from '../../shared/pageRouter';
import { loadSessionInfo, loadSettings } from '../../shared/storage';
import { isSessionAnonymous, isSessionUninitialized } from '../../shared/session';
import type { DisplayMode, SessionInfo } from '../../shared/types';
import { SessionInfoSchema } from '../../shared/schemas';
import * as v from 'valibot';
import { bgLogger } from './backgroundLogger';
import { runSingleSync } from './syncRunner';
import { saveAccountSettings } from './sessionCoordinator';
import { ensureStorageAccess, StorageAccessError } from '../../shared/storageAccess';
import { logger } from '../../shared/logger';
import { SYNC_TOAST_ID, type ShowToastMessage } from '../../shared/toastMessage';
import { hasPlusAccess } from './plusAccount';

export const COMMAND_TOGGLE_MODE = 'toggle-mode';
export const COMMAND_QUICK_SYNC = 'quick-sync';

const DESKTOP_YOUTUBE_URL_PATTERNS = [
  'https://www.youtube.com/*',
];

const TOAST_DURATION_IN_PROGRESS_MS = 15_000;
const TOAST_DURATION_RESULT_MS = 4_000;
const TOAST_DURATION_ERROR_MS = 5_000;

function isValidTabId(tabId: number | undefined): tabId is number {
  return tabId !== undefined && tabId >= 0;
}

async function getCommandSession(tab: chrome.tabs.Tab | undefined): Promise<SessionInfo | null> {
  if (!tab) return loadSessionInfo();
  if (!isValidTabId(tab.id) || tab.discarded || tab.frozen) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response: unknown = await Promise.race([
      chrome.tabs.sendMessage(tab.id, { type: 'GET_ACCOUNT_SESSION' }),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 500); }),
    ]);
    const parsed = v.safeParse(SessionInfoSchema, response);
    return parsed.success ? parsed.output : null;
  } catch (error) {
    bgLogger.debug('Commands', 'Could not identify the active YouTube account', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Toggles between 'full-feed' and the user's previously active display mode. */
export async function handleToggleMode(): Promise<void> {
  await ensureStorageAccess();
  // No notification, offer, write or reload when the shortcut has no Plus access.
  if (!await hasPlusAccess()) return;
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true, url: DESKTOP_YOUTUBE_URL_PATTERNS });
  const session = await getCommandSession(activeTab);
  if (!session?.dataSyncId) return;
  const settings = await loadSettings(session.dataSyncId);
  if (!settings.enabled) return;
  let nextDisplayMode: DisplayMode;
  let nextPreviousMode = settings.previousDisplayMode;

  if (settings.displayMode === 'full-feed') {
    nextDisplayMode = nextPreviousMode;
  } else {
    nextPreviousMode = settings.displayMode;
    nextDisplayMode = 'full-feed';
  }

  await saveAccountSettings(session.dataSyncId, {
    ...settings,
    displayMode: nextDisplayMode,
    previousDisplayMode: nextPreviousMode,
  });

  bgLogger.info('Commands', `Mode toggled: ${settings.displayMode} -> ${nextDisplayMode}`);

  try {
    if (isValidTabId(activeTab?.id) && activeTab.url) {
      const pathname = new URL(activeTab.url).pathname;
      if (resolvePageType(pathname) === 'home') {
        await chrome.tabs.reload(activeTab.id);
      }
    }
  } catch (err) {
    bgLogger.warn('Commands', 'Failed to reload active tab on mode toggle', err);
  }
}

function sendTabToast(tabId: number | undefined, text: string, duration: number): void {
  if (!isValidTabId(tabId)) return;
  chrome.tabs.sendMessage(tabId, {
    type: 'SHOW_TOAST',
    text,
    options: { duration, id: SYNC_TOAST_ID },
  } satisfies ShowToastMessage).catch((err) => {
    bgLogger.debug('Commands', 'Failed to deliver toast to active tab', err);
  });
}

/** Triggers a quick sync and relays toast feedback to the active YouTube tab, if one exists. */
export async function handleQuickSync(): Promise<void> {
  await ensureStorageAccess();
  bgLogger.info('Commands', 'Quick sync command triggered');

  const [activeTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
    url: DESKTOP_YOUTUBE_URL_PATTERNS,
  });
  const activeTabId = activeTab?.id;

  const sessionInfo = await getCommandSession(activeTab);
  if (!sessionInfo || !sessionInfo.dataSyncId && !isSessionAnonymous(sessionInfo)) {
    sendTabToast(activeTabId, 'Sync skipped: Open or refresh YouTube to identify this account', TOAST_DURATION_RESULT_MS);
    return;
  }
  if (isSessionUninitialized(sessionInfo)) {
    sendTabToast(activeTabId, 'Sync skipped: Open or refresh YouTube to get started', TOAST_DURATION_RESULT_MS);
    return;
  }
  if (isSessionAnonymous(sessionInfo)) {
    sendTabToast(activeTabId, 'Sync skipped: Sign in to YouTube required', TOAST_DURATION_RESULT_MS);
    return;
  }

  const settings = await loadSettings(sessionInfo.dataSyncId);
  if (!settings.enabled) return;

  sendTabToast(activeTabId, 'Syncing Watch Later…', TOAST_DURATION_IN_PROGRESS_MS);

  try {
    const result = await runSingleSync('quick', 'manual', sessionInfo.dataSyncId);

    if (result.ok) {
      sendTabToast(activeTabId, 'Watch Later synced.', TOAST_DURATION_RESULT_MS);
    } else if (result.cancelled) {
      sendTabToast(activeTabId, 'Sync cancelled.', TOAST_DURATION_RESULT_MS);
    } else if (result.error !== 'Another sync is already running') {
      sendTabToast(activeTabId, 'Sync failed.', TOAST_DURATION_ERROR_MS);
    }
  } catch (err) {
    bgLogger.error('Commands', 'Quick sync command failed unexpectedly', err);
    sendTabToast(activeTabId, 'Sync failed.', TOAST_DURATION_ERROR_MS);
  }
}

/** Registers listener for extension commands declared in manifest. */
export function initCommands(): void {
  if (typeof chrome === 'undefined' || !chrome.commands?.onCommand) {
    return;
  }

  chrome.commands.onCommand.addListener((command) => {
    if (command === COMMAND_TOGGLE_MODE) {
      handleToggleMode().catch((err) => {
        if (err instanceof StorageAccessError) logger.error('Toggle mode blocked by storage initialization:', err);
        else bgLogger.error('Commands', 'Toggle mode command execution failed', err);
      });
      return;
    }

    if (command === COMMAND_QUICK_SYNC) {
      handleQuickSync().catch((err) => {
        if (err instanceof StorageAccessError) logger.error('Quick sync blocked by storage initialization:', err);
        else bgLogger.error('Commands', 'Quick sync command execution failed', err);
      });
    }
  });
}
