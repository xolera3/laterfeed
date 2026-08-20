import { logger } from '../../shared/logger';

export type EventFilterPredicate = (eventName: string, detail?: unknown, evt?: Event) => boolean;

export interface YtEventDebuggerOptions {
  /** Master switch to enable or disable event debugging (default: true). */
  enabled?: boolean;
  /**
   * Filter pattern or predicate to match against event names or action names (detail.actionName).
   * - string: partial/exact match against eventName or detail.actionName. Empty string '' = match all.
   * - string[]: matches any of the specified names.
   * - RegExp: regex test against eventName or detail.actionName.
   * - function: custom predicate returning boolean.
   * - undefined / empty string: matches all events (default: '').
   */
  filter?: string | string[] | RegExp | EventFilterPredicate;
  /**
   * Exclusion filter to ignore noisy/unwanted events or action names.
   * If an event matches this pattern, it will NOT be logged.
   */
  exclude?: string | string[] | RegExp | EventFilterPredicate;
  /** Whether to log the full event object (default: true). */
  logObject?: boolean;
  /** DOM event types to listen for (defaults to all known YouTube events). */
  eventTypes?: string[];
  /** Target element to attach listeners to (defaults to window). */
  target?: EventTarget;
}

export interface YtEventDebuggerController {
  enabled: boolean;
  filter: string | string[] | RegExp | EventFilterPredicate | undefined;
  exclude: string | string[] | RegExp | EventFilterPredicate | undefined;
  logObject: boolean;
  eventTypes: string[];
  enable(filter?: string | string[] | RegExp | EventFilterPredicate, exclude?: string | string[] | RegExp | EventFilterPredicate): void;
  disable(): void;
  configure(options: Partial<YtEventDebuggerOptions>): void;
  status(): void;
  destroy(): void;
}

declare global {
  interface Window {
    __ytDebug?: YtEventDebuggerController;
  }
}

export const DEFAULT_EXCLUDE_FILTER = [
  'yt-user-activity',
  'yt-pause-active-page-context',
  'yt-prepare-page-dispose',
  'yt-visibility-refresh',
  'yt-service-request-sent',
  'yt-service-request-completed',
  'yt-report-interaction',
  'yt-set-client-context',
  'yt-open-video-preview-action',
  'yt-terminate-video-preview-action',
  'yt-show-reload-ui-command',
  'yt-rich-grid-resize-observed',
  'yt-forward-redux-action-to-live-chat-iframe',
  'ytd-update-elements-per-row-action',
  'yt-store-grafted-ve-action',
  'ytd-log-youthere-nav',
  'yt-stop-old-player',
  'ytd-update-active-endpoint-action',
  'ytd-update-grid-state-action',
];

const DEFAULT_EVENT_TYPES = [
  'yt-action',
  'yt-navigate-start',
  'yt-navigate-finish',
  'yt-page-data-fetched',
  'yt-page-type-changed',
  'yt-service-request-sent',
  'yt-service-request-completed',
  'yt-visibility-refresh',
  'yt-renderer-update',
  'yt-user-activity',
  'yt-pause-active-page-context',
  'yt-prepare-page-dispose',
];

/** Default options for the debugger (disabled by default; shows all events except noisy ones when enabled). */
export const DEFAULT_DEBUGGER_OPTIONS: YtEventDebuggerOptions = {
  enabled: false,
  filter: '',
  exclude: DEFAULT_EXCLUDE_FILTER,
  logObject: true,
  eventTypes: DEFAULT_EVENT_TYPES,
};

/**
 * Checks whether an event/action name matches the given pattern.
 */
export function matchesPattern(
  eventName: string,
  evt: Event,
  pattern?: string | string[] | RegExp | EventFilterPredicate
): boolean {
  if (pattern === undefined || pattern === '') return false;

  const detail = 'detail' in evt ? (evt as CustomEvent).detail : undefined;
  const actionName =
    detail && typeof detail === 'object' && 'actionName' in detail && typeof detail.actionName === 'string'
      ? detail.actionName
      : undefined;

  if (typeof pattern === 'function') {
    return pattern(eventName, detail, evt);
  }

  if (pattern instanceof RegExp) {
    return pattern.test(eventName) || (actionName !== undefined && pattern.test(actionName));
  }

  if (Array.isArray(pattern)) {
    if (pattern.length === 0) return false;
    return pattern.some(item => eventName.includes(item) || (actionName !== undefined && actionName.includes(item)));
  }

  return eventName.includes(pattern) || (actionName !== undefined && actionName.includes(pattern));
}

/**
 * Checks whether a given event matches the configured inclusion filter and is not excluded.
 */
export function isEventMatchingFilter(
  eventName: string,
  evt: Event,
  filter?: string | string[] | RegExp | EventFilterPredicate,
  exclude?: string | string[] | RegExp | EventFilterPredicate
): boolean {
  if (exclude && matchesPattern(eventName, evt, exclude)) {
    return false;
  }

  if (filter === undefined || filter === '') {
    return true;
  }

  return matchesPattern(eventName, evt, filter);
}

