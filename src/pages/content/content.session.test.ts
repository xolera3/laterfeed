import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/schemas';

vi.mock('../../shared/storage', () => ({
  loadAccountSnapshot: vi.fn().mockResolvedValue({
    searchPanelVisible: true,
    settings: { ...DEFAULT_SETTINGS, enabled: false },
    sessionInfo: {},
    syncMeta: { cachedVideoCount: 0 },
    videos: [],
  }),
}));
vi.mock('../../shared/supportStorage', () => ({ loadSupportCapture: vi.fn().mockResolvedValue(null) }));

afterEach(() => vi.unstubAllGlobals());

it.each(['MAIN', 'isolated'])('answers account lookup before DOMContentLoaded when %s starts first', async first => {
  vi.resetModules();
  const page = document.implementation.createHTMLDocument();
  Object.defineProperties(page, {
    readyState: { value: 'loading' },
    visibilityState: { value: 'hidden' },
  });
  vi.stubGlobal('document', page);
  const account = { sessionIndex: 2, dataSyncId: 'delegated||user', delegatedSessionId: 'delegated' };
  const config: Record<string, unknown> = {
    SESSION_INDEX: '2', DATASYNC_ID: account.dataSyncId, DELEGATED_SESSION_ID: account.delegatedSessionId,
  };
  vi.stubGlobal('ytcfg', { get: (key: string) => config[key] });
  const addMessageListener = vi.fn<typeof chrome.runtime.onMessage.addListener>();
  vi.stubGlobal('chrome', {
    storage: { onChanged: { addListener: vi.fn() } },
    runtime: { onMessage: { addListener: addMessageListener } },
  });

  const { initSessionTracking } = await import('./dispatchSessionInfo');
  if (first === 'MAIN') initSessionTracking();
  await import('./content');
  if (first === 'isolated') initSessionTracking();

  const reply = vi.fn();
  expect(addMessageListener).toHaveBeenCalledTimes(1);
  addMessageListener.mock.calls[0][0]({ type: 'GET_ACCOUNT_SESSION' }, {}, reply);
  expect(reply).toHaveBeenCalledExactlyOnceWith(account);
});
