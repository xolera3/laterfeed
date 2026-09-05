import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  initYtExperimentDebugger,
  applyExperimentOverrides,
  hookYtcfg,
  EXPERIMENT_PRESETS,
  resetOriginalNativeFlagsForTesting,
  YT_KEY_EXPERIMENT_FLAGS,
  YT_KEY_FORCED_FLAGS,
  YT_KEY_CANARY_STATE,
} from './experimentDebugger';
import { logger } from '../../shared/logger';

describe('experimentDebugger', () => {
  beforeEach(() => {
    localStorage.clear();
    resetOriginalNativeFlagsForTesting();
    vi.restoreAllMocks();
  });

  describe('applyExperimentOverrides', () => {
    it('applies overrides to EXPERIMENT_FLAGS and EXPERIMENTS_FORCED_FLAGS in place', () => {
      const config = {
        EXPERIMENT_FLAGS: {
          flag_a: false,
          flag_b: 'default',
        },
        EXPERIMENTS_FORCED_FLAGS: {
          flag_a: false,
        },
      };

      applyExperimentOverrides(config, {
        flag_a: true,
        flag_c: 42,
      });

      expect(config.EXPERIMENT_FLAGS).toEqual({
        flag_a: true,
        flag_b: 'default',
        flag_c: 42,
      });
      expect(config.EXPERIMENTS_FORCED_FLAGS).toEqual({
        flag_a: true,
        flag_c: 42,
      });
    });

    it('auto-initializes EXPERIMENTS_FORCED_FLAGS when missing on an experiment config', () => {
      const config: Record<string, unknown> = {
        EXPERIMENT_FLAGS: {
          web_test_flag: false,
        },
      };

      applyExperimentOverrides(config, {
        web_test_flag: true,
      });

      expect(config[YT_KEY_FORCED_FLAGS]).toBeDefined();
      expect(config[YT_KEY_FORCED_FLAGS]).toEqual({
        web_test_flag: true,
      });
      expect((config[YT_KEY_EXPERIMENT_FLAGS] as Record<string, unknown>).web_test_flag).toBe(true);
    });

    it('strictly isolates CLIENT_CANARY_STATE from experiment flag containers', () => {
      const config: Record<string, unknown> = {
        EXPERIMENT_FLAGS: {
          web_test_flag: false,
        },
        CLIENT_CANARY_STATE: 'none',
      };

      applyExperimentOverrides(config, {
        web_test_flag: true,
        CLIENT_CANARY_STATE: 'canary',
      });

      // CLIENT_CANARY_STATE applied to root config only
      expect(config.CLIENT_CANARY_STATE).toBe('canary');

      // Must NOT be placed into EXPERIMENT_FLAGS or EXPERIMENTS_FORCED_FLAGS
      expect(config.EXPERIMENT_FLAGS).toEqual({ web_test_flag: true });
      expect(config.EXPERIMENTS_FORCED_FLAGS).toEqual({ web_test_flag: true });
    });

    it('does not create EXPERIMENTS_FORCED_FLAGS on unrelated non-flag objects', () => {
      const unrelated: Record<string, unknown> = {
        INNERTUBE_CONTEXT: { client: {} },
      };

      applyExperimentOverrides(unrelated, {
        web_test_flag: true,
      });

      expect(unrelated[YT_KEY_FORCED_FLAGS]).toBeUndefined();
      expect(unrelated[YT_KEY_EXPERIMENT_FLAGS]).toBeUndefined();
    });

    it('handles non-object or missing flags gracefully', () => {
      expect(() => applyExperimentOverrides(null, { a: true })).not.toThrow();
      expect(() => applyExperimentOverrides(undefined, { a: true })).not.toThrow();
      expect(() => applyExperimentOverrides({}, { a: true })).not.toThrow();
    });
  });

  describe('hookYtcfg', () => {
    it('wraps ytcfg.set to re-apply overrides after YouTube loads flags (1-arg object)', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: { original_flag: 'old' },
            EXPERIMENTS_FORCED_FLAGS: {},
          },
          set: vi.fn(function (this: any, ...args: any[]) {
            if (args[0] && typeof args[0] === 'object') {
              Object.assign(this.data_, args[0]);
            }
          }),
        },
      } as any;

      hookYtcfg(mockWin, () => ({ forced_flag: true }));

      // Immediately applied
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.forced_flag).toBe(true);

      // YouTube calls set with new flags later
      mockWin.ytcfg.set({
        EXPERIMENT_FLAGS: {
          original_flag: 'updated',
          forced_flag: false, // Attempt to overwrite
        },
      });

      // Wrapped set should re-apply overrides
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.forced_flag).toBe(true);
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.original_flag).toBe('updated');
    });

    it('wraps ytcfg.set to re-apply overrides in 2-arg call (key, value)', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {},
          },
          set: vi.fn(function (this: any, ...args: any[]) {
            if (args[0] === 'EXPERIMENT_FLAGS' && typeof args[1] === 'object') {
              this.data_.EXPERIMENT_FLAGS = { ...args[1] };
            }
          }),
        },
      } as any;

      hookYtcfg(mockWin, () => ({ custom_forced: true }));

      mockWin.ytcfg.set('EXPERIMENT_FLAGS', {
        native_flag: 123,
        custom_forced: false,
      });

      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.native_flag).toBe(123);
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.custom_forced).toBe(true);
    });

    it('registers a callback in window._ytConfigHacks and notifies other hooks on set', () => {
      const mockWin = {} as any;
      const otherHook = vi.fn();
      hookYtcfg(mockWin, () => ({ test_flag: true }));

      expect(mockWin._ytConfigHacks).toBeInstanceOf(Set);
      mockWin._ytConfigHacks.add(otherHook);

      const fakeConfig = { EXPERIMENT_FLAGS: { other: 1 } };
      for (const fn of mockWin._ytConfigHacks) {
        if (fn !== otherHook) fn(fakeConfig);
      }
      expect(fakeConfig.EXPERIMENT_FLAGS).toEqual({
        other: 1,
        test_flag: true,
      });
    });

    it('intercepts window.ytcfg property assignment when YouTube defines it later', () => {
      const mockWin = {} as any;
      hookYtcfg(mockWin, () => ({ late_flag: true }));

      const ytcfgInstance = {
        data_: {
          EXPERIMENT_FLAGS: { existing: false },
        },
        set: vi.fn(),
      };

      // YouTube inline script assigns to window.ytcfg
      mockWin.ytcfg = ytcfgInstance;

      expect(mockWin.ytcfg).toBe(ytcfgInstance);
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.late_flag).toBe(true);
    });

    it('pre-mutates firstArg in place so inbound object has overrides and EXPERIMENTS_FORCED_FLAGS', () => {
      const inboundCaptured: any[] = [];
      const mockWin = {
        ytcfg: {
          data_: {},
          set: vi.fn(function (this: any, ...args: any[]) {
            inboundCaptured.push(JSON.parse(JSON.stringify(args[0])));
          }),
        },
      } as any;

      hookYtcfg(mockWin, () => ({ test_flag: true }));

      const ytInboundPayload: Record<string, any> = {
        EXPERIMENT_FLAGS: { test_flag: false, other: 123 },
      };

      mockWin.ytcfg.set(ytInboundPayload);

      // Verify the object passed into originalSet ALREADY had the overrides
      expect(inboundCaptured[0].EXPERIMENT_FLAGS.test_flag).toBe(true);
      expect(inboundCaptured[0].EXPERIMENTS_FORCED_FLAGS.test_flag).toBe(true);
      // And original object in memory was mutated in place
      expect(ytInboundPayload.EXPERIMENT_FLAGS.test_flag).toBe(true);
      expect(ytInboundPayload.EXPERIMENTS_FORCED_FLAGS.test_flag).toBe(true);
    });

    it('pre-mutates secondArg in 2-arg ytcfg.set call for EXPERIMENT_FLAGS', () => {
      const inboundFlagsObj: Record<string, any> = { custom_flag: false, native_val: 456 };
      let capturedValueDuringSet: any = null;
      const mockWin = {
        ytcfg: {
          data_: {},
          set: vi.fn(function (this: any, ...args: any[]) {
            capturedValueDuringSet = { ...args[1] };
          }),
        },
      } as any;

      hookYtcfg(mockWin, () => ({ custom_flag: true }));

      mockWin.ytcfg.set('EXPERIMENT_FLAGS', inboundFlagsObj);

      expect(capturedValueDuringSet.custom_flag).toBe(true);
      expect(inboundFlagsObj.custom_flag).toBe(true);
    });
  });

  describe('initYtExperimentDebugger & Controller API', () => {
    it('initializes with empty overrides by default', () => {
      const mockWin = {} as any;
      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      expect(controller.activePreset).toBeNull();
      expect(controller.overrides).toEqual({});
      expect(mockWin.__ytExperiments).toBe(controller);

      controller.destroy();
      expect(mockWin.__ytExperiments).toBeUndefined();
    });

    it('activates canary preset and applies to ytcfg', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {},
          },
          set: vi.fn(),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      controller.preset('canary');

      expect(controller.activePreset).toBe('canary');
      expect(controller.overrides).toEqual(EXPERIMENT_PRESETS.canary);
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.web_enable_cow_rich_item_renderer).toBe(true);
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.enable_lockup_redesign).toBe(true);

      controller.destroy();
    });

    it('warns on unknown preset and preserves current state', () => {
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const controller = initYtExperimentDebugger({ persist: false });

      controller.preset('non_existent');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Unknown preset'),
        expect.any(Array)
      );
      expect(controller.activePreset).toBeNull();

      controller.destroy();
    });

    it('allows setting individual flags and marks preset as custom', () => {
      const controller = initYtExperimentDebugger({ persist: false });

      controller.preset('canary');
      expect(controller.activePreset).toBe('canary');

      controller.set('custom_flag', true);
      expect(controller.activePreset).toBeNull();
      expect(controller.overrides.custom_flag).toBe(true);
      expect(controller.overrides.web_enable_cow_rich_item_renderer).toBe(true);

      controller.destroy();
    });

    it('allows setting a map of flags', () => {
      const controller = initYtExperimentDebugger({ persist: false });

      controller.set({
        flag_1: 'val1',
        flag_2: 123,
      });

      expect(controller.overrides).toEqual({
        flag_1: 'val1',
        flag_2: 123,
      });

      controller.destroy();
    });

    it('provides enable and disable shorthands for boolean flags', () => {
      const controller = initYtExperimentDebugger({ persist: false });

      controller.enable('feature_x');
      expect(controller.overrides.feature_x).toBe(true);

      controller.disable('feature_x');
      expect(controller.overrides.feature_x).toBe(false);

      controller.destroy();
    });

    it('provides reload shorthand calling win.location.reload', () => {
      const reloadMock = vi.fn();
      const mockWin = {
        location: { reload: reloadMock },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      controller.reload();
      expect(reloadMock).toHaveBeenCalledTimes(1);

      controller.destroy();
    });

    it('provides help method printing cheat sheet to console logger', () => {
      const logSpy = vi.spyOn(logger, 'log').mockImplementation(() => {});
      const controller = initYtExperimentDebugger({ persist: false });

      controller.help();
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[YT-EXPERIMENTS Console Guide]'));

      controller.destroy();
    });

    it('activates continuations_migration preset and applies to ytcfg', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {},
          },
          set: vi.fn(),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      controller.preset('continuations_migration');
      expect(controller.activePreset).toBe('continuations_migration');
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.browse_reload_continuations_migration_home).toBe(true);
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.browse_next_continuations_migration_playlist).toBe(true);

      controller.destroy();
    });

    it('gets effective flag value and preserves original native in report', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: { native_only: 'hello', overridden: 'native_val' },
          },
          get: (key: string) => {
            if (key === 'EXPERIMENT_FLAGS') {
              return mockWin.ytcfg.data_.EXPERIMENT_FLAGS;
            }
            return undefined;
          },
          set: vi.fn(),
        },
      } as any;

      const logSpy = vi.spyOn(logger, 'log').mockImplementation(() => {});
      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        overrides: { overridden: 'forced_val' },
        persist: false,
      });

      expect(controller.get('native_only')).toBe('hello');
      expect(controller.get('overridden')).toBe('forced_val');
      expect(controller.get('unknown_flag')).toBeUndefined();

      // Ensure get() logged the TRUE native value, not the overridden one
      expect(logSpy).toHaveBeenCalledWith(
        '[YT-EXPERIMENTS] Flag "overridden":',
        expect.objectContaining({
          effective: 'forced_val',
          isOverridden: true,
          native: 'native_val',
          override: 'forced_val',
        })
      );

      controller.destroy();
    });

    it('searches flags using string substring or RegExp (even with /g flag)', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              web_enable_cow_rich_item_renderer: true,
              web_enable_cow_rich_shelf_renderer: true,
              kevlar_should_maintain_stable_list: false,
              other_flag: 123,
            },
          },
          get: (key: string) => {
            if (key === 'EXPERIMENT_FLAGS') {
              return mockWin.ytcfg.data_.EXPERIMENT_FLAGS;
            }
            return undefined;
          },
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      const substringMatches = controller.search('cow_rich');
      expect(substringMatches).toEqual({
        web_enable_cow_rich_item_renderer: true,
        web_enable_cow_rich_shelf_renderer: true,
      });

      // Test regex with /g flag to ensure stateful lastIndex doesn't skip matches
      const regexMatches = controller.search(/cow_rich/g);
      expect(regexMatches).toEqual({
        web_enable_cow_rich_item_renderer: true,
        web_enable_cow_rich_shelf_renderer: true,
      });

      controller.destroy();
    });

    it('diffs active overrides against native flags and filters out identical values', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              flag_a: false,
              flag_b: 'native',
              flag_identical: true,
            },
            CLIENT_CANARY_STATE: 'none',
          },
          get: (key: string) => {
            if (key === 'EXPERIMENT_FLAGS') {
              return mockWin.ytcfg.data_.EXPERIMENT_FLAGS;
            }
            if (key === 'CLIENT_CANARY_STATE') {
              return mockWin.ytcfg.data_.CLIENT_CANARY_STATE;
            }
            return undefined;
          },
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        overrides: {
          flag_a: true,
          flag_identical: true, // Should be omitted from diff because override === native
          flag_c: 'new_override',
          CLIENT_CANARY_STATE: 'canary',
        },
        persist: false,
      });

      const diff = controller.diff();
      expect(diff).toEqual({
        flag_a: { override: true, native: false },
        flag_c: { override: 'new_override', native: undefined },
        CLIENT_CANARY_STATE: { override: 'canary', native: 'none' },
      });
      // Ensure identical value was NOT included in diff
      expect(diff.flag_identical).toBeUndefined();

      controller.destroy();
    });

    it('accurately computes diff even after subsequent ytcfg.set calls from YouTube', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              native_existing: 'native_val',
            },
          },
          set: vi.fn(function (this: any, ...args: any[]) {
            if (args[0] && typeof args[0] === 'object') {
              Object.assign(this.data_, args[0]);
            }
          }),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        overrides: {
          rich_grid_default_max_items_per_row: 6,
          native_existing: 'overridden_val',
        },
        persist: false,
      });

      // YouTube makes repeated ytcfg.set calls during page lifecycle
      mockWin.ytcfg.set({ INNERTUBE_CONTEXT: { client: {} } });
      mockWin.ytcfg.set({ EXPERIMENT_FLAGS: { another_native: true } });

      const diff = controller.diff();
      expect(diff).toEqual({
        rich_grid_default_max_items_per_row: { override: 6, native: undefined },
        native_existing: { override: 'overridden_val', native: 'native_val' },
      });

      controller.destroy();
    });

    it('resets all overrides, clears preset, and restores in-memory flags', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              flag_to_revert: 'original',
            },
          },
          set: vi.fn(),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        overrides: {
          flag_to_revert: 'overridden',
          injected_flag: true,
        },
        activePreset: 'canary',
        persist: false,
      });

      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.flag_to_revert).toBe('overridden');
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.injected_flag).toBe(true);

      controller.reset();
      expect(controller.overrides).toEqual({});
      expect(controller.activePreset).toBeNull();
      // In-memory flags should be restored
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.flag_to_revert).toBe('original');
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.injected_flag).toBeUndefined();

      controller.destroy();
    });

    it('reverts unshared flags when switching presets without reload', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              web_modern_badge_view_model: false,
            },
          },
          set: vi.fn(),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      // Switch to canary (sets web_modern_badge_view_model: true)
      controller.preset('canary');
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.web_modern_badge_view_model).toBe(true);

      // Switch to classic (which does not contain web_modern_badge_view_model)
      controller.preset('classic');
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.web_modern_badge_view_model).toBe(false);

      controller.destroy();
    });

    it('lists all available presets', () => {
      const controller = initYtExperimentDebugger({ persist: false });
      const presets = controller.listPresets();
      expect(presets).toEqual(EXPERIMENT_PRESETS);
      expect(presets.canary).toBeDefined();
      expect(presets.classic).toBeDefined();
      expect(presets.performance).toBeDefined();
      controller.destroy();
    });

    it('leaves nativeStore empty and incurs zero memory overhead when overrides is empty', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              flag_1: 'val1',
              flag_2: 'val2',
              flag_3: 'val3',
            },
          },
          set: vi.fn(),
        },
      } as any;

      const logSpy = vi.spyOn(logger, 'log').mockImplementation(() => {});
      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      controller.status();
      expect(logSpy).toHaveBeenCalledWith(
        '[YT-EXPERIMENTS Status]',
        expect.objectContaining({
          totalNativeFlagsCaptured: 0,
          totalNativeFlagsAvailable: 3,
        })
      );

      controller.destroy();
    });

    it('captures native baseline on runtime set() before mutating', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              live_flag: 'original_value',
            },
          },
          set: vi.fn(),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      // Initially no overrides
      expect(controller.overrides).toEqual({});

      // Call runtime set() in console
      controller.set('live_flag', 'new_value');

      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.live_flag).toBe('new_value');

      // diff should know the true original value
      const diff = controller.diff();
      expect(diff.live_flag).toEqual({
        override: 'new_value',
        native: 'original_value',
      });

      // reset should restore original value
      controller.reset();
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.live_flag).toBe('original_value');

      controller.destroy();
    });

    it('resets and cleans up EXPERIMENTS_FORCED_FLAGS without leaking flags', () => {
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {
              flag_a: false,
            },
            EXPERIMENTS_FORCED_FLAGS: {},
            CLIENT_CANARY_STATE: 'none',
          },
          set: vi.fn(),
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        persist: false,
      });

      controller.set({
        flag_a: true,
        flag_injected: true,
        CLIENT_CANARY_STATE: 'canary',
      });

      expect(mockWin.ytcfg.data_.EXPERIMENTS_FORCED_FLAGS.flag_a).toBe(true);
      expect(mockWin.ytcfg.data_.EXPERIMENTS_FORCED_FLAGS.flag_injected).toBe(true);
      expect(mockWin.ytcfg.data_.EXPERIMENTS_FORCED_FLAGS.CLIENT_CANARY_STATE).toBeUndefined();
      expect(mockWin.ytcfg.data_.CLIENT_CANARY_STATE).toBe('canary');

      controller.reset();

      // Injected flags should be completely removed from EXPERIMENTS_FORCED_FLAGS
      expect(mockWin.ytcfg.data_.EXPERIMENTS_FORCED_FLAGS.flag_injected).toBeUndefined();
      expect(mockWin.ytcfg.data_.EXPERIMENTS_FORCED_FLAGS.flag_a).toBeUndefined();
      expect(mockWin.ytcfg.data_.EXPERIMENT_FLAGS.flag_a).toBe(false);
      expect(mockWin.ytcfg.data_.CLIENT_CANARY_STATE).toBe('none');

      controller.destroy();
    });

    it('formats console.table diff with readable labels for absent boolean, number, and string flags', () => {
      const tableSpy = vi.spyOn(console, 'table').mockImplementation(() => {});
      const mockWin = {
        ytcfg: {
          data_: {
            EXPERIMENT_FLAGS: {},
          },
        },
      } as any;

      const controller = initYtExperimentDebugger({
        targetWindow: mockWin,
        overrides: {
          bool_flag: true,
          num_flag: 10,
          str_flag: 'hello',
        },
        persist: false,
      });

      const diff = controller.diff();

      // Machine-readable return value stays undefined
      expect(diff.bool_flag.native).toBeUndefined();
      expect(diff.num_flag.native).toBeUndefined();
      expect(diff.str_flag.native).toBeUndefined();

      // Formatted console.table display map shows clear default indicators
      expect(tableSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          bool_flag: { override: true, native: 'false (not present / default off)' },
          num_flag: { override: 10, native: '0 (not present / default 0)' },
          str_flag: { override: 'hello', native: '"" (not present / default empty)' },
        })
      );

      controller.destroy();
    });

    it('logs status information without throwing', () => {
      const logSpy = vi.spyOn(logger, 'log').mockImplementation(() => {});
      const controller = initYtExperimentDebugger({ persist: false });

      controller.status();
      expect(logSpy).toHaveBeenCalledWith(
        '[YT-EXPERIMENTS Status]',
        expect.objectContaining({
          activePreset: '(none/custom)',
          overrideCount: 0,
        })
      );

      controller.destroy();
    });
  });

  describe('persistence across page reloads', () => {
    it('persists preset and overrides to localStorage and restores on next initialization', () => {
      const storageKey = 'test_yt_exp_storage';
      const mockWin1 = {} as any;

      const controller1 = initYtExperimentDebugger({
        targetWindow: mockWin1,
        storageKey,
        persist: true,
      });

      controller1.preset('classic');
      expect(localStorage.getItem(storageKey)).toBeTruthy();

      const stored = JSON.parse(localStorage.getItem(storageKey)!);
      expect(stored.activePreset).toBe('classic');
      expect(stored.overrides.enable_lockup_redesign).toBe(false);

      controller1.destroy();

      // Simulate new page load reading the same storageKey
      const mockWin2 = {} as any;
      const controller2 = initYtExperimentDebugger({
        targetWindow: mockWin2,
        storageKey,
        persist: true,
      });

      expect(controller2.activePreset).toBe('classic');
      expect(controller2.overrides.enable_lockup_redesign).toBe(false);

      controller2.clearStorage();
      expect(localStorage.getItem(storageKey)).toBeNull();

      controller2.destroy();
    });
  });
});
