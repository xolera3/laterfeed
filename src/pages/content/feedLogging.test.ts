import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOG_EVENT } from '../../shared/bridge';
import { DEFAULT_SETTINGS } from '../../shared/types';
import { FeedSessionManager } from './FeedSessionManager';
import type { ModifyContext } from './feedModifier';

const sink = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn(), debug: vi.fn(), event: vi.fn() }));
vi.mock('../../shared/logger', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/logger')>(), logger: { withContext: () => sink },
}));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); vi.stubGlobal('__DEV__', false); });
afterEach(() => { vi.unstubAllGlobals(); });

function context(): ModifyContext {
  return {
    currentPage: 'home', feedSession: new FeedSessionManager(),
    bridgeData: {
      settings: { ...DEFAULT_SETTINGS, displayMode: 'full-feed', playlistId: 'private-playlist-id' },
      cachePlaylistId: 'private-playlist-id', cacheStatus: 'ready', cacheOwnerSessionIndex: 42, cacheOwnerDelegatedSessionId: 'private-account-id',
      videos: [{ id: 'private-video-id', title: 'Private video title', thumbnailUrl: 'https://private.example' }],
    },
  };
}

describe('production feed logging', () => {
  it('relays a bounded, useful issue to the existing persistent diagnostics channel without private data', async () => {
    const { reportFeedIssue } = await import('./feedLogging');
    const received: unknown[] = [];
    const capture = (event: Event) => {
      if (event instanceof CustomEvent) received.push(JSON.parse(String(event.detail)));
    };
    document.addEventListener(LOG_EVENT, capture);
    try {
      const state = context();
      state.feedSession.targetId = 'private-target-id';
      state.feedSession.fullFeedOffset = 12;
      const failure = new TypeError('Private exception text: token=secret');
      for (let count = 0; count < 100; count++) reportFeedIssue('video-injection-failed', state, failure);
      reportFeedIssue('unsupported-home', state);

      expect(received).toHaveLength(2);
      expect(received[0]).toEqual({
        timestamp: expect.any(String), level: 'error', context: 'Feed',
        message: expect.stringContaining('[video-injection-failed]'),
      });
      const serialized = JSON.stringify(received);
      expect(serialized).toContain('mode=full-feed bridge=true topic=false target=true offset=12 error=TypeError');
      expect(serialized).not.toMatch(/private|Private|secret|token|stack|thumbnail|delegated|account/i);
      expect(sink.error).toHaveBeenCalledOnce();
      expect(sink.warn).toHaveBeenCalledOnce();
      expect(sink.debug).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener(LOG_EVENT, capture);
    }
  });

  it('keeps routine traces silent in production and enables them in DEV', async () => {
    const { traceFeed } = await import('./feedLogging');
    traceFeed('Injected a page.');
    expect(sink.debug).not.toHaveBeenCalled();
    vi.stubGlobal('__DEV__', true);
    traceFeed('Injected a page.');
    expect(sink.debug).toHaveBeenCalledWith('Injected a page.');
  });

  it('persists a finite row failure reason while excluding its exception text', async () => {
    const { reportFeedIssue } = await import('./feedLogging');
    const failure = new Error('private page data');
    reportFeedIssue('horizontal-row-unavailable', context(), failure, 'card-readiness-timeout');
    expect(sink.warn).toHaveBeenCalledOnce();
    expect(sink.warn.mock.calls[0]?.[0]).toContain('reason=card-readiness-timeout');
    expect(sink.warn.mock.calls[0]?.[0]).toContain('error=Error');
    expect(JSON.stringify(sink.warn.mock.calls)).not.toContain('private page data');
  });

  it('does not let faulty context accessors escape an error boundary', async () => {
    const { reportFeedIssue } = await import('./feedLogging');
    const state = context();
    Object.defineProperty(state, 'bridgeData', { get: () => { throw new Error('private-context'); } });
    expect(() => reportFeedIssue('response-modification-failed', state, new Error('private-exception'))).not.toThrow();
    expect(sink.error).toHaveBeenCalledWith(expect.stringContaining('state=unavailable error=Error'));
    expect(JSON.stringify(sink.error.mock.calls)).not.toContain('private');
  });

  it('does not interpolate unexpected page-derived labels into persisted messages', async () => {
    const { reportFeedIssue } = await import('./feedLogging');
    const state = context();
    Object.defineProperty(state, 'currentPage', { value: '/watch?v=private-video' });
    Object.defineProperty(state.bridgeData?.settings, 'displayMode', { value: 'private-mode' });
    state.feedSession.fullFeedOffset = Number.NaN;
    reportFeedIssue('unsupported-home', state);
    expect(sink.warn).toHaveBeenCalledWith(expect.stringContaining('page=unknown mode=unavailable'));
    expect(sink.warn).toHaveBeenCalledWith(expect.stringContaining('offset=unavailable'));
    expect(JSON.stringify(sink.warn.mock.calls)).not.toContain('private');
  });
});
