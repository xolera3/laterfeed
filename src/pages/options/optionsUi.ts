/** UI controller for options page: manages DOM manipulation, toast notifications, and sync status state. */

import type { DisplayMode, SyncMeta, SyncProgress } from '../../shared/types';
import { formatRelativeTime } from './formatters';

const TOAST_DISPLAY_DURATION_MS = 2200;
const TOAST_FADE_DURATION_MS = 300;
const SYNC_SUCCESS_RESET_DELAY_MS = 3500;

export interface OptionsElements {
  enableExtension: HTMLInputElement | null;
  masterSwitchBadge: HTMLElement | null;
  masterSwitchLabel: HTMLElement | null;
  loggedOutWarning: HTMLElement | null;
  syncIntervalSelect: HTMLSelectElement | null;
  customIntervalWrapper: HTMLElement | null;
  customSyncIntervalInput: HTMLInputElement | null;
  filterAds: HTMLInputElement | null;
  filterWatched: HTMLInputElement | null;
  filterWatchedThreshold: HTMLInputElement | null;
  filterWatchedSliderContainer: HTMLElement | null;
  watchedThresholdValue: HTMLElement | null;
  maxVideosSelect: HTMLSelectElement | null;
  customMaxVideosWrapper: HTMLElement | null;
  maxVideosInput: HTMLInputElement | null;
  fullSyncIntervalSelect: HTMLSelectElement | null;
  playlistIdInput: HTMLInputElement | null;
  shuffleMode: HTMLInputElement | null;
  syncBtn: HTMLButtonElement | null;
  fullSyncBtn: HTMLButtonElement | null;
  syncStatusDot: HTMLElement | null;
  syncInfoContent: HTMLElement | null;
  exportDiagnosticsBtn: HTMLButtonElement | null;
  copyDiagnosticsBtn: HTMLButtonElement | null;
  openTabBtn: HTMLButtonElement | null;
}

/** Queries and returns typed references to page elements. */
export function getElements(): OptionsElements {
  return {
    enableExtension: document.getElementById('enable-extension') as HTMLInputElement | null,
    masterSwitchBadge: document.getElementById('master-switch-badge'),
    masterSwitchLabel: document.getElementById('master-switch-label'),
    loggedOutWarning: document.getElementById('logged-out-warning'),
    syncIntervalSelect: document.getElementById('sync-interval') as HTMLSelectElement | null,
    customIntervalWrapper: document.getElementById('custom-interval-wrapper'),
    customSyncIntervalInput: document.getElementById('custom-sync-interval') as HTMLInputElement | null,
    filterAds: document.getElementById('filter-ads') as HTMLInputElement | null,
    filterWatched: document.getElementById('filter-watched') as HTMLInputElement | null,
    filterWatchedThreshold: document.getElementById('filter-watched-threshold') as HTMLInputElement | null,
    filterWatchedSliderContainer: document.getElementById('filter-watched-slider-container'),
    watchedThresholdValue: document.getElementById('watched-threshold-value'),
    maxVideosSelect: document.getElementById('max-videos-preset') as HTMLSelectElement | null,
    customMaxVideosWrapper: document.getElementById('custom-max-videos-wrapper'),
    maxVideosInput: document.getElementById('max-videos') as HTMLInputElement | null,
    fullSyncIntervalSelect: document.getElementById('full-sync-interval') as HTMLSelectElement | null,
    playlistIdInput: document.getElementById('playlist-id') as HTMLInputElement | null,
    shuffleMode: document.getElementById('shuffle-mode') as HTMLInputElement | null,
    syncBtn: document.getElementById('sync-btn') as HTMLButtonElement | null,
    fullSyncBtn: document.getElementById('full-sync-btn') as HTMLButtonElement | null,
    syncStatusDot: document.getElementById('sync-status-dot'),
    syncInfoContent: document.getElementById('sync-info-content'),
    exportDiagnosticsBtn: document.getElementById('export-diagnostics-btn') as HTMLButtonElement | null,
    copyDiagnosticsBtn: document.getElementById('copy-diagnostics-btn') as HTMLButtonElement | null,
    openTabBtn: document.getElementById('open-tab-btn') as HTMLButtonElement | null,
  };
}

