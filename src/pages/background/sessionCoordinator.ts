/** Coordinates session state transitions, preemption of in-flight syncs, and alarms. */

import { getSessionSyncBlockReason, isSameSession, isSessionAnonymous } from '../../shared/session';
import { loadSessionInfo, loadSettings, resetAccountSession, resetFullSyncFailureCount, saveSettings } from '../../shared/storage';
import type { AppSettings, SessionInfo, SessionReportResult } from '../../shared/types';
import { clearAllAlarms, setupAlarms, syncAlarmsOnSettingsChange, SESSION_CHANGE_FULL_SYNC_ALARM_NAME } from './alarms';
import { bgLogger } from './backgroundLogger';
import { cancelActiveSync, runSingleSync, startSync } from './syncRunner';
import { clearInnertubeContextCache } from './innertubeCache';
import { runAccountOperation } from './accountOperations';
import { hasPlusAccess } from './plusAccount';
import { FREE_SYNC_LIMIT } from '../../shared/plusSettings';
import { DEFAULT_PLAYLIST_ID } from '../../shared/types';

export { SESSION_CHANGE_FULL_SYNC_ALARM_NAME } from './alarms';
export const SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES = 0.5;

export function handleSessionReport(
  newSession: SessionInfo,
): Promise<SessionReportResult> {
  return runAccountOperation(() => transitionSession(newSession));
}

async function transitionSession(newSession: SessionInfo): Promise<SessionReportResult> {
  // An unresolved page sample cannot select a different account or discard its cache.
  if (!isSessionAnonymous(newSession)
    && (typeof newSession.sessionIndex !== 'number' || !newSession.dataSyncId)) {
    return { status: 'unchanged' };
  }
  const currentSession = await loadSessionInfo();

  if (isSameSession(currentSession, newSession)) {
    if (newSession.dataSyncId && typeof newSession.sessionIndex === 'number'
      && newSession.accountName !== undefined && newSession.accountName !== currentSession.accountName) {
      await resetAccountSession(newSession, { preserveCache: true });
    }
    return { status: 'unchanged' };
  }

  bgLogger.info(
    'Session',
    'Active YouTube session changed.',
  );

  // 1. Stop any in-flight request before replacing the account-scoped cache.
  await cancelActiveSync();

  // 2. Atomic storage reset (clear old cache & save new session info)
  const sameAccount = typeof newSession.sessionIndex === 'number'
    && !!newSession.dataSyncId && newSession.dataSyncId === currentSession.dataSyncId;
  await resetAccountSession(newSession, { preserveCache: sameAccount });
  await clearInnertubeContextCache();

  // 3. Branch: Logout vs Login/Switch
  if (isSessionAnonymous(newSession)) {
    try { await clearAllAlarms(); }
    catch (error) { bgLogger.error('Alarms', 'Could not clear alarms after logout', error); }
    bgLogger.info('Session', 'User logged out. Cache wiped.');
    return { status: 'logged_out' };
  }

  const settings = await loadSettings();
  if (getSessionSyncBlockReason(newSession) || !settings.enabled) {
    try { await clearAllAlarms(); }
    catch (error) { bgLogger.error('Alarms', 'Could not clear alarms for an inactive session', error); }
    return { status: 'unchanged' };
  }

  if (sameAccount) {
    try { await setupAlarms(); }
    catch (error) { bgLogger.error('Alarms', 'Could not reconcile alarms after an account session update', error); }
    return { status: 'unchanged' };
  }

  // 4. Setup periodic alarms and schedule a full sync for 30s later
  try { await setupAlarms(); }
  catch (error) { bgLogger.error('Alarms', 'Could not reconcile alarms after an account transition', error); }
  try {
    await chrome.alarms.create(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
      delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
    });
  } catch (error) {
    bgLogger.error('Alarms', 'Could not schedule the post-transition full sync', error);
  }

  // 5. Fire immediate quick sync for the new account
  runSingleSync('quick', 'session-switch', newSession.dataSyncId).catch((err) => {
    bgLogger.error('Session', 'Post-switch initial quick sync failed', err);
  });

  return { status: 'transitioned', session: newSession };
}

/** All preference writes go through the worker, including keyboard shortcuts. */
export function saveAccountSettings(dataSyncId: string, settings: AppSettings, syncChangedPlaylist = false): Promise<void> {
  return runAccountOperation(async () => {
    if ((settings.displayMode === 'full-feed' || settings.horizontalTopRow || settings.playlistId !== DEFAULT_PLAYLIST_ID || settings.maxVideos > FREE_SYNC_LIMIT)
      && !await hasPlusAccess()) throw new Error('Plus access is required for this setting.');
    const session = await loadSessionInfo();
    const active = session.dataSyncId === dataSyncId;
    const previous = active ? await loadSettings() : null;
    if (previous && (!settings.enabled || previous.playlistId !== settings.playlistId || previous.maxVideos !== settings.maxVideos)) {
      await cancelActiveSync();
    }
    await saveSettings(settings, dataSyncId);
    if (previous) {
      const playlistChanged = previous.playlistId !== settings.playlistId;
      try {
        if (playlistChanged) await resetFullSyncFailureCount();
        await syncAlarmsOnSettingsChange(previous, settings);
      }
      catch (error) { bgLogger.error('Alarms', 'Could not update alarms after saving account settings', error); }
      if (syncChangedPlaylist && playlistChanged && settings.enabled) {
        try {
          // Claim the run under the same account operation as the save. Fetching itself runs outside the queue.
          const { result } = await startSync('full', 'playlist-change', dataSyncId);
          void result.catch(error => bgLogger.error('Sync', 'Playlist change full sync failed unexpectedly', error));
        } catch (error) {
          bgLogger.error('Sync', 'Could not start full sync after saving the playlist', error);
        }
        return;
      }
      if (!previous.enabled && settings.enabled) {
        try {
          await chrome.alarms.create(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
            delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
          });
        } catch (error) {
          bgLogger.error('Alarms', 'Could not schedule the initial full sync after enabling the account', error);
        }
        runSingleSync('quick', 'account-enabled', dataSyncId).catch(error => {
          bgLogger.error('Session', 'Initial sync after enabling this account failed', error);
        });
      }
    }
  });
}