/**
 * Attaches capture-phase event listeners and exposes a dynamic controller to window.__ytDebug.
 */
export function initYtEventDebugger(
  initialOptions: YtEventDebuggerOptions = DEFAULT_DEBUGGER_OPTIONS
): YtEventDebuggerController {
  const config: Required<Pick<YtEventDebuggerOptions, 'enabled' | 'logObject' | 'eventTypes'>> & {
    filter?: string | string[] | RegExp | EventFilterPredicate;
    exclude?: string | string[] | RegExp | EventFilterPredicate;
    target?: EventTarget;
  } = {
    enabled: initialOptions.enabled ?? DEFAULT_DEBUGGER_OPTIONS.enabled ?? false,
    filter: initialOptions.filter ?? DEFAULT_DEBUGGER_OPTIONS.filter ?? '',
    exclude: initialOptions.exclude ?? DEFAULT_DEBUGGER_OPTIONS.exclude,
    logObject: initialOptions.logObject ?? DEFAULT_DEBUGGER_OPTIONS.logObject ?? true,
    eventTypes: initialOptions.eventTypes ?? DEFAULT_DEBUGGER_OPTIONS.eventTypes ?? DEFAULT_EVENT_TYPES,
    target: initialOptions.target ?? (typeof window !== 'undefined' ? window : undefined),
  };

  const handlers = new Map<string, EventListener>();

  const attachListeners = () => {
    if (!config.target) return;
    for (const type of config.eventTypes) {
      if (handlers.has(type)) continue;

      const handler: EventListener = (evt: Event) => {
        if (!config.enabled) return;
        if (!isEventMatchingFilter(type, evt, config.filter, config.exclude)) return;

        const detail = 'detail' in evt ? (evt as CustomEvent).detail : undefined;
        const actionName =
          detail && typeof detail === 'object' && 'actionName' in detail && typeof detail.actionName === 'string'
            ? detail.actionName
            : undefined;

        const label = actionName ? `[YT-DEBUG] ${type} (${actionName}):` : `[YT-DEBUG] ${type}:`;

        if (config.logObject) {
          logger.debug(label, evt);
        } else {
          logger.debug(label, { eventName: type, actionName });
        }
      };

      config.target.addEventListener(type, handler, { capture: true });
      handlers.set(type, handler);
    }
  };

  const detachListeners = () => {
    if (!config.target) return;
    for (const [type, handler] of handlers.entries()) {
      config.target.removeEventListener(type, handler, { capture: true });
    }
    handlers.clear();
  };

  attachListeners();

  const controller: YtEventDebuggerController = {
    get enabled() { return config.enabled; },
    set enabled(val: boolean) { config.enabled = val; },

    get filter() { return config.filter; },
    set filter(val: string | string[] | RegExp | EventFilterPredicate | undefined) { config.filter = val; },

    get exclude() { return config.exclude; },
    set exclude(val: string | string[] | RegExp | EventFilterPredicate | undefined) { config.exclude = val; },

    get logObject() { return config.logObject; },
    set logObject(val: boolean) { config.logObject = val; },

    get eventTypes() { return config.eventTypes; },
    set eventTypes(val: string[]) {
      config.eventTypes = val;
      detachListeners();
      attachListeners();
    },

    enable(filter?: string | string[] | RegExp | EventFilterPredicate, exclude?: string | string[] | RegExp | EventFilterPredicate) {
      config.enabled = true;
      if (filter !== undefined) config.filter = filter;
      if (exclude !== undefined) config.exclude = exclude;
      logger.log('[YT-DEBUG] Debugger enabled', { filter: config.filter, exclude: config.exclude, logObject: config.logObject });
    },

    disable() {
      config.enabled = false;
      logger.log('[YT-DEBUG] Debugger disabled');
    },

    configure(options: Partial<YtEventDebuggerOptions>) {
      if (options.enabled !== undefined) config.enabled = options.enabled;
      if (options.filter !== undefined) config.filter = options.filter;
      if (options.exclude !== undefined) config.exclude = options.exclude;
      if (options.logObject !== undefined) config.logObject = options.logObject;
      if (options.eventTypes !== undefined) this.eventTypes = options.eventTypes;
    },

    status() {
      logger.log('[YT-DEBUG Status]', {
        enabled: config.enabled,
        filter: config.filter || '(all)',
        exclude: config.exclude,
        logObject: config.logObject,
        eventTypes: config.eventTypes,
      });
    },

    destroy() {
      detachListeners();
      if (typeof window !== 'undefined' && window.__ytDebug === controller) {
        delete window.__ytDebug;
      }
    }
  };

  if (typeof window !== 'undefined') {
    window.__ytDebug = controller;
  }

  return controller;
}
