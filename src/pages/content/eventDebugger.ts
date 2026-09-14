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
  /** Whether to intercept and log ytd-app.resolveCommand calls (default: true). */
  hookCommands?: boolean;
  /** Explicit app element or prototype with resolveCommand (defaults to document.querySelector('ytd-app')). */
  appElement?: { resolveCommand?: (command: unknown, context?: unknown) => unknown };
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
  hookCommands: boolean;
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
  'yt-report-interaction',
  'yt-set-client-context',
  'yt-open-video-preview-action',
  'yt-terminate-video-preview-action',
  'yt-rich-grid-resize-observed',
  'yt-forward-redux-action-to-live-chat-iframe',
  'ytd-update-elements-per-row-action',
  'yt-store-grafted-ve-action',
  'ytd-log-youthere-nav',
  'yt-stop-old-player',
  'ytd-update-grid-state-action',
];

const DEFAULT_EVENT_TYPES = [
  'yt-action',
  'yt-navigate',
  'yt-navigate-start',
  'yt-navigate-finish',
  'yt-navigate-error',
  'yt-page-data-fetched',
  'yt-page-type-changed',
  'yt-service-request-sent',
  'yt-service-request-completed',
  'yt-service-request-error',
  'yt-visibility-refresh',
  'yt-renderer-update',
  'yt-user-activity',
  'yt-pause-active-page-context',
  'yt-prepare-page-dispose',
  'yt-guide-toggle',
  'yt-playlist-data-updated',
  'yt-load-next-continuation',
];

