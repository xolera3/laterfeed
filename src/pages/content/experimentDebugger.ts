import { logger } from '../../shared/logger';
import {
  EXPERIMENT_PRESETS,
  type ExperimentOverrides,
  type ExperimentValue,
} from './experimentPresets';

export { EXPERIMENT_PRESETS, type ExperimentOverrides };

const STORAGE_KEY_EXPERIMENTS = 'yt_experiment_overrides';
export const YT_KEY_EXPERIMENT_FLAGS = 'EXPERIMENT_FLAGS';
export const YT_KEY_FORCED_FLAGS = 'EXPERIMENTS_FORCED_FLAGS';
export const YT_KEY_CANARY_STATE = 'CLIENT_CANARY_STATE';

const SYSTEM_CONFIG_KEYS: ReadonlySet<string> = new Set([YT_KEY_CANARY_STATE]);

/**
 * Splits overrides into pure experiment flags (for EXPERIMENT_FLAGS & EXPERIMENTS_FORCED_FLAGS)
 * and top-level system configuration properties (such as CLIENT_CANARY_STATE).
 */
function splitOverrides(overrides: ExperimentOverrides): {
  flags: ExperimentOverrides;
  systemConfigs: Record<string, unknown>;
} {
  const flags: ExperimentOverrides = {};
  const systemConfigs: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(overrides)) {
    if (SYSTEM_CONFIG_KEYS.has(key)) {
      systemConfigs[key] = val;
    } else {
      flags[key] = val;
    }
  }

  return { flags, systemConfigs };
}

export interface YtExperimentDebuggerOptions {
  /** Initial overrides to apply. */
  overrides?: ExperimentOverrides;
  /** Name of active preset if any. */
  activePreset?: string | null;
  /** Whether to persist overrides in localStorage (default: true). */
  persist?: boolean;
  /** localStorage key for persisted overrides (default: 'yt_experiment_overrides'). */
  storageKey?: string;
  /** Target window object (defaults to window). */
  targetWindow?: Window & typeof globalThis;
}

export interface YtExperimentDebuggerController {
  readonly activePreset: string | null;
  readonly overrides: ExperimentOverrides;
  preset(name: string): void;
  set(flagOrMap: string | ExperimentOverrides, value?: ExperimentValue): void;
  enable(flag: string): void;
  disable(flag: string): void;
  get(flag: string): unknown;
  search(query: string | RegExp): Record<string, unknown>;
  diff(): Record<string, { override: ExperimentValue; native: unknown }>;
  listPresets(): Record<string, ExperimentOverrides>;
  reset(): void;
  reload(): void;
  help(): void;
  status(): void;
  clearStorage(): void;
  destroy(): void;
}

declare global {
  interface Window {
    __ytExperiments?: YtExperimentDebuggerController;
    _ytConfigHacks?: Set<(config: unknown) => void>;
    ytcfg?: {
      data_?: Record<string, unknown>;
      d?: () => Record<string, unknown>;
      get?: (key: string, defaultValue?: unknown) => unknown;
      set?: (...args: unknown[]) => void;
      __ytwlHooked?: boolean;
    };
    yt?: {
      config_?: Record<string, unknown>;
    };
  }
}

interface PersistedState {
  activePreset: string | null;
  overrides: ExperimentOverrides;
}

function loadPersistedState(storageKey: string): PersistedState {
  if (typeof localStorage === 'undefined') {
    return { activePreset: null, overrides: {} };
  }
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { activePreset: null, overrides: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { activePreset: null, overrides: {} };

    return {
      activePreset: typeof parsed.activePreset === 'string' ? parsed.activePreset : null,
      overrides: parsed.overrides && typeof parsed.overrides === 'object' ? (parsed.overrides as ExperimentOverrides) : {},
    };
  } catch {
    return { activePreset: null, overrides: {} };
  }
}

function savePersistedState(storageKey: string, state: PersistedState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Gracefully handle storage quota or permissions issues
  }
}