let toastShowTimeout: ReturnType<typeof setTimeout> | undefined;
let toastHideTimeout: ReturnType<typeof setTimeout> | undefined;

/** Displays a floating toast notification with automatic dismissal. */
export function showToast(message: string, isError = false): void {
  const toast = document.getElementById('toast');
  const toastMsg = document.getElementById('toast-message');
  if (!toast || !toastMsg) return;

  if (toastShowTimeout) clearTimeout(toastShowTimeout);
  if (toastHideTimeout) clearTimeout(toastHideTimeout);

  toastMsg.textContent = message;
  toast.style.color = isError ? 'var(--error-color)' : 'var(--success-color)';

  toast.classList.remove('hidden');
  toastShowTimeout = setTimeout(() => toast.classList.add('show'), 10);

  toastHideTimeout = setTimeout(() => {
    toast.classList.remove('show');
    toastHideTimeout = setTimeout(() => toast.classList.add('hidden'), TOAST_FADE_DURATION_MS);
  }, TOAST_DISPLAY_DURATION_MS);
}

/** Updates the master switch visual badge and label in the header. */
export function updateMasterSwitchBadgeState(elements: OptionsElements): void {
  const isChecked = elements.enableExtension?.checked ?? true;
  elements.masterSwitchBadge?.classList.toggle('active-master', isChecked);
  if (elements.masterSwitchLabel) {
    elements.masterSwitchLabel.textContent = isChecked ? 'On' : 'Off';
  }
}

/** Updates visual selection on display mode preview cards. */
export function updateDisplayModeUI(baseMode: DisplayMode): void {
  const cards = document.querySelectorAll<HTMLElement>('.mode-card');
  cards.forEach((card) => {
    const isSelected = card.getAttribute('data-mode') === baseMode;
    card.classList.toggle('selected', isSelected);
    card.setAttribute('aria-checked', String(isSelected));
  });
}

/** Enables or disables manual sync action buttons and manages their spinning state. */
export function setSyncButtonsActive(
  elements: OptionsElements,
  active: boolean,
  spinningType?: 'quick' | 'full'
): void {
  if (elements.syncBtn) elements.syncBtn.disabled = !active;
  if (elements.fullSyncBtn) elements.fullSyncBtn.disabled = !active;

  const quickIcon = elements.syncBtn?.querySelector('.btn-icon');
  const fullIcon = elements.fullSyncBtn?.querySelector('.btn-icon');

  quickIcon?.classList.toggle('spinning', !active && spinningType === 'quick');
  fullIcon?.classList.toggle('spinning', !active && spinningType === 'full');
}

/** Helper to build a stat item node: e.g. "Label: <strong>Value</strong>" */
function createStatItem(label: string, value: string): HTMLElement {
  const item = document.createElement('span');
  item.className = 'sync-stat-item';
  item.append(`${label} `);
  const strong = document.createElement('strong');
  strong.textContent = value;
  item.appendChild(strong);
  return item;
}

/** Renders the idle sync statistics overview block from current SyncMeta (2-Row Structured). */
export function renderIdleSyncStats(elements: OptionsElements, syncMeta: SyncMeta): void {
  const { syncStatusDot, syncInfoContent } = elements;
  if (!syncStatusDot || !syncInfoContent) return;

  // Protect against active terminal states (success/error) being overwritten by storage changes
  if (syncStatusTimeout) return;

  syncStatusDot.className = 'status-dot idle';
  const quickTime = formatRelativeTime(syncMeta.lastQuickSyncTime);
  const fullTime = formatRelativeTime(syncMeta.lastFullSyncTime);
  const count = Number.isFinite(syncMeta.cachedVideoCount) ? (syncMeta.cachedVideoCount ?? 0) : 0;

  // Row 1: <strong>{count}</strong> videos cached
  const primaryRow = document.createElement('span');
  primaryRow.className = 'sync-primary-row';
  const countStrong = document.createElement('strong');
  countStrong.textContent = String(count);
  primaryRow.append(countStrong, ' videos cached');

  // Row 2: Quick sync: <strong>{quickTime}</strong> • Full sync: <strong>{fullTime}</strong>
  const secondaryRow = document.createElement('span');
  secondaryRow.className = 'sync-secondary-row';

  const divider = document.createElement('span');
  divider.className = 'sync-stat-divider';
  divider.textContent = '•';

  secondaryRow.append(
    createStatItem('Quick sync:', quickTime),
    divider,
    createStatItem('Full sync:', fullTime),
  );

  syncInfoContent.replaceChildren(primaryRow, secondaryRow);
}

