import { logger } from '../../shared/logger';

const MAX_RECORDS = 350;
const FOLLOW_UP_DELAYS = [0, 250] as const;
const watchedEvents = [
  'yt-navigate-start',
  'yt-navigate-finish',
  'yt-navigate-cache',
  'yt-history-pop',
  'yt-page-data-fetched',
  'yt-page-data-updated',
  'yt-action',
] as const;

type ObjectRecord = Record<string, unknown>;
let recordCount = 0;
let active: AbortController | undefined;
const timers = new Set<number>();
let identities = new WeakMap<object, number>();
declare global {
  interface Window {
    __ytFeedDiagnostics?: { start: () => void; stop: () => void; readonly active: boolean };
  }
}
let nextIdentity = 0;
function identity(value: unknown): number | undefined {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return undefined;
  let id = identities.get(value);
  if (id === undefined) { id = ++nextIdentity; identities.set(value, id); }
  return id;
}

function isObjectRecord(value: unknown): value is ObjectRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function object(value: unknown): ObjectRecord | undefined {
  return isObjectRecord(value) ? value : undefined;
}

function at(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    const record = object(current);
    if (!record) return undefined;
    current = record[key];
  }
  return current;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function keys(value: unknown): string[] {
  const record = object(value);
  return record ? Object.keys(record).slice(0, 60) : [];
}

function responseSummary(response: unknown): ObjectRecord {
  const contents = at(response, 'contents', 'twoColumnBrowseResultsRenderer');
  const tabs = array(at(contents, 'tabs'));
  const richGridTabs = tabs.flatMap(tab => {
    const renderer = at(tab, 'tabRenderer', 'content', 'richGridRenderer');
    return renderer === undefined ? [] : [renderer];
  });
  const actionNames = ['onResponseReceivedActions', 'onResponseReceivedEndpoints', 'onResponseReceivedCommands'] as const;
  const continuationItems = actionNames.flatMap(name => array(at(response, name))).map(item => ({
    keys: keys(item),
    append: keys(at(item, 'appendContinuationItemsAction')),
    reload: keys(at(item, 'reloadContinuationItemsCommand')),
    targetId: at(item, 'appendContinuationItemsAction', 'targetId')
      ?? at(item, 'reloadContinuationItemsCommand', 'targetId'),
    itemCount: array(at(item, 'appendContinuationItemsAction', 'continuationItems')).length
      || array(at(item, 'reloadContinuationItemsCommand', 'continuationItems')).length
      || undefined,
  }));
  return {
    keys: keys(response),
    tabs: tabs.length,
    richGridTabs: richGridTabs.length,
    grids: richGridTabs.map(grid => ({ keys: keys(grid), items: array(at(grid, 'contents')).length, arrayId: identity(at(grid, 'contents')) })),
    actionCounts: Object.fromEntries(actionNames.map(name => [name, array(at(response, name)).length])),
    continuations: continuationItems,
    cacheMetadataKeys: keys(at(response, 'cacheMetadata')),
    isCacheHit: at(response, 'cacheMetadata', 'isCacheHit'),
    maxAgeSeconds: at(response, 'responseContext', 'maxAgeSeconds'),
  };
}

