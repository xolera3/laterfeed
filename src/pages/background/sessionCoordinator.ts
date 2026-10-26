/** Coordinates session state transitions, preemption of in-flight syncs, and alarms. */

import { getSessionSyncBlockReason, isSameSession, isSessionAnonymous } from '../../shared/session';
import { loadSessionInfo, loadSettings, resetAccountSession, resetFullSyncFailureCount, saveSettings } from '../../shared/storage';
import type { AppSettings, SessionInfo, SessionReportResult } from '../../shared/types';
import { clearAllAlarms, setupAlarms, syncAlarmsOnSettingsChange } from './alarms';
import { bgLogger } from './backgroundLogger';
import { cancelActiveSync, runSingleSync } from './syncRunner';
import { clearInnertubeContextCache } from './innertubeCache';
import { runAccountOperation } from './accountOperations';

export const SESSION_CHANGE_FULL_SYNC_ALARM_NAME = 'yt-wl-install-full-sync';
export const SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES = 0.5;

export function handleSessionReport(
  newSession: SessionInfo,
): Promise<SessionReportResult> {
  return runAccountOperation(() => transitionSession(newSession));
}

async function transitionSession(newSession: SessionInfo): Promise<SessionReportResult> {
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
    await clearAllAlarms();
    bgLogger.info('Session', 'User logged out. Alarms cleared, cache wiped.');
    return { status: 'logged_out' };
  }

  const settings = await loadSettings();
  if (getSessionSyncBlockReason(newSession) || !settings.enabled) {
    await clearAllAlarms();
    return { status: 'unchanged' };
  }

  if (sameAccount) {
    await setupAlarms();
    return { status: 'unchanged' };
  }

  // 4. Setup periodic alarms and schedule a full sync for 30s later
  await setupAlarms();
  await chrome.alarms.create(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
    delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
  });

  // 5. Fire immediate quick sync for the new account
  runSingleSync('quick', 'session-switch', newSession.dataSyncId).catch((err) => {
    bgLogger.error('Session', 'Post-switch initial quick sync failed', err);
  });

  return { status: 'transitioned', session: newSession };
}

/** All preference writes go through the worker, including keyboard shortcuts. */
export function saveAccountSettings(dataSyncId: string, settings: AppSettings): Promise<void> {
  return runAccountOperation(async () => {
    const session = await loadSessionInfo();
    const active = session.dataSyncId === dataSyncId;
    const previous = active ? await loadSettings() : null;
    if (previous && (!settings.enabled || previous.playlistId !== settings.playlistId || previous.maxVideos !== settings.maxVideos)) {
      await cancelActiveSync();
    }
    await saveSettings(settings, dataSyncId);
    if (previous) {
      if (previous.playlistId !== settings.playlistId) await resetFullSyncFailureCount();
      await syncAlarmsOnSettingsChange(previous, settings);
      if (!previous.enabled && settings.enabled) {
        await chrome.alarms.create(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
          delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
        });
        runSingleSync('quick', 'account-enabled', dataSyncId).catch(error => {
          bgLogger.error('Session', 'Initial sync after enabling this account failed', error);
        });
      }
    }
  });
}
