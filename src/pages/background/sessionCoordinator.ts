/** Coordinates session state transitions, preemption of in-flight syncs, and alarms. */

import { isSameSession, isSessionAnonymous } from '../../shared/session';
import { loadSessionInfo, resetAccountSession } from '../../shared/storage';
import type { SessionInfo, SessionReportResult } from '../../shared/types';
import { clearAllAlarms, setupAlarms } from './alarms';
import { bgLogger } from './backgroundLogger';
import { cancelActiveSync, runSingleSync } from './syncRunner';
import { clearInnertubeContextCache } from './innertubeCache';

export const SESSION_CHANGE_FULL_SYNC_ALARM_NAME = 'yt-wl-install-full-sync';
export const SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES = 0.5;

export async function handleSessionReport(
  newSession: SessionInfo,
): Promise<SessionReportResult> {
  const currentSession = await loadSessionInfo();

  if (isSameSession(currentSession, newSession)) {
    return { status: 'unchanged' };
  }

  bgLogger.info(
    'Session',
    `Session transition detected: from ${JSON.stringify(currentSession)} to ${JSON.stringify(newSession)}`,
  );

  // 1. Stop any in-flight request before replacing the account-scoped cache.
  await cancelActiveSync();

  // 2. Atomic storage reset (clear old cache & save new session info)
  await resetAccountSession(newSession);
  await clearInnertubeContextCache();

  // 3. Branch: Logout vs Login/Switch
  if (isSessionAnonymous(newSession)) {
    await clearAllAlarms();
    bgLogger.info('Session', 'User logged out. Alarms cleared, cache wiped.');
    return { status: 'logged_out' };
  }

  // 4. Setup periodic alarms and schedule a full sync for 30s later
  await setupAlarms();
  await chrome.alarms.create(SESSION_CHANGE_FULL_SYNC_ALARM_NAME, {
    delayInMinutes: SESSION_CHANGE_FULL_SYNC_DELAY_MINUTES,
  });

  // 5. Fire immediate quick sync for the new account
  runSingleSync('quick', 'session-switch').catch((err) => {
    bgLogger.error('Session', 'Post-switch initial quick sync failed', err);
  });

  return { status: 'transitioned', session: newSession };
}