function domSummary(): ObjectRecord {
  const browse = document.querySelector('ytd-browse[page-subtype="home"]');
  const grid = browse?.querySelector('ytd-rich-grid-renderer') ?? null;
  const customElement = (value: Element | null): ObjectRecord => {
    return {
      present: value !== null,
      id: identity(value),
      hidden: value?.hasAttribute('hidden') ?? false,
      dataKeys: keys(at(value, 'data')),
      dataCount: array(at(at(value, 'data'), 'contents')).length,
      arrayId: identity(at(value, 'data', 'contents')),
      cachedArrayId: identity(at(value, 'cachedContents')),
      cachedCount: array(at(value, 'cachedContents')).length,
      expirationTime: at(value, 'data', 'expirationTime'),
      maxAgeSeconds: at(value, 'data', 'response', 'responseContext', 'maxAgeSeconds'),
      onYtPageDataFetched: typeof at(value, 'onYtPageDataFetched'),
      pageMethodId: identity(at(value, 'onYtPageDataFetched')),
      onYtActionBoundListener_: typeof at(value, 'onYtActionBoundListener_'),
      actionMethodId: identity(at(value, 'onYtActionBoundListener_')),
    };
  };
  return {
    isHome: location.pathname === '/',
    cards: document.querySelectorAll('ytd-rich-item-renderer').length,
    app: customElement(document.querySelector('ytd-app')),
    browse: customElement(browse),
    grid: customElement(grid),
    selectedChipIndex: Array.from(browse?.querySelectorAll('yt-chip-cloud-chip-renderer') ?? [])
      .findIndex(el => el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true'),
  };
}

function eventSummary(event: Event): ObjectRecord {
  const detail = at(event, 'detail');
  const response = at(detail, 'pageData', 'response');
  const actionName = at(detail, 'actionName');
  return {
    type: event.type,
    actionName: typeof actionName === 'string' ? actionName.slice(0, 80) : undefined,
    detailKeys: keys(detail),
    response: response === undefined ? undefined : responseSummary(response),
    args: array(at(detail, 'args')).slice(0, 1).map(arg => responseSummary({ onResponseReceivedActions: [arg] })),
  };
}

function emit(stage: string, detail?: unknown, state?: unknown): void {
  if (!active || recordCount >= MAX_RECORDS) return;
  try {
    const data = {
      n: ++recordCount,
      time: new Date().toISOString(),
      path: location.pathname,
      stage: stage.slice(0, 100),
      detail: detail === undefined ? undefined : isObjectRecord(detail) && typeof detail.type === 'string'
        ? detail
        : responseSummary(at(detail, 'pageData', 'response') ?? detail),
      state,
      dom: domSummary(),
    };
    logger.withContext('FeedDiag').debug(JSON.stringify(data));
    if (recordCount >= MAX_RECORDS) stop();
  } catch (error) {
    try {
      logger.withContext('FeedDiag').warn(JSON.stringify({ stage: 'diagnostic-error', name: error instanceof Error ? error.name : 'UnknownError' }));
    } catch { /* Diagnostics must never affect page behavior. */ }
  }
}

export function recordFeedDiagnostic(stage: string, detail?: unknown, state?: unknown): void {
  emit(stage, detail, state);
}

export function initFeedLifecycleDiagnostics(): void {
  window.__ytFeedDiagnostics = { start, stop, get active() { return !!active; } };
}

function stop(): void {
  active?.abort();
  active = undefined;
  for (const timer of timers) window.clearTimeout(timer);
  timers.clear();
  identities = new WeakMap();
}

function start(): void {
  if (active) return;
  active = new AbortController();
  recordCount = 0;
  nextIdentity = 0;
  const signal = active.signal;
  for (const type of watchedEvents) {
    window.addEventListener(type, event => {
      try {
        const summary = eventSummary(event);
        if (type === 'yt-action') {
          const action = summary.actionName;
          if (typeof action !== 'string' || !/(chip|select|deselect|reload|append|show-reload)/i.test(action)) return;
        }
        emit(`event:${type}`, summary);
        if (active && (type === 'yt-navigate-finish' || type === 'yt-page-data-fetched' || (type === 'yt-action' && typeof summary.actionName === 'string' && /chip|select|deselect/i.test(summary.actionName)))) {
          for (const delay of FOLLOW_UP_DELAYS) {
            const timer = window.setTimeout(() => {
              timers.delete(timer);
              emit(`followup:${type}:${delay}`);
            }, delay);
            timers.add(timer);
          }
        }
      } catch (error) {
        emit('event-handler-error', { name: error instanceof Error ? error.name : 'UnknownError' });
      }
    }, { capture: true, signal });
  }
}