// Global fallback store to maintain captured flags across multiple calls on the same window
let windowNativeFlagsMap = new WeakMap<Window | object, Record<string, unknown>>();

/**
 * Resets the windowNativeFlagsMap instance for test isolation.
 */
export function resetOriginalNativeFlagsForTesting(): void {
  windowNativeFlagsMap = new WeakMap<Window | object, Record<string, unknown>>();
}

/**
 * Captures native baseline values strictly for targeted keys that are actively
 * being overridden, avoiding O(total_flags) memory and iteration overhead.
 */
function recordNativeFlags(
  conf: Record<string, unknown>,
  store: Record<string, unknown>,
  keysToTrack?: Iterable<string>
): void {
  if (!keysToTrack) return;

  const expFlags = conf[YT_KEY_EXPERIMENT_FLAGS];
  const forcedFlags = conf[YT_KEY_FORCED_FLAGS];

  const expFlagsObj = expFlags && typeof expFlags === 'object' ? (expFlags as Record<string, unknown>) : null;
  const forcedFlagsObj = forcedFlags && typeof forcedFlags === 'object' ? (forcedFlags as Record<string, unknown>) : null;

  for (const key of keysToTrack) {
    if (key === YT_KEY_CANARY_STATE) {
      const canary = conf[YT_KEY_CANARY_STATE];
      if (typeof canary === 'string' && !(YT_KEY_CANARY_STATE in store)) {
        store[YT_KEY_CANARY_STATE] = canary;
      }
    } else if (!(key in store)) {
      if (expFlagsObj && key in expFlagsObj) {
        store[key] = expFlagsObj[key];
      } else if (forcedFlagsObj && key in forcedFlagsObj) {
        store[key] = forcedFlagsObj[key];
      }
    }
  }
}

/**
 * In-place merges forced experiment flags into YouTube config dictionaries.
 * System configs (like CLIENT_CANARY_STATE) are applied to root conf only.
 * Experiment flags are applied to both EXPERIMENT_FLAGS and EXPERIMENTS_FORCED_FLAGS
 * (which ensures Innertube network requests via TBS() forward them to the backend).
 */
export function applyExperimentOverrides(
  config: unknown,
  overrides: ExperimentOverrides
): void {
  if (!config || typeof config !== 'object') return;
  if (Object.keys(overrides).length === 0) return;

  const conf = config as Record<string, unknown>;
  const { flags, systemConfigs } = splitOverrides(overrides);
  const hasFlags = Object.keys(flags).length > 0;

  // Only apply flags if conf is an experiment config container
  const isFlagsContainer = YT_KEY_EXPERIMENT_FLAGS in conf || YT_KEY_FORCED_FLAGS in conf;

  if (isFlagsContainer && hasFlags) {
    if (conf[YT_KEY_EXPERIMENT_FLAGS] && typeof conf[YT_KEY_EXPERIMENT_FLAGS] === 'object') {
      Object.assign(conf[YT_KEY_EXPERIMENT_FLAGS] as Record<string, unknown>, flags);
    }
    if (!conf[YT_KEY_FORCED_FLAGS] || typeof conf[YT_KEY_FORCED_FLAGS] !== 'object') {
      conf[YT_KEY_FORCED_FLAGS] = {};
    }
    Object.assign(conf[YT_KEY_FORCED_FLAGS] as Record<string, unknown>, flags);
  }

  // Apply system configuration properties strictly to root config
  for (const [key, val] of Object.entries(systemConfigs)) {
    if (typeof val === 'string') {
      conf[key] = val;
    }
  }
}

let isNotifyingHacks = false;
function notifyConfigHacks(win: Window & typeof globalThis, config: unknown): void {
  if (isNotifyingHacks || !win._ytConfigHacks || !(win._ytConfigHacks instanceof Set)) return;
  isNotifyingHacks = true;
  try {
    for (const hook of win._ytConfigHacks) {
      try {
        hook(config);
      } catch {
        // Prevent external hook failures from breaking YouTube init
      }
    }
  } finally {
    isNotifyingHacks = false;
  }
}