let syncStatusTimeout: ReturnType<typeof setTimeout> | undefined;

/** Sets unified sync status indicator and description for active/terminal states (2-Row Structured). */
export function setUnifiedSyncStatus(
  elements: OptionsElements,
  status: 'syncing' | 'success' | 'error',
  primaryMessage: string,
  secondaryMessage?: string | (string | Node)[],
  onReset?: () => void
): void {
  const { syncStatusDot, syncInfoContent } = elements;
  if (!syncStatusDot || !syncInfoContent) return;

  if (syncStatusTimeout) {
    clearTimeout(syncStatusTimeout);
    syncStatusTimeout = undefined;
  }

  const primaryRow = document.createElement('span');
  primaryRow.className = 'sync-primary-row';

  const primarySpan = document.createElement('span');
  if (status === 'error') {
    primarySpan.className = 'sync-error-text';
    primarySpan.textContent = primaryMessage || 'Sync failed';
  } else {
    primarySpan.textContent = primaryMessage;
  }
  primaryRow.appendChild(primarySpan);

  const nodes: Node[] = [primaryRow];

  if (secondaryMessage) {
    const secondaryRow = document.createElement('span');
    secondaryRow.className = 'sync-secondary-row';
    const secondarySpan = document.createElement('span');
    if (typeof secondaryMessage === 'string') {
      secondarySpan.textContent = secondaryMessage;
    } else {
      secondarySpan.append(...secondaryMessage);
    }
    secondaryRow.appendChild(secondarySpan);
    nodes.push(secondaryRow);
  }

  if (status === 'syncing') {
    syncStatusDot.className = 'status-dot warning spinning';
  } else if (status === 'error') {
    syncStatusDot.className = 'status-dot error';
    if (onReset) {
      syncStatusTimeout = setTimeout(() => {
        syncStatusTimeout = undefined;
        onReset();
      }, SYNC_SUCCESS_RESET_DELAY_MS);
    }
  } else if (status === 'success') {
    syncStatusDot.className = 'status-dot success';
    if (onReset) {
      syncStatusTimeout = setTimeout(() => {
        syncStatusTimeout = undefined;
        onReset();
      }, SYNC_SUCCESS_RESET_DELAY_MS);
    }
  }

  syncInfoContent.replaceChildren(...nodes);
}

/** Renders active background sync progress description and keeps action buttons synchronized. */
export function renderSyncProgress(
  elements: OptionsElements,
  progress: SyncProgress | null,
  onReset?: () => void
): void {
  if (!progress) {
    setSyncButtonsActive(elements, true);
    // If a terminal state (success/error) is actively displayed, do not interrupt it with an idle reset
    if (!syncStatusTimeout) {
      onReset?.();
    }
    return;
  }

  setSyncButtonsActive(elements, false, progress.type);

  const typeLabel = progress.type === 'full' ? 'Full sync' : 'Quick sync';
  let primary = `${typeLabel} in progress…`;
  let secondary = '';

  if (progress.phase === 'fetching') {
    primary = `Fetching videos… (${progress.fetched} / ${progress.total || '?'})`;
    secondary = `Page ${progress.page} • ${typeLabel}`;
  } else if (progress.phase === 'saving') {
    primary = `Saving ${progress.fetched} videos…`;
    secondary = `Writing to cache • ${typeLabel}`;
  }

  setUnifiedSyncStatus(elements, 'syncing', primary, secondary);
}
