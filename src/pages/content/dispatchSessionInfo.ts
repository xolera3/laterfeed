import { SESSION_INFO_EVENT, emit } from '../../shared/bridge';
import type { YtWindow } from '../../shared/types';
import { logger } from '../../shared/logger';

const win = window as unknown as YtWindow;

function dispatchSessionInfo(): void {
  const ytcfg = win.ytcfg;
  if (!ytcfg) {
    logger.warn('window.ytcfg is undefined — cannot extract session info.');
    return;
  }

  const sessionIndex = ytcfg.get('SESSION_INDEX');
  const delegatedSessionId = ytcfg.get('DELEGATED_SESSION_ID');

  emit(SESSION_INFO_EVENT, { 
    sessionIndex: sessionIndex ?? undefined, 
    delegatedSessionId: delegatedSessionId ?? undefined 
  });
  logger.log('Dispatched session info:', { sessionIndex, delegatedSessionId });
}

export function initSessionTracking(): void {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', dispatchSessionInfo);
  } else {
    dispatchSessionInfo();
  }
}
