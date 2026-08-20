/** Options page controller: coordinates settings restore, save, background sync, and diagnostics. */

import * as v from 'valibot';
import { loadSettings, saveSettings, loadSessionInfo, loadSyncMeta, loadSyncProgress } from '../../shared/storage';
import { AppSettingsSchema } from '../../shared/schemas';
import type { DisplayMode, VideoOrder, SyncProgress, SyncResult } from '../../shared/types';
import { logger } from '../../shared/logger';
import {
  PRESET_INTERVALS,
  PRESET_MAX_VIDEOS,
  DEFAULT_SYNC_INTERVAL,
  DEFAULT_MAX_VIDEOS,
  DEFAULT_WATCHED_THRESHOLD,
  clampSyncInterval,
  clampMaxVideos,
  clampWatchedThreshold,
} from './formatters';
import { exportDiagnostics, copyDiagnostics } from './diagnostics';
import {
  getElements,
  showToast,
  updateMasterSwitchBadgeState,
  updateDisplayModeUI,
  setSyncButtonsActive,
  setUnifiedSyncStatus,
  renderIdleSyncStats,
  renderSyncProgress,
  type OptionsElements,
} from './optionsUi';

let currentDisplayMode: DisplayMode = 'first-row';
let elements: OptionsElements;

async function restoreOptions(): Promise<void> {
  const [settings, syncMeta, sessionInfo, activeProgress] = await Promise.all([
    loadSettings(),
    loadSyncMeta(),
    loadSessionInfo(),
    loadSyncProgress(),
  ]);

  if (elements.loggedOutWarning) {
    const isLoggedOut = sessionInfo.sessionIndex === undefined;
    elements.loggedOutWarning.classList.toggle('hidden', !isLoggedOut);
  }

  if (elements.enableExtension) {
    elements.enableExtension.checked = settings.enabled;
    updateMasterSwitchBadgeState(elements);
  }

  if (elements.filterAds) elements.filterAds.checked = settings.filterAds;

  if (elements.filterWatched) {
    elements.filterWatched.checked = settings.filterWatched;
    if (elements.filterWatchedThreshold) {
      elements.filterWatchedThreshold.value = String(settings.filterWatchedThreshold);
      elements.filterWatchedThreshold.disabled = !settings.filterWatched;
      elements.filterWatchedSliderContainer?.classList.toggle('disabled-container', !settings.filterWatched);
      if (elements.watchedThresholdValue) {
        elements.watchedThresholdValue.textContent = `${settings.filterWatchedThreshold}%`;
      }
    }
  }

  // Sync Interval setup
  if (elements.syncIntervalSelect) {
    if ((PRESET_INTERVALS as readonly string[]).includes(settings.syncInterval)) {
      elements.syncIntervalSelect.value = settings.syncInterval;
      elements.customIntervalWrapper?.classList.add('hidden');
    } else {
      elements.syncIntervalSelect.value = 'custom';
      elements.customIntervalWrapper?.classList.remove('hidden');
      if (elements.customSyncIntervalInput) {
        elements.customSyncIntervalInput.value = settings.syncInterval;
      }
    }
  }

  // Max Videos setup
  if (elements.maxVideosSelect) {
    const maxVideosStr = String(settings.maxVideos);
    if ((PRESET_MAX_VIDEOS as readonly string[]).includes(maxVideosStr)) {
      elements.maxVideosSelect.value = maxVideosStr;
      elements.customMaxVideosWrapper?.classList.add('hidden');
    } else {
      elements.maxVideosSelect.value = 'custom';
      elements.customMaxVideosWrapper?.classList.remove('hidden');
      if (elements.maxVideosInput) elements.maxVideosInput.value = maxVideosStr;
    }
  }

  if (elements.fullSyncIntervalSelect) {
    elements.fullSyncIntervalSelect.value = settings.fullSyncInterval;
  }

  if (elements.playlistIdInput) {
    elements.playlistIdInput.value = settings.playlistId;
  }

  if (elements.shuffleMode) {
    elements.shuffleMode.checked = settings.videoOrder === 'shuffle';
  }

  currentDisplayMode = settings.displayMode;
  updateDisplayModeUI(settings.displayMode);

  if (activeProgress) {
    renderSyncProgress(elements, activeProgress, () => {
      restoreOptions();
    });
  } else {
    setSyncButtonsActive(elements, true);
    renderIdleSyncStats(elements, syncMeta);
  }
}