/**
 * Attaches the early interceptor to window.ytcfg to ensure overrides are injected
 * whenever YouTube initializes or updates its configuration.
 */
export function hookYtcfg(
  win: Window & typeof globalThis,
  getOverrides: () => ExperimentOverrides,
  nativeStore: Record<string, unknown> = {}
): void {
  // 1. Hook community _ytConfigHacks Set
  try {
    win._ytConfigHacks = win._ytConfigHacks || new Set();
    win._ytConfigHacks.add((config: unknown) => {
      applyExperimentOverrides(config, getOverrides());
    });
  } catch {
    // ignore
  }

  function wrapYtcfgInstance(ytcfgInstance: NonNullable<Window['ytcfg']>): void {
    if (ytcfgInstance.__ytwlHooked) return;
    ytcfgInstance.__ytwlHooked = true;

    // Capture native flags immediately if data_ is already populated BEFORE first mutation
    const current = getOverrides();
    const activeKeys = Object.keys(current);
    if (activeKeys.length > 0) {
      if (ytcfgInstance.data_) {
        recordNativeFlags(ytcfgInstance.data_, nativeStore, activeKeys);
        applyExperimentOverrides(ytcfgInstance.data_, current);
      }
      if (typeof ytcfgInstance.d === 'function') {
        try {
          const d = ytcfgInstance.d();
          if (d) {
            recordNativeFlags(d, nativeStore, activeKeys);
            applyExperimentOverrides(d, current);
          }
        } catch {
          // ignore
        }
      }
    }

    // Wrap set() to capture native flags from YouTube's arguments and re-apply overrides
    const originalSet = ytcfgInstance.set;
    if (typeof originalSet === 'function') {
      ytcfgInstance.set = function (...args: unknown[]) {
        const activeOverrides = getOverrides();
        const activeOverrideKeys = Object.keys(activeOverrides);

        // Fast path: if no overrides are configured, avoid all capture/mutation overhead
        if (activeOverrideKeys.length === 0) {
          return originalSet.apply(this, args);
        }

        const [firstArg, secondArg] = args;

        // 1. Record native values strictly from YouTube's inbound arguments BEFORE mutation
        if (firstArg && typeof firstArg === 'object') {
          recordNativeFlags(firstArg as Record<string, unknown>, nativeStore, activeOverrideKeys);
          // Pre-mutate firstArg in-place so originalSet receives and writes overrides atomically
          applyExperimentOverrides(firstArg, activeOverrides);
        } else if (firstArg === YT_KEY_EXPERIMENT_FLAGS && secondArg && typeof secondArg === 'object') {
          recordNativeFlags({ [YT_KEY_EXPERIMENT_FLAGS]: secondArg }, nativeStore, activeOverrideKeys);
          const { flags } = splitOverrides(activeOverrides);
          if (Object.keys(flags).length > 0) {
            Object.assign(secondArg as Record<string, unknown>, flags);
          }
        } else if (firstArg === YT_KEY_CANARY_STATE && typeof secondArg === 'string') {
          recordNativeFlags({ [YT_KEY_CANARY_STATE]: secondArg }, nativeStore, activeOverrideKeys);
          const { systemConfigs } = splitOverrides(activeOverrides);
          if (YT_KEY_CANARY_STATE in systemConfigs && typeof systemConfigs[YT_KEY_CANARY_STATE] === 'string') {
            args[1] = systemConfigs[YT_KEY_CANARY_STATE];
          }
        }

        const result = originalSet.apply(this, args);

        // Re-apply active overrides to ytcfgInstance.data_ to guarantee persistence
        if (ytcfgInstance.data_) {
          applyExperimentOverrides(ytcfgInstance.data_, activeOverrides);
        }

        // Notify community hooks in _ytConfigHacks
        if (ytcfgInstance.data_) {
          notifyConfigHacks(win, firstArg && typeof firstArg === 'object' ? firstArg : ytcfgInstance.data_);
        }

        return result;
      };
    }
  }

  let currentYtcfg = win.ytcfg;
  if (currentYtcfg) {
    wrapYtcfgInstance(currentYtcfg);
  }

  try {
    const existingDesc = Object.getOwnPropertyDescriptor(win, 'ytcfg');
    if (existingDesc && !existingDesc.configurable) {
      if (win.ytcfg) wrapYtcfgInstance(win.ytcfg);
    } else {
      const prevGet = existingDesc?.get;
      const prevSet = existingDesc?.set;

      Object.defineProperty(win, 'ytcfg', {
        configurable: true,
        enumerable: true,
        get() {
          return prevGet ? prevGet.call(win) : currentYtcfg;
        },
        set(val: NonNullable<Window['ytcfg']>) {
          currentYtcfg = val;
          if (prevSet) {
            try {
              prevSet.call(win, val);
            } catch {
              // ignore
            }
          }
          if (val && typeof val === 'object') {
            wrapYtcfgInstance(val);
          }
        },
      });
    }
  } catch (err) {
    logger.debug('[YT-EXPERIMENTS] Property getter/setter on window.ytcfg could not be set', err);
  }

  // Also catch direct yt.config_ access if present
  if (win.yt?.config_) {
    const current = getOverrides();
    const activeKeys = Object.keys(current);
    if (activeKeys.length > 0) {
      recordNativeFlags(win.yt.config_, nativeStore, activeKeys);
      applyExperimentOverrides(win.yt.config_, current);
    }
  }
}