/** Default options for the debugger (disabled by default; shows all events except noisy ones when enabled). */
export const DEFAULT_DEBUGGER_OPTIONS: YtEventDebuggerOptions = {
  enabled: false,
  filter: '',
  exclude: DEFAULT_EXCLUDE_FILTER,
  logObject: true,
  eventTypes: DEFAULT_EVENT_TYPES,
  hookCommands: true,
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
 * Extracts the primary command name from a Kevlar command object.
 */
export function extractCommandName(command: unknown): string {
  if (!command || typeof command !== 'object') return 'command';
  const keys = Object.keys(command).filter(
    k => k !== 'commandMetadata' && k !== 'clickTrackingParams'
  );
  return keys.length > 0 ? keys[0] : 'command';
}

/**
 * Checks whether a command payload matches the given pattern.
 */
export function matchesCommandPattern(
  commandName: string,
  command: unknown,
  pattern?: string | string[] | RegExp | EventFilterPredicate
): boolean {
  if (pattern === undefined || pattern === '') return false;

  if (typeof pattern === 'function') {
    return pattern(commandName, command);
  }

  let jsonStr = '';
  try {
    if (typeof command === 'object' && command !== null) {
      jsonStr = JSON.stringify(command);
    }
  } catch {
    jsonStr = '';
  }

  if (pattern instanceof RegExp) {
    return pattern.test(commandName) || (jsonStr !== '' && pattern.test(jsonStr));
  }

  if (Array.isArray(pattern)) {
    if (pattern.length === 0) return false;
    return pattern.some(
      item => commandName.includes(item) || (jsonStr !== '' && jsonStr.includes(item))
    );
  }

  return commandName.includes(pattern) || (jsonStr !== '' && jsonStr.includes(pattern));
}

/**
 * Checks whether a given command matches the configured filter and is not excluded.
 */
export function isCommandMatchingFilter(
  commandName: string,
  command: unknown,
  filter?: string | string[] | RegExp | EventFilterPredicate,
  exclude?: string | string[] | RegExp | EventFilterPredicate
): boolean {
  if (exclude && matchesCommandPattern(commandName, command, exclude)) {
    return false;
  }

  if (filter === undefined || filter === '') {
    return true;
  }

  return matchesCommandPattern(commandName, command, filter);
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
    if (typeof parsed.hookCommands === 'boolean') options.hookCommands = parsed.hookCommands;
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
    hookCommands: boolean;
  }
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const data: Record<string, unknown> = {
      enabled: config.enabled,
      logObject: config.logObject,
      eventTypes: config.eventTypes,
      hookCommands: config.hookCommands,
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

  const config: Required<Pick<YtEventDebuggerOptions, 'enabled' | 'logObject' | 'eventTypes' | 'hookCommands' | 'persist' | 'storageKey'>> & {
    filter?: string | string[] | RegExp | EventFilterPredicate;
    exclude?: string | string[] | RegExp | EventFilterPredicate;
    target?: EventTarget;
    appElement?: { resolveCommand?: (command: unknown, context?: unknown) => unknown };
  } = {
    persist,
    storageKey,
    enabled: saved.enabled ?? initialOptions.enabled ?? DEFAULT_DEBUGGER_OPTIONS.enabled ?? false,
    filter: saved.filter !== undefined ? saved.filter : (initialOptions.filter ?? DEFAULT_DEBUGGER_OPTIONS.filter ?? ''),
    exclude: saved.exclude !== undefined ? saved.exclude : (initialOptions.exclude ?? DEFAULT_DEBUGGER_OPTIONS.exclude),
    logObject: saved.logObject ?? initialOptions.logObject ?? DEFAULT_DEBUGGER_OPTIONS.logObject ?? true,
    eventTypes: saved.eventTypes ?? initialOptions.eventTypes ?? DEFAULT_DEBUGGER_OPTIONS.eventTypes ?? DEFAULT_EVENT_TYPES,
    hookCommands: saved.hookCommands ?? initialOptions.hookCommands ?? DEFAULT_DEBUGGER_OPTIONS.hookCommands ?? true,
    target: initialOptions.target ?? (typeof window !== 'undefined' ? window : undefined),
    appElement: initialOptions.appElement,
  };

  const persistState = () => {
    if (!config.persist) return;
    savePersistedOptions(config.storageKey, config);
  };

  const hookedTargets = new Map<{ resolveCommand?: unknown }, (command: unknown, context?: unknown) => unknown>();

  const hookCommandTarget = (
    target: { resolveCommand?: (command: unknown, context?: unknown) => unknown } | null | undefined
  ) => {
    if (!target || typeof target.resolveCommand !== 'function' || hookedTargets.has(target)) {
      return;
    }

    const orig = target.resolveCommand;
    const wrapped = function (this: unknown, command: unknown, context?: unknown) {
      if (config.enabled && config.hookCommands) {
        const commandName = extractCommandName(command);
        if (isCommandMatchingFilter(commandName, command, config.filter, config.exclude)) {
          const label = `[YT-DEBUG] command (${commandName}):`;
          if (config.logObject) {
            logger.debug(label, { command, context });
          } else {
            logger.debug(label, { commandName });
          }
        }
      }
      return orig.apply(this, [command, context]);
    };

    hookedTargets.set(target, orig);
    target.resolveCommand = wrapped;
  };

  const tryHookResolveCommand = (
    candidate?: { resolveCommand?: (command: unknown, context?: unknown) => unknown } | null
  ) => {
    if (!config.hookCommands) return;

    if (candidate) hookCommandTarget(candidate);
    if (config.appElement) hookCommandTarget(config.appElement);

    if (typeof window !== 'undefined') {
      const kevlar = (window as unknown as { default_kevlar_base?: Record<string, unknown> }).default_kevlar_base;
      if (kevlar && typeof kevlar === 'object') {
        for (const key of Object.keys(kevlar)) {
          try {
            const item = kevlar[key] as {
              prototype?: { resolveCommand?: (command: unknown, context?: unknown) => unknown };
              instance?: { resolveCommand?: (command: unknown, context?: unknown) => unknown };
              resolveCommand?: (command: unknown, context?: unknown) => unknown;
            } | undefined;
            if (!item) continue;
            if (item.prototype && typeof item.prototype.resolveCommand === 'function') {
              hookCommandTarget(item.prototype);
            }
            if (item.instance && typeof item.instance.resolveCommand === 'function') {
              hookCommandTarget(item.instance);
            }
            if (typeof item.resolveCommand === 'function') {
              hookCommandTarget(item);
            }
          } catch {
            // Ignore restricted properties safely
          }
        }
      }

      if (typeof document !== 'undefined') {
        const app = document.querySelector('ytd-app') as { resolveCommand?: (command: unknown, context?: unknown) => unknown } | null;
        if (app) hookCommandTarget(app);
      }
    }
  };

  const unhookResolveCommand = () => {
    for (const [target, orig] of hookedTargets.entries()) {
      (target as { resolveCommand?: (command: unknown, context?: unknown) => unknown }).resolveCommand = orig;
    }
    hookedTargets.clear();
  };

  tryHookResolveCommand();

  const onActivity = () => {
    tryHookResolveCommand();
  };
  if (config.target && typeof config.target.addEventListener === 'function') {
    config.target.addEventListener('attached', onActivity);
    config.target.addEventListener('pointerdown', onActivity, { passive: true } as AddEventListenerOptions);
  }

  if (typeof customElements !== 'undefined' && typeof customElements.whenDefined === 'function') {
    customElements.whenDefined('ytd-app').then(() => {
      const ctor = customElements.get('ytd-app');
      if (ctor?.prototype && typeof ctor.prototype.resolveCommand === 'function') {
        tryHookResolveCommand(ctor.prototype);
      } else {
        tryHookResolveCommand();
      }
    }).catch(() => {});
  }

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
    if (config.target && typeof config.target.removeEventListener === 'function') {
      for (const [type, handler] of handlers.entries()) {
        config.target.removeEventListener(type, handler, { capture: true });
      }
      config.target.removeEventListener('attached', onActivity);
      config.target.removeEventListener('pointerdown', onActivity);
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

    get hookCommands() { return config.hookCommands; },
    set hookCommands(val: boolean) {
      config.hookCommands = val;
      if (val) {
        tryHookResolveCommand();
      } else {
        unhookResolveCommand();
      }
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
      if (options.hookCommands !== undefined) {
        config.hookCommands = options.hookCommands;
        if (options.hookCommands) {
          tryHookResolveCommand();
        } else {
          unhookResolveCommand();
        }
      }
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
        hookCommands: config.hookCommands,
        commandsHooked: hookedTargets.size > 0,
        commandsHookedCount: hookedTargets.size,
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
      unhookResolveCommand();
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