function getSelectedSyncInterval(): string {
  if (!elements.syncIntervalSelect) return DEFAULT_SYNC_INTERVAL;
  if (elements.syncIntervalSelect.value === 'custom') {
    const clamped = clampSyncInterval(elements.customSyncIntervalInput?.value || DEFAULT_SYNC_INTERVAL);
    if (elements.customSyncIntervalInput) elements.customSyncIntervalInput.value = clamped;
    return clamped;
  }
  return elements.syncIntervalSelect.value;
}

function getSelectedMaxVideos(): number {
  if (!elements.maxVideosSelect) return DEFAULT_MAX_VIDEOS;
  if (elements.maxVideosSelect.value === 'custom') {
    const clamped = clampMaxVideos(elements.maxVideosInput?.value || DEFAULT_MAX_VIDEOS);
    if (elements.maxVideosInput) elements.maxVideosInput.value = String(clamped);
    return clamped;
  }
  return clampMaxVideos(elements.maxVideosSelect.value);
}

function getSelectedVideoOrder(): VideoOrder {
  return elements.shuffleMode?.checked ? 'shuffle' : 'default';
}

async function saveOptions(): Promise<void> {
  const enabled = elements.enableExtension?.checked ?? true;
  const filterAds = elements.filterAds?.checked ?? false;
  const filterWatched = elements.filterWatched?.checked ?? false;
  const filterWatchedThreshold = clampWatchedThreshold(
    elements.filterWatchedThreshold?.value || DEFAULT_WATCHED_THRESHOLD
  );

  const syncInterval = getSelectedSyncInterval();
  const maxVideos = getSelectedMaxVideos();
  const fullSyncInterval = elements.fullSyncIntervalSelect?.value || '1440';
  const playlistId = elements.playlistIdInput?.value?.trim() || 'WL';
  const displayMode = currentDisplayMode;
  const videoOrder = getSelectedVideoOrder();

  try {
    const settings = v.parse(AppSettingsSchema, {
      enabled,
      syncInterval,
      fullSyncInterval,
      maxVideos,
      displayMode,
      videoOrder,
      filterAds,
      filterWatched,
      filterWatchedThreshold,
      playlistId,
    });

    await saveSettings(settings);
    showToast('Settings saved');
  } catch (error) {
    logger.error('Failed to save settings:', error);
    showToast('Error saving settings', true);
  }
}

function triggerSync(type: 'MANUAL_SYNC' | 'FULL_SYNC'): void {
  const syncType = type === 'FULL_SYNC' ? 'full' : 'quick';
  setSyncButtonsActive(elements, false, syncType);

  setUnifiedSyncStatus(
    elements,
    'syncing',
    type === 'FULL_SYNC' ? 'Starting Full Sync…' : 'Syncing YouTube playlist…',
    type === 'FULL_SYNC' ? 'Full sync' : 'Quick sync'
  );

  chrome.runtime.sendMessage({ type }, (result?: SyncResult) => {
    const failed = chrome.runtime.lastError || !result || result.ok === false;
    setSyncButtonsActive(elements, true);

    if (failed) {
      const errorMsg = result && result.ok === false ? result.error : 'Sync failed';
      setUnifiedSyncStatus(
        elements,
        'error',
        'Sync failed',
        errorMsg,
        () => {
          restoreOptions();
        }
      );
    } else if (result.syncType === 'quick') {
      const strongCount = document.createElement('strong');
      strongCount.textContent = String(result.freshCount);
      setUnifiedSyncStatus(
        elements,
        'success',
        'Quick sync complete',
        ['Refreshed first ', strongCount, ` videos (${result.totalCached} total in cache)`],
        () => {
          restoreOptions();
        }
      );
    } else {
      const strongCount = document.createElement('strong');
      strongCount.textContent = String(result.videoCount);
      setUnifiedSyncStatus(
        elements,
        'success',
        'Full sync complete',
        [strongCount, ' videos cached'],
        () => {
          restoreOptions();
        }
      );
    }
  });
}

