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
  /** Whether to persist state in localStorage across page reloads (default: true). */
  persist?: boolean;
  /** Storage key used for persisting state in localStorage (default: 'yt_debug_config'). */
  storageKey?: string;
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
  clearStorage(): void;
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

const YT_DEBUG_STORAGE_KEY = 'yt_debug_config';

type SerializedPattern = string | string[] | { __isRegex: true; source: string; flags: string };

function serializePattern(
  pattern: string | string[] | RegExp | EventFilterPredicate | undefined
): SerializedPattern | null | undefined {
  if (pattern === undefined || typeof pattern === 'function') {
    return null;
  }
  if (pattern instanceof RegExp) {
    return { __isRegex: true, source: pattern.source, flags: pattern.flags };
  }
  return pattern;
}

function deserializePattern(raw: unknown): string | string[] | RegExp | undefined {
  if (typeof raw === 'string' || Array.isArray(raw)) {
    return raw;
  }
  if (
    raw &&
    typeof raw === 'object' &&
    '__isRegex' in raw &&
    (raw as { __isRegex: unknown }).__isRegex === true &&
    'source' in raw &&
    typeof (raw as { source: unknown }).source === 'string'
  ) {
    const regObj = raw as { source: string; flags?: unknown };
    const flags = typeof regObj.flags === 'string' ? regObj.flags : '';
    try {
      return new RegExp(regObj.source, flags);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function loadPersistedOptions(storageKey: string): Partial<YtEventDebuggerOptions> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};

    const options: Partial<YtEventDebuggerOptions> = {};
    if (typeof parsed.enabled === 'boolean') options.enabled = parsed.enabled;
    if (typeof parsed.logObject === 'boolean') options.logObject = parsed.logObject;
    if (Array.isArray(parsed.eventTypes) && parsed.eventTypes.every((e: unknown) => typeof e === 'string')) {
      options.eventTypes = parsed.eventTypes;
    }
    if ('filter' in parsed) {
      options.filter = deserializePattern(parsed.filter);
    }
    if ('exclude' in parsed) {
      options.exclude = deserializePattern(parsed.exclude);
    }

    return options;
  } catch {
    return {};
  }
}

function savePersistedOptions(
  storageKey: string,
  config: {
    enabled: boolean;
    filter?: string | string[] | RegExp | EventFilterPredicate;
    exclude?: string | string[] | RegExp | EventFilterPredicate;
    logObject: boolean;
    eventTypes: string[];
  }
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const data: Record<string, unknown> = {
      enabled: config.enabled,
      logObject: config.logObject,
      eventTypes: config.eventTypes,
      filter: serializePattern(config.filter),
      exclude: serializePattern(config.exclude),
    };
    localStorage.setItem(storageKey, JSON.stringify(data));
  } catch {
    // Ignore storage quota or security errors gracefully
  }
}

/**
 * Attaches capture-phase event listeners and exposes a dynamic controller to window.__ytDebug.
 */
export function initYtEventDebugger(
  initialOptions: YtEventDebuggerOptions = DEFAULT_DEBUGGER_OPTIONS
): YtEventDebuggerController {
  const persist = initialOptions.persist ?? true;
  const storageKey = initialOptions.storageKey ?? YT_DEBUG_STORAGE_KEY;
  const saved = persist ? loadPersistedOptions(storageKey) : {};

  const config: Required<Pick<YtEventDebuggerOptions, 'enabled' | 'logObject' | 'eventTypes' | 'persist' | 'storageKey'>> & {
    filter?: string | string[] | RegExp | EventFilterPredicate;
    exclude?: string | string[] | RegExp | EventFilterPredicate;
    target?: EventTarget;
  } = {
    persist,
    storageKey,
    enabled: saved.enabled ?? initialOptions.enabled ?? DEFAULT_DEBUGGER_OPTIONS.enabled ?? false,
    filter: saved.filter !== undefined ? saved.filter : (initialOptions.filter ?? DEFAULT_DEBUGGER_OPTIONS.filter ?? ''),
    exclude: saved.exclude !== undefined ? saved.exclude : (initialOptions.exclude ?? DEFAULT_DEBUGGER_OPTIONS.exclude),
    logObject: saved.logObject ?? initialOptions.logObject ?? DEFAULT_DEBUGGER_OPTIONS.logObject ?? true,
    eventTypes: saved.eventTypes ?? initialOptions.eventTypes ?? DEFAULT_DEBUGGER_OPTIONS.eventTypes ?? DEFAULT_EVENT_TYPES,
    target: initialOptions.target ?? (typeof window !== 'undefined' ? window : undefined),
  };

  const persistState = () => {
    if (!config.persist) return;
    savePersistedOptions(config.storageKey, config);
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
    set enabled(val: boolean) {
      config.enabled = val;
      persistState();
    },

    get filter() { return config.filter; },
    set filter(val: string | string[] | RegExp | EventFilterPredicate | undefined) {
      config.filter = val;
      persistState();
    },

    get exclude() { return config.exclude; },
    set exclude(val: string | string[] | RegExp | EventFilterPredicate | undefined) {
      config.exclude = val;
      persistState();
    },

    get logObject() { return config.logObject; },
    set logObject(val: boolean) {
      config.logObject = val;
      persistState();
    },

    get eventTypes() { return config.eventTypes; },
    set eventTypes(val: string[]) {
      config.eventTypes = val;
      detachListeners();
      attachListeners();
      persistState();
    },

    enable(filter?: string | string[] | RegExp | EventFilterPredicate, exclude?: string | string[] | RegExp | EventFilterPredicate) {
      config.enabled = true;
      if (filter !== undefined) config.filter = filter;
      if (exclude !== undefined) config.exclude = exclude;
      persistState();
      logger.log('[YT-DEBUG] Debugger enabled', { filter: config.filter, exclude: config.exclude, logObject: config.logObject });
    },

    disable() {
      config.enabled = false;
      persistState();
      logger.log('[YT-DEBUG] Debugger disabled');
    },

    configure(options: Partial<YtEventDebuggerOptions>) {
      if (options.enabled !== undefined) config.enabled = options.enabled;
      if (options.filter !== undefined) config.filter = options.filter;
      if (options.exclude !== undefined) config.exclude = options.exclude;
      if (options.logObject !== undefined) config.logObject = options.logObject;
      if (options.eventTypes !== undefined) {
        config.eventTypes = options.eventTypes;
        detachListeners();
        attachListeners();
      }
      persistState();
    },

    status() {
      logger.log('[YT-DEBUG Status]', {
        enabled: config.enabled,
        filter: config.filter || '(all)',
        exclude: config.exclude,
        logObject: config.logObject,
        eventTypes: config.eventTypes,
        persisted: config.persist,
      });
    },

    clearStorage() {
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(config.storageKey);
          logger.log('[YT-DEBUG] Persisted storage cleared');
        } catch {
          // ignore
        }
      }
    },

    destroy() {
      detachListeners();
      if (config.persist && typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(config.storageKey);
        } catch {
          // ignore
        }
      }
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