/**
 * Formats absent native values cleanly for console.table UX.
 */
function formatNativeDisplay(val: ExperimentValue, nativeVal: unknown): unknown {
  if (nativeVal !== undefined) return nativeVal;
  if (typeof val === 'boolean') return 'false (not present / default off)';
  if (typeof val === 'number') return '0 (not present / default 0)';
  if (typeof val === 'string') return '"" (not present / default empty)';
  return '(not present / default off)';
}

/**
 * Initializes the YouTube Experiment Debugger and attaches window.__ytExperiments.
 */
export function initYtExperimentDebugger(
  options: YtExperimentDebuggerOptions = {}
): YtExperimentDebuggerController {
  const win = options.targetWindow ?? (typeof window !== 'undefined' ? window : ({} as Window & typeof globalThis));
  const persist = options.persist ?? true;
  const storageKey = options.storageKey ?? STORAGE_KEY_EXPERIMENTS;

  // Retrieve or create per-window native flags store
  let nativeStore = windowNativeFlagsMap.get(win);
  if (!nativeStore) {
    nativeStore = {};
    windowNativeFlagsMap.set(win, nativeStore);
  }

  const saved = persist ? loadPersistedState(storageKey) : { activePreset: null, overrides: {} };
  let activePreset: string | null = options.activePreset !== undefined ? options.activePreset : saved.activePreset;
  let overrides: ExperimentOverrides = {
    ...saved.overrides,
    ...(options.overrides ?? {}),
  };

  const persistState = () => {
    if (!persist) return;
    savePersistedState(storageKey, { activePreset, overrides });
  };

  // Synchronously install early interceptor on ytcfg
  hookYtcfg(win, () => overrides, nativeStore);

  function getLiveFlags(): Record<string, unknown> {
    const fromGet = win.ytcfg?.get?.(YT_KEY_EXPERIMENT_FLAGS);
    if (fromGet && typeof fromGet === 'object') return fromGet as Record<string, unknown>;
    const fromData = win.ytcfg?.data_?.[YT_KEY_EXPERIMENT_FLAGS];
    if (fromData && typeof fromData === 'object') return fromData as Record<string, unknown>;
    const fromConfig = win.yt?.config_?.[YT_KEY_EXPERIMENT_FLAGS];
    if (fromConfig && typeof fromConfig === 'object') return fromConfig as Record<string, unknown>;
    return {};
  }

  function restoreNativeFlags(keysToRestore: string[]): void {
    const rawTargets: Array<Record<string, unknown> | undefined> = [
      win.ytcfg?.data_,
      win.yt?.config_,
    ];
    // Deduplicate valid target references to prevent redundant mutations on shared objects
    const targets = Array.from(new Set(rawTargets.filter((t): t is Record<string, unknown> => Boolean(t))));

    for (const target of targets) {

      const expFlags = target[YT_KEY_EXPERIMENT_FLAGS] as Record<string, unknown> | undefined;
      const forcedFlags = target[YT_KEY_FORCED_FLAGS] as Record<string, unknown> | undefined;

      for (const key of keysToRestore) {
        if (key === YT_KEY_CANARY_STATE) {
          if (YT_KEY_CANARY_STATE in nativeStore!) {
            target[YT_KEY_CANARY_STATE] = nativeStore![YT_KEY_CANARY_STATE];
          } else {
            target[YT_KEY_CANARY_STATE] = 'none';
          }
        } else {
          // Restore or delete from EXPERIMENT_FLAGS
          if (expFlags && typeof expFlags === 'object') {
            if (key in nativeStore!) {
              expFlags[key] = nativeStore![key];
            } else {
              delete expFlags[key];
            }
          }

          // Clean up EXPERIMENTS_FORCED_FLAGS
          if (forcedFlags && typeof forcedFlags === 'object') {
            delete forcedFlags[key];
          }
        }
      }
    }
  }

  const controller: YtExperimentDebuggerController = {
    get activePreset() {
      return activePreset;
    },
    get overrides() {
      return { ...overrides };
    },

    preset(name: string): void {
      const targetPreset = EXPERIMENT_PRESETS[name];
      if (!targetPreset) {
        logger.warn(`[YT-EXPERIMENTS] Unknown preset: "${name}". Available presets:`, Object.keys(EXPERIMENT_PRESETS));
        return;
      }
      // Revert flags from prior overrides that are not in target preset
      const currentKeys = Object.keys(overrides);
      const newKeys = new Set(Object.keys(targetPreset));
      const removedKeys = currentKeys.filter((k) => !newKeys.has(k));
      if (removedKeys.length > 0) {
        restoreNativeFlags(removedKeys);
      }

      // Capture native baseline for target preset keys before applying
      const liveFlags = getLiveFlags();
      for (const k of Object.keys(targetPreset)) {
        if (!(k in nativeStore!)) {
          if (k === YT_KEY_CANARY_STATE) {
            const canary = win.ytcfg?.data_?.[YT_KEY_CANARY_STATE]
              ?? win.ytcfg?.get?.(YT_KEY_CANARY_STATE)
              ?? 'none';
            nativeStore![YT_KEY_CANARY_STATE] = canary;
          } else if (k in liveFlags) {
            nativeStore![k] = liveFlags[k];
          }
        }
      }

      activePreset = name;
      overrides = { ...targetPreset };
      persistState();
      if (win.ytcfg?.data_) {
        applyExperimentOverrides(win.ytcfg.data_, overrides);
      }
      logger.log(`[YT-EXPERIMENTS] Activated preset: "${name}". Reload page (location.reload()) to apply to YouTube.`);
    },

    set(flagOrMap: string | ExperimentOverrides, value?: ExperimentValue): void {
      const keysToRecord: string[] = [];
      if (typeof flagOrMap === 'string') {
        if (value === undefined) {
          logger.warn(`[YT-EXPERIMENTS] Value required when setting flag "${flagOrMap}"`);
          return;
        }
        keysToRecord.push(flagOrMap);
        overrides[flagOrMap] = value;
      } else if (flagOrMap && typeof flagOrMap === 'object') {
        for (const [k, v] of Object.entries(flagOrMap)) {
          if (v !== undefined) {
            keysToRecord.push(k);
            overrides[k] = v;
          }
        }
      }

      // Capture native baseline before overwriting if not already stored
      const liveFlags = getLiveFlags();
      for (const k of keysToRecord) {
        if (!(k in nativeStore!)) {
          if (k === YT_KEY_CANARY_STATE) {
            const canary = win.ytcfg?.data_?.[YT_KEY_CANARY_STATE]
              ?? win.ytcfg?.get?.(YT_KEY_CANARY_STATE)
              ?? 'none';
            nativeStore![YT_KEY_CANARY_STATE] = canary;
          } else if (k in liveFlags) {
            nativeStore![k] = liveFlags[k];
          }
        }
      }

      activePreset = null; // Marked as custom
      persistState();
      if (win.ytcfg?.data_) {
        applyExperimentOverrides(win.ytcfg.data_, overrides);
      }
      logger.log('[YT-EXPERIMENTS] Updated overrides. Reload page to apply changes.', overrides);
    },

    enable(flag: string): void {
      controller.set(flag, true);
    },

    disable(flag: string): void {
      controller.set(flag, false);
    },

    get(flag: string): unknown {
      const isOverridden = flag in overrides;
      let nativeVal: unknown;
      if (flag === YT_KEY_CANARY_STATE) {
        nativeVal = nativeStore![YT_KEY_CANARY_STATE]
          ?? win.ytcfg?.get?.(YT_KEY_CANARY_STATE)
          ?? (win.ytcfg?.data_ as Record<string, unknown> | undefined)?.[YT_KEY_CANARY_STATE]
          ?? 'none';
      } else if (flag in nativeStore!) {
        nativeVal = nativeStore![flag];
      } else {
        const liveFlags = getLiveFlags();
        nativeVal = isOverridden ? undefined : liveFlags[flag];
      }

      const effective = isOverridden ? overrides[flag] : nativeVal;
      logger.log(`[YT-EXPERIMENTS] Flag "${flag}":`, {
        effective,
        isOverridden,
        native: nativeVal,
        override: isOverridden ? overrides[flag] : undefined,
      });
      return effective;
    },

    search(query: string | RegExp): Record<string, unknown> {
      const flags: Record<string, unknown> = { ...getLiveFlags(), ...nativeStore };
      if (YT_KEY_CANARY_STATE in nativeStore!) {
        flags[YT_KEY_CANARY_STATE] = nativeStore![YT_KEY_CANARY_STATE];
      }
      const matches: Record<string, unknown> = {};
      const regex = query instanceof RegExp ? new RegExp(query.source, query.flags.replace('g', '')) : null;
      const queryLower = typeof query === 'string' ? query.toLowerCase() : '';

      for (const [key, val] of Object.entries(flags)) {
        const isMatch = regex ? regex.test(key) : key.toLowerCase().includes(queryLower);
        if (isMatch) {
          matches[key] = val;
        }
      }

      const matchCount = Object.keys(matches).length;
      logger.log(`[YT-EXPERIMENTS] Found ${matchCount} flag(s) matching "${String(query)}":`);
      if (typeof console !== 'undefined' && console.table && matchCount > 0 && matchCount <= 50) {
        console.table(matches);
      } else {
        logger.log(matches);
      }
      return matches;
    },

    diff(): Record<string, { override: ExperimentValue; native: unknown }> {
      const diffMap: Record<string, { override: ExperimentValue; native: unknown }> = {};
      const displayMap: Record<string, { override: ExperimentValue; native: unknown }> = {};

      const overrideEntries = Object.entries(overrides);
      if (overrideEntries.length === 0) {
        logger.log('[YT-EXPERIMENTS] No active experiment overrides configured.');
        return diffMap;
      }

      for (const [key, val] of overrideEntries) {
        let nativeVal: unknown;
        if (key === YT_KEY_CANARY_STATE) {
          nativeVal = YT_KEY_CANARY_STATE in nativeStore!
            ? nativeStore![YT_KEY_CANARY_STATE]
            : 'none';
        } else if (key in nativeStore!) {
          nativeVal = nativeStore![key];
        } else {
          // If the key is an active override and was not captured in nativeStore,
          // YouTube never natively supplied this flag on the page.
          nativeVal = undefined;
        }

        // Only include actual differences
        const isDifferent = val !== nativeVal;
        if (isDifferent) {
          diffMap[key] = {
            override: val,
            native: nativeVal,
          };
          displayMap[key] = {
            override: val,
            native: formatNativeDisplay(val, nativeVal),
          };
        }
      }

      const diffCount = Object.keys(diffMap).length;
      if (diffCount === 0) {
        logger.log(`[YT-EXPERIMENTS] No flags differ from native YouTube values (${overrideEntries.length} active override(s) match native).`);
      } else {
        logger.log(`[YT-EXPERIMENTS] Active overrides vs Native (${diffCount} altered of ${overrideEntries.length} configured):`);
        if (typeof console !== 'undefined' && console.table) {
          console.table(displayMap);
        } else {
          logger.log(diffMap);
        }
      }
      return diffMap;
    },

    listPresets(): Record<string, ExperimentOverrides> {
      logger.log('[YT-EXPERIMENTS] Available Presets:', EXPERIMENT_PRESETS);
      return EXPERIMENT_PRESETS;
    },

    reset(): void {
      restoreNativeFlags(Object.keys(overrides));
      activePreset = null;
      overrides = {};
      persistState();
      logger.log('[YT-EXPERIMENTS] Cleared all experiment overrides and restored in-memory flags.');
    },

    reload(): void {
      if (typeof win.location?.reload === 'function') {
        win.location.reload();
      }
    },

    help(): void {
      logger.log(`[YT-EXPERIMENTS Console Guide]
Commands:
  window.__ytExperiments.preset(name)     - Activate preset ('canary', 'classic', 'performance', 'grid_compact', 'grid_spacious', 'continuations_migration')
  window.__ytExperiments.set(flag, val)   - Set individual flag override
  window.__ytExperiments.enable(flag)     - Shorthand for set(flag, true)
  window.__ytExperiments.disable(flag)    - Shorthand for set(flag, false)
  window.__ytExperiments.get(flag)        - Get effective, native, and override value of flag
  window.__ytExperiments.search(query)    - Search flags by substring or /regex/
  window.__ytExperiments.diff()           - Show table of active overrides vs YouTube native values
  window.__ytExperiments.status()         - Display current controller status and flag counts
  window.__ytExperiments.reset()          - Clear all overrides and restore native YouTube flags
  window.__ytExperiments.reload()         - Reload page to apply changes to YouTube (location.reload())
  window.__ytExperiments.listPresets()    - List all available presets and their flags
  window.__ytExperiments.clearStorage()   - Clear persisted overrides from localStorage`);
    },

    status(): void {
      const liveFlagCount = Object.keys(getLiveFlags()).length;
      logger.log('[YT-EXPERIMENTS Status]', {
        activePreset: activePreset || '(none/custom)',
        overrideCount: Object.keys(overrides).length,
        overrides,
        totalNativeFlagsAvailable: liveFlagCount,
        totalNativeFlagsCaptured: Object.keys(nativeStore).length,
      });
    },

    clearStorage(): void {
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(storageKey);
          logger.log('[YT-EXPERIMENTS] Persisted storage cleared.');
        } catch {
          // ignore
        }
      }
    },

    destroy(): void {
      if (win.__ytExperiments === controller) {
        delete win.__ytExperiments;
      }
      windowNativeFlagsMap.delete(win);
    },
  };

  if (typeof win !== 'undefined') {
    win.__ytExperiments = controller;
  }

  // Print helpful startup notice in console if active overrides exist
  if (Object.keys(overrides).length > 0) {
    logger.log(`[YT-EXPERIMENTS] Active overrides (${Object.keys(overrides).length} flags, preset: ${activePreset || 'custom'}). Type window.__ytExperiments.status() to inspect.`);
  }

  return controller;
}