function initEventListeners(): void {
  // Master Switch & Ads
  elements.enableExtension?.addEventListener('change', () => {
    updateMasterSwitchBadgeState(elements);
    saveOptions();
  });
  elements.filterAds?.addEventListener('change', saveOptions);

  // Watched Filter & Slider
  elements.filterWatched?.addEventListener('change', () => {
    const isChecked = elements.filterWatched?.checked ?? false;
    if (elements.filterWatchedThreshold) {
      elements.filterWatchedThreshold.disabled = !isChecked;
      elements.filterWatchedSliderContainer?.classList.toggle('disabled-container', !isChecked);
    }
    saveOptions();
  });

  elements.filterWatchedThreshold?.addEventListener('input', () => {
    if (elements.watchedThresholdValue && elements.filterWatchedThreshold) {
      elements.watchedThresholdValue.textContent = `${elements.filterWatchedThreshold.value}%`;
    }
  });
  elements.filterWatchedThreshold?.addEventListener('change', saveOptions);

  // Sync Interval
  elements.syncIntervalSelect?.addEventListener('change', () => {
    if (elements.syncIntervalSelect?.value === 'custom') {
      elements.customIntervalWrapper?.classList.remove('hidden');
      elements.customSyncIntervalInput?.focus();
    } else {
      elements.customIntervalWrapper?.classList.add('hidden');
      saveOptions();
    }
  });
  elements.customSyncIntervalInput?.addEventListener('change', saveOptions);

  // Max Videos
  elements.maxVideosSelect?.addEventListener('change', () => {
    if (elements.maxVideosSelect?.value === 'custom') {
      elements.customMaxVideosWrapper?.classList.remove('hidden');
      elements.maxVideosInput?.focus();
    } else {
      elements.customMaxVideosWrapper?.classList.add('hidden');
      saveOptions();
    }
  });
  elements.maxVideosInput?.addEventListener('change', saveOptions);

  // Advanced inputs
  elements.fullSyncIntervalSelect?.addEventListener('change', saveOptions);
  elements.playlistIdInput?.addEventListener('change', saveOptions);
  elements.shuffleMode?.addEventListener('change', saveOptions);

  // Mode Cards
  const modeCards = document.querySelectorAll<HTMLElement>('.mode-card');
  modeCards.forEach((card) => {
    const onSelect = () => {
      const mode = card.getAttribute('data-mode') as DisplayMode;
      if (mode) {
        currentDisplayMode = mode;
        updateDisplayModeUI(mode);
        saveOptions();
      }
    };
    card.addEventListener('click', onSelect);
    card.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect();
      }
    });
  });

  // Action Buttons
  elements.syncBtn?.addEventListener('click', () => triggerSync('MANUAL_SYNC'));
  elements.fullSyncBtn?.addEventListener('click', () => triggerSync('FULL_SYNC'));
  elements.exportDiagnosticsBtn?.addEventListener('click', () => exportDiagnostics(showToast));
  elements.copyDiagnosticsBtn?.addEventListener('click', () => copyDiagnostics(showToast));

  // Open in Tab Button (single unified listener)
  elements.openTabBtn?.addEventListener('click', () => {
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else if (chrome.tabs?.create) {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/options/index.html') });
    } else {
      window.open(chrome.runtime.getURL('src/pages/options/index.html'));
    }
  });

  // Background Progress listener (session storage)
  chrome.storage.session?.onChanged.addListener((changes) => {
    if ('syncProgress' in changes) {
      const progress = (changes.syncProgress.newValue as SyncProgress) ?? null;
      renderSyncProgress(elements, progress, () => {
        restoreOptions();
      });
    }
  });

  // Local storage changes listener (syncMeta, sessionInfo)
  chrome.storage.local?.onChanged.addListener((changes) => {
    if (changes.syncMeta?.newValue) {
      renderIdleSyncStats(elements, changes.syncMeta.newValue);
    }
    if (changes.sessionIndex || changes.delegatedSessionId) {
      const isLoggedOut = changes.sessionIndex?.newValue === undefined;
      elements.loggedOutWarning?.classList.toggle('hidden', !isLoggedOut);
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  elements = getElements();

  const manifest = chrome.runtime?.getManifest?.();
  const footerVersionEl = document.getElementById('footer-version');
  if (footerVersionEl && manifest?.version) {
    footerVersionEl.textContent = `v${manifest.version}`;
  }

  restoreOptions();
  initEventListeners();
});
