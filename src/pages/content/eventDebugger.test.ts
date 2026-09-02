import { describe, it, expect, vi } from 'vitest';
import {
  isEventMatchingFilter,
  initYtEventDebugger,
  DEFAULT_DEBUGGER_OPTIONS,
  DEFAULT_EXCLUDE_FILTER,
  matchesPattern,
} from './eventDebugger';
import { logger } from '../../shared/logger';

describe('eventDebugger', () => {
  describe('matchesPattern', () => {
    it('returns false for undefined or empty string', () => {
      const evt = new CustomEvent('yt-action');
      expect(matchesPattern('yt-action', evt, undefined)).toBe(false);
      expect(matchesPattern('yt-action', evt, '')).toBe(false);
    });

    it('matches string against eventName or actionName', () => {
      const evt = new CustomEvent('yt-action', { detail: { actionName: 'my-action' } });
      expect(matchesPattern('yt-action', evt, 'yt-action')).toBe(true);
      expect(matchesPattern('yt-action', evt, 'my-action')).toBe(true);
      expect(matchesPattern('yt-action', evt, 'other')).toBe(false);
    });
  });

  describe('isEventMatchingFilter', () => {
    it('returns true when filter is empty string or undefined and not excluded', () => {
      const evt = new CustomEvent('yt-action', { detail: { actionName: 'test-action' } });
      expect(isEventMatchingFilter('yt-action', evt, undefined)).toBe(true);
      expect(isEventMatchingFilter('yt-action', evt, '')).toBe(true);
    });

    it('returns false when event matches exclude pattern', () => {
      const evt = new CustomEvent('yt-user-activity');
      expect(isEventMatchingFilter('yt-user-activity', evt, '', DEFAULT_EXCLUDE_FILTER)).toBe(false);

      const actionEvt = new CustomEvent('yt-action', { detail: { actionName: 'yt-pause-active-page-context' } });
      expect(isEventMatchingFilter('yt-action', actionEvt, '', DEFAULT_EXCLUDE_FILTER)).toBe(false);
    });

    it('matches string against eventName', () => {
      const evt = new CustomEvent('yt-navigate-finish');
      expect(isEventMatchingFilter('yt-navigate-finish', evt, 'navigate')).toBe(true);
      expect(isEventMatchingFilter('yt-navigate-finish', evt, 'page-data')).toBe(false);
    });

    it('matches string against detail.actionName', () => {
      const evt = new CustomEvent('yt-action', {
        detail: { actionName: 'yt-append-continuation-items-action' },
      });
      expect(isEventMatchingFilter('yt-action', evt, 'continuation')).toBe(true);
      expect(isEventMatchingFilter('yt-action', evt, 'reload')).toBe(false);
    });

    it('matches string array against eventName or actionName', () => {
      const evt = new CustomEvent('yt-action', {
        detail: { actionName: 'yt-reload-continuation-items-command' },
      });
      expect(isEventMatchingFilter('yt-action', evt, ['navigate', 'reload'])).toBe(true);
      expect(isEventMatchingFilter('yt-action', evt, ['navigate', 'other'])).toBe(false);
      expect(isEventMatchingFilter('yt-action', evt, [])).toBe(false);
    });

    it('matches RegExp', () => {
      const evt = new CustomEvent('yt-action', {
        detail: { actionName: 'yt-append-continuation-items-action' },
      });
      expect(isEventMatchingFilter('yt-action', evt, /append/i)).toBe(true);
      expect(isEventMatchingFilter('yt-action', evt, /^reload/)).toBe(false);
    });

    it('uses custom predicate function', () => {
      const evt = new CustomEvent('yt-action', {
        detail: { actionName: 'my-action', count: 42 },
      });
      const predicate = vi.fn((_eventName, detail: any) => detail?.count === 42);
      expect(isEventMatchingFilter('yt-action', evt, predicate)).toBe(true);
      expect(predicate).toHaveBeenCalledWith('yt-action', { actionName: 'my-action', count: 42 }, evt);
    });
  });

  describe('initYtEventDebugger & Controller', () => {
    it('uses default options (disabled by default, filter all, exclude noisy events)', () => {
      const controller = initYtEventDebugger({ target: new EventTarget() });
      expect(controller.enabled).toBe(false);
      expect(DEFAULT_DEBUGGER_OPTIONS.enabled).toBe(false);
      expect(controller.filter).toBe('');
      expect(controller.exclude).toEqual(DEFAULT_EXCLUDE_FILTER);
      expect(controller.logObject).toBe(DEFAULT_DEBUGGER_OPTIONS.logObject);
      controller.destroy();
    });

    it('does not log events when disabled by default until enable() is called', () => {
      const debugSpy = vi.spyOn(logger, 'debug').mockImplementation(() => {});
      const target = new EventTarget();

      const controller = initYtEventDebugger({ target });
      expect(controller.enabled).toBe(false);

      const normalEvt = new CustomEvent('yt-navigate-finish');
      target.dispatchEvent(normalEvt);
      expect(debugSpy).not.toHaveBeenCalled();

      // Enable the controller manually
      controller.enable();
      expect(controller.enabled).toBe(true);

      target.dispatchEvent(normalEvt);
      expect(debugSpy).toHaveBeenCalledTimes(1);
      expect(debugSpy).toHaveBeenCalledWith('[YT-DEBUG] yt-navigate-finish:', normalEvt);

      controller.destroy();
      debugSpy.mockRestore();
    });

    it('filters out excluded noisy events when enabled while logging valid events', () => {
      const debugSpy = vi.spyOn(logger, 'debug').mockImplementation(() => {});
      const target = new EventTarget();

      const controller = initYtEventDebugger({ target, enabled: true });

      // Noisy event - should be excluded
      const noisyEvt = new CustomEvent('yt-user-activity');
      target.dispatchEvent(noisyEvt);
      expect(debugSpy).not.toHaveBeenCalled();

      // Normal event - should be logged
      const normalEvt = new CustomEvent('yt-navigate-finish');
      target.dispatchEvent(normalEvt);
      expect(debugSpy).toHaveBeenCalledTimes(1);
      expect(debugSpy).toHaveBeenCalledWith('[YT-DEBUG] yt-navigate-finish:', normalEvt);

      controller.destroy();
      debugSpy.mockRestore();
    });

    it('allows changing filter and exclude settings dynamically in runtime', () => {
      const debugSpy = vi.spyOn(logger, 'debug').mockImplementation(() => {});
      const target = new EventTarget();

      const controller = initYtEventDebugger({
        enabled: true,
        filter: 'initial-filter',
        target,
      });

      const evt1 = new CustomEvent('yt-action', { detail: { actionName: 'other-action' } });
      target.dispatchEvent(evt1);
      expect(debugSpy).not.toHaveBeenCalled();

      // Enable with new filter & exclude
      controller.enable('other', ['excluded-action']);
      expect(controller.enabled).toBe(true);
      expect(controller.filter).toBe('other');
      expect(controller.exclude).toEqual(['excluded-action']);

      const evt2 = new CustomEvent('yt-action', { detail: { actionName: 'other-action' } });
      target.dispatchEvent(evt2);
      expect(debugSpy).toHaveBeenCalledTimes(1);

      // Excluded action
      const excludedEvt = new CustomEvent('yt-action', { detail: { actionName: 'excluded-action' } });
      target.dispatchEvent(excludedEvt);
      expect(debugSpy).toHaveBeenCalledTimes(1);

      // Disable via controller
      controller.disable();
      target.dispatchEvent(evt2);
      expect(debugSpy).toHaveBeenCalledTimes(1);

      controller.destroy();
      debugSpy.mockRestore();
    });

    it('supports configure and status methods', () => {
      const logSpy = vi.spyOn(logger, 'log').mockImplementation(() => {});
      const target = new EventTarget();

      const controller = initYtEventDebugger({ target });
      controller.configure({ enabled: true, filter: 'custom', exclude: ['noise'] });
      expect(controller.enabled).toBe(true);
      expect(controller.filter).toBe('custom');
      expect(controller.exclude).toEqual(['noise']);

      controller.status();
      expect(logSpy).toHaveBeenCalledWith('[YT-DEBUG Status]', expect.objectContaining({
        enabled: true,
        filter: 'custom',
        exclude: ['noise'],
      }));

      controller.destroy();
      logSpy.mockRestore();
    });

    it('cleans up event listeners when destroy is called', () => {
      const debugSpy = vi.spyOn(logger, 'debug').mockImplementation(() => {});
      const target = new EventTarget();

      const controller = initYtEventDebugger({
        enabled: true,
        filter: '',
        exclude: [],
        target,
      });

      const evt = new CustomEvent('yt-action', { detail: { actionName: 'test' } });
      target.dispatchEvent(evt);
      expect(debugSpy).toHaveBeenCalledTimes(1);

      controller.destroy();

      target.dispatchEvent(evt);
      expect(debugSpy).toHaveBeenCalledTimes(1);

      debugSpy.mockRestore();
    });
  });

  describe('state persistence', () => {
    it('saves state to localStorage when enable, disable, and configure are called', () => {
      localStorage.clear();
      const target = new EventTarget();
      const controller = initYtEventDebugger({ target, storageKey: 'test_yt_debug' });

      controller.enable('navigate', ['noisy-action']);
      expect(localStorage.getItem('test_yt_debug')).toBeTruthy();

      const saved = JSON.parse(localStorage.getItem('test_yt_debug')!);
      expect(saved.enabled).toBe(true);
      expect(saved.filter).toBe('navigate');
      expect(saved.exclude).toEqual(['noisy-action']);

      controller.disable();
      const disabledSaved = JSON.parse(localStorage.getItem('test_yt_debug')!);
      expect(disabledSaved.enabled).toBe(false);

      controller.configure({ logObject: false });
      const configuredSaved = JSON.parse(localStorage.getItem('test_yt_debug')!);
      expect(configuredSaved.logObject).toBe(false);

      controller.destroy();
    });

    it('restores enabled state and filters upon new initialization (simulating page reload)', () => {
      localStorage.clear();
      const target1 = new EventTarget();
      const controller1 = initYtEventDebugger({ target: target1, storageKey: 'test_yt_debug' });

      controller1.enable(/continuation/i, ['exclude-me']);
      controller1.logObject = false;

      // Simulate page reload: new instance created, reading the same storageKey
      const target2 = new EventTarget();
      const controller2 = initYtEventDebugger({ target: target2, storageKey: 'test_yt_debug' });

      expect(controller2.enabled).toBe(true);
      expect(controller2.filter).toBeInstanceOf(RegExp);
      expect((controller2.filter as RegExp).source).toBe('continuation');
      expect((controller2.filter as RegExp).flags).toBe('i');
      expect(controller2.exclude).toEqual(['exclude-me']);
      expect(controller2.logObject).toBe(false);

      controller2.destroy();
    });

    it('clears storage when clearStorage is called without destroying listeners', () => {
      localStorage.clear();
      const target = new EventTarget();
      const controller = initYtEventDebugger({ target, storageKey: 'test_yt_debug' });

      controller.enable('test');
      expect(localStorage.getItem('test_yt_debug')).toBeTruthy();

      controller.clearStorage();
      expect(localStorage.getItem('test_yt_debug')).toBeNull();
      expect(controller.enabled).toBe(true);

      controller.destroy();
    });

    it('does not persist when persist option is set to false', () => {
      localStorage.clear();
      const target = new EventTarget();
      const controller = initYtEventDebugger({
        target,
        persist: false,
        storageKey: 'test_yt_debug_disabled',
      });

      controller.enable('test');
      expect(localStorage.getItem('test_yt_debug_disabled')).toBeNull();

      controller.destroy();
    });
  });
});
