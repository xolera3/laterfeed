import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAIN_WORLD_READY_EVENT } from '../../shared/bridge';

const MAIN_WORLD_INITIALIZED = Symbol.for('ytwl.mainWorldInitialized');

const mocks = vi.hoisted(() => ({
  installFeedInterception: vi.fn(() => () => {}),
  customRowCtor: vi.fn(),
  fullFeedSearchCtor: vi.fn(),
  createArchiveActionHandler: vi.fn(() => ({ movedVideoIds: new Set<string>(), reset: vi.fn(), dispose: vi.fn() })),
  initSessionTracking: vi.fn(),
}));

vi.mock('./feedInterception', () => ({
  installFeedInterception: mocks.installFeedInterception,
}));

vi.mock('./CustomHorizontalRow', () => ({
  CustomHorizontalRow: class {
    constructor(...args: unknown[]) { mocks.customRowCtor(...args); }
    beginFeed() {}
    captureFeed() {}
    refresh() {}
    nativeChipChanged() {}
    navigateStart() {}
    navigateFinish() {}
    videoRemoved() {}
    resetAccount() {}
    getDiagnostics() { return { state: 'not-selected', attached: false, cardCount: 0 }; }
  },
}));

vi.mock('./FullFeedSearch', () => ({
  FullFeedSearch: class {
    constructor(...args: unknown[]) { mocks.fullFeedSearchCtor(...args); }
    beginFeed() {}
    refresh() {}
    nativeChipChanged() {}
    navigateStart() {}
    navigateFinish() {}
    videoRemoved() {}
    resetAccount() {}
  },
}));

vi.mock('./archiveActionHandler', () => ({
  createArchiveActionHandler: mocks.createArchiveActionHandler,
}));

vi.mock('./dispatchSessionInfo', () => ({
  dispatchSessionInfo: vi.fn(),
  initSessionTracking: mocks.initSessionTracking,
}));

function clearMainWorldFlags(): void {
  delete document.documentElement.dataset.ytwlMainReady;
  delete (window as unknown as Record<symbol, unknown>)[MAIN_WORLD_INITIALIZED];
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal('__DEV__', false);
  clearMainWorldFlags();
});

afterEach(() => {
  clearMainWorldFlags();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('mainWorld.iife re-injection guard', () => {
  it('initializes only once when re-injected into the same document (e.g. Firefox extension reload)', async () => {
    const readyEvents = vi.fn();
    document.addEventListener(MAIN_WORLD_READY_EVENT, readyEvents);
    try {
      await import('./mainWorld.iife');
      expect(document.documentElement.dataset.ytwlMainReady).toBe('true');
      expect(readyEvents).toHaveBeenCalledTimes(1);
      expect(mocks.customRowCtor).toHaveBeenCalledTimes(1);
      expect(mocks.fullFeedSearchCtor).toHaveBeenCalledTimes(1);
      expect(mocks.installFeedInterception).toHaveBeenCalledTimes(1);
      expect(mocks.createArchiveActionHandler).toHaveBeenCalledTimes(1);

      // Simulate a fresh script evaluation in the same MAIN world without clearing DOM/window
      vi.resetModules();
      await import('./mainWorld.iife');
      expect(readyEvents).toHaveBeenCalledTimes(1);
      expect(mocks.customRowCtor).toHaveBeenCalledTimes(1);
      expect(mocks.fullFeedSearchCtor).toHaveBeenCalledTimes(1);
      expect(mocks.installFeedInterception).toHaveBeenCalledTimes(1);
      expect(mocks.createArchiveActionHandler).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener(MAIN_WORLD_READY_EVENT, readyEvents);
    }
  });

  it('skips initialization when an earlier version already marked ytwlMainReady on the document', async () => {
    document.documentElement.dataset.ytwlMainReady = 'true';
    const readyEvents = vi.fn();
    document.addEventListener(MAIN_WORLD_READY_EVENT, readyEvents);
    try {
      await import('./mainWorld.iife');
      expect(readyEvents).not.toHaveBeenCalled();
      expect(mocks.customRowCtor).not.toHaveBeenCalled();
      expect(mocks.fullFeedSearchCtor).not.toHaveBeenCalled();
      expect(mocks.installFeedInterception).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener(MAIN_WORLD_READY_EVENT, readyEvents);
    }
  });
});
