/** Coordinates session state transitions, preemption of in-flight syncs, and alarms. */

import { getSessionSyncBlockReason, isSameSession, isSessionAnonymous } from '../../shared/session';
import { loadSessionInfo, loadSettings, resetAccountSession, resetFullSyncFailureCount, saveSettings } from '../../shared/storage';
import type { AppSettings, SessionInfo, SessionReportResult } from '../../shared/types';
import { clearAllAlarms, setupAlarms, syncAlarmsOnSettingsChange } from './alarms';
import { bgLogger } from './backgroundLogger';
import { cancelActiveSync, runSingleSync, startSync } from './syncRunner';
import { clearInnertubeContextCache } from './innertubeCache';
import { runAccountOperation } from './accountOperations';
import { hasPlusAccess } from './plusAccount';
import { settingsRequirePlus } from '../../shared/plusSettings';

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
      await resetAccountSession(newSession);
    }
    return { status: 'unchanged' };
  }

  bgLogger.info(
    'Session',
    'Active YouTube session changed.',
  );

  // Drain the previous run before changing the active routing or alarms.
  await cancelActiveSync();

  const sameAccount = typeof newSession.sessionIndex === 'number'
    && !!newSession.dataSyncId && newSession.dataSyncId === currentSession.dataSyncId;
  await resetAccountSession(newSession);
  await clearInnertubeContextCache();

  if (isSessionAnonymous(newSession)) {
    try { await clearAllAlarms(); }
    catch (error) { bgLogger.error('Alarms', 'Could not clear alarms after logout', error); }
    bgLogger.info('Session', 'User logged out. Playlist sync paused.');
    return { status: 'logged_out' };
  }

  const settings = await loadSettings();
  if (getSessionSyncBlockReason(newSession) || !settings.enabled) {
    try { await clearAllAlarms(); }
    catch (error) { bgLogger.error('Alarms', 'Could not clear alarms for an inactive session', error); }
    return { status: 'unchanged' };
  }

  try { await setupAlarms(sameAccount ? { preserveExisting: true } : undefined); }
  catch (error) { bgLogger.error('Alarms', 'Could not reconcile alarms after an account transition', error); }

  // The reporting tab requests an opportunistic Quick Sync after reading its cache.
  if (sameAccount) return { status: 'unchanged' };
  return { status: 'transitioned', session: newSession };
}

/** All preference writes go through the worker, including keyboard shortcuts. */
export function saveAccountSettings(dataSyncId: string, settings: AppSettings, syncChangedPlaylist = false): Promise<void> {
  return runAccountOperation(async () => {
    if (settingsRequirePlus(settings) && !await hasPlusAccess()) throw new Error('Plus access is required for this setting.');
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
        if (playlistChanged) await resetFullSyncFailureCount(dataSyncId);
        await syncAlarmsOnSettingsChange(dataSyncId, previous, settings);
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
        runSingleSync('quick', 'account-enabled', dataSyncId).catch(error => {
          bgLogger.error('Session', 'Initial sync after enabling this account failed', error);
        });
      }
    }
  });
}
