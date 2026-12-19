import { LOG_EVENT, emit } from '../../shared/bridge';
import { createLogEntry } from '../../shared/logFormatter';
import { isDetailedLoggingEnabled, logger } from '../../shared/logger';
import type { ModifyContext } from './feedModifier';

const log = logger.withContext('Feed');
const issues = {
  'page-interception-failed': ['error', 'Page interception failed; native dispatch continues.'],
  'action-interception-failed': ['error', 'Action interception failed; native dispatch continues.'],
  'lifecycle-failed': ['error', 'Feed lifecycle callback failed; native dispatch continues.'],
  'response-modification-failed': ['error', 'Feed modification failed.'],
  'continuation-modification-failed': ['error', 'Native continuation modification failed.'],
  'synthetic-continuation-failed': ['error', 'Saved feed continuation failed.'],
  'ad-filter-failed': ['error', 'Feed ad filtering failed.'],
  'video-injection-failed': ['error', 'Saved video injection failed.'],
  'full-feed-target-missing': ['warn', 'Saved feed has no supported continuation target; pagination unavailable.'],
  'unsupported-home': ['warn', 'Home payload is unsupported; feed interception paused until a supported publication.'],
  'bridge-not-ready': ['warn', 'Bridge was not ready at Home publication; this publication stays native.'],
  'bootstrap-unavailable': ['warn', 'Bootstrap property is not configurable; using page publication only.'],
  'bootstrap-interception-failed': ['error', 'Bootstrap interception failed; using page publication only.'],
  'horizontal-row-capture-failed': ['warn', 'Saved row capture failed; feed processing continues.'],
  'horizontal-row-unavailable': ['warn', 'Saved row omitted; native feed preserved.'],
  'full-feed-search-unavailable': ['warn', 'Saved search toolbar omitted; feed preserved.'],
  'full-feed-reload-rejected': ['warn', 'Native grid did not confirm the saved feed update.'],
  'experiments-read-failed': ['warn', 'Live experiment diagnostics unavailable.'],
} as const;

type FeedIssue = keyof typeof issues;
export type HorizontalRowFailureReason =
  | 'native-grid-unavailable'
  | 'native-geometry-unavailable'
  | 'native-card-unavailable'
  | 'card-readiness-timeout'
  | 'native-row-removed'
  | 'native-reload-rejected'
  | 'row-render-failed';
// A finite vocabulary bounds both console output and persistent writes per document.
// Recovery/retry is controlled by the feed lifecycle, never by logging.
const reported = new Set<FeedIssue>();

export function traceFeed(...args: unknown[]): void {
  log.debug(...args);
}

/** First occurrence per issue/document, using only extension-selected metadata. */
export function reportFeedIssue(
  code: FeedIssue,
  context?: ModifyContext,
  error?: unknown,
  reason?: HorizontalRowFailureReason,
): void {
  if (reported.has(code)) return;
  reported.add(code);
  const [level, description] = issues[code];
  let state = '';
  try {
    if (context) {
      const mode = context.bridgeData?.settings.displayMode;
      const modeLabel = mode === 'first-row' || mode === 'mixed' || mode === 'first-row-and-mixed' || mode === 'full-feed'
        ? mode : 'unavailable';
      const offset = context.feedSession.fullFeedOffset;
      const offsetLabel = Number.isSafeInteger(offset) && offset >= 0 ? offset : 'unavailable';
      state = ` page=${context.currentPage === 'home' ? 'home' : 'unknown'} mode=${modeLabel} bridge=${!!context.bridgeData} topic=${!!context.feedSession.isNativeChipActive} target=${!!context.feedSession.targetId} offset=${offsetLabel}`;
    }
  } catch {
    // Faulty page accessors must not break the error boundary that is reporting them.
    state = ' state=unavailable';
  }
  // Never serialize exception messages/stacks: they can contain page data or URLs.
  const errorType = error instanceof TypeError ? 'TypeError'
    : error instanceof RangeError ? 'RangeError'
      : error instanceof Error ? 'Error' : error === undefined ? undefined : 'UnknownError';
  const safeReason = code === 'horizontal-row-unavailable' || code === 'full-feed-search-unavailable'
    ? reason : undefined;
  const message = `[${code}] ${description}${safeReason ? ` reason=${safeReason}` : ''}${state}${errorType ? ` error=${errorType}` : ''}`;
  log[level](message);
  if (isDetailedLoggingEnabled()) log.debug(code, error);
  emit(LOG_EVENT, createLogEntry('Feed', level, message));
}
