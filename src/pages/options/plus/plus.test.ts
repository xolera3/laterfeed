import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.svelte';
import { SettingsStore } from '../stores/settings.svelte';
import { PlusStore } from './plus.svelte';
import { createPreviewState, writePreviewState } from './previewState';

let settings: SettingsStore;
const sendMessage = vi.fn();
const createTab = vi.fn();
const openOptionsPage = vi.fn();

beforeEach(() => {
  history.replaceState(null, '', '/src/pages/options/index.html');
  localStorage.clear();
  vi.stubGlobal('__LATERFEED_API_ORIGIN__', 'https://api.example.test');
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => Response.json({
    group: 'test', plan: 'plus', billingType: 'one_time', amountMinor: 1250,
    currency: 'USD', trialDurationDays: 14,
  })));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(document.body, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage, openOptionsPage,
      getURL: (path: string) => `chrome-extension://laterfeed/${path}`,
    },
    tabs: { create: createTab },
    storage: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
  });
  sendMessage.mockImplementation(async (message: { type: string }) => message.type === 'LATERFEED_AUTH_STATE'
    ? { ok: true, state: { configured: false, account: null, busy: false } } : { ok: true });
  createTab.mockResolvedValue({});
  openOptionsPage.mockResolvedValue(undefined);
  settings = new SettingsStore();
  settings.selectedAccountId = 'real-profile';
  settings.displayedAccountId = 'real-profile';
  settings.activeAccountId = 'real-profile';
  settings.loaded = true;
  // Isolate account discovery and listeners; retain the real settings save/IPC path.
  vi.spyOn(settings, 'loadAll').mockResolvedValue();
  vi.spyOn(settings, 'setupListeners').mockReturnValue(() => {});
});

afterEach(() => {
  cleanup();
  settings.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

describe('Plus in the extension settings', () => {
  it.each([false, true])('shows a technical failure with a clock hint, including with saved state (%s)', async withSavedState => {
    sendMessage.mockResolvedValueOnce({ ok: false, error: 'failed',
      ...(withSavedState ? { state: { configured: true, account: null, busy: false } } : {}),
    });
    const plus = new PlusStore();
    await plus.initialize();
    expect(plus.error).toContain('date and time');
    expect(plus.error).not.toContain('cancelled');
  });

  it('does not leave controls disabled after observing an operation owned by another panel', async () => {
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, account: null, busy: true } });
    const flow = new PlusStore();
    await flow.initialize();
    expect(flow.busy).toBe(false);
    await flow.signIn();
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'LATERFEED_SIGN_IN' }));
  });
  it('offers Plus before enabling Scrollable Top Row and leaves the preference unchanged', async () => {
    render(App, { settingsStore: settings });
    await fireEvent.click(screen.getByRole('checkbox', { name: /^Scrollable Top Row/ }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(settings.settings.horizontalTopRow).toBe(false);
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /^Scrollable Top Row/ })).not.toBeChecked());
  });

  it('allows disabling a previously saved Scrollable Top Row without Plus', async () => {
    settings.settings.horizontalTopRow = true;
    render(App, { settingsStore: settings });
    await fireEvent.click(screen.getByRole('checkbox', { name: /^Scrollable Top Row/ }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SAVE_ACCOUNT_SETTINGS', settings: expect.objectContaining({ horizontalTopRow: false }),
    })));
    expect(location.hash).not.toBe('#plus');
  });

  it('allows returning a saved custom playlist to Watch Later without Plus', async () => {
    settings.settings.playlistId = 'PL_saved';
    settings.syncMeta = { cachedVideoCount: 42, syncedPlaylistId: 'PL_saved' };
    render(App, { settingsStore: settings });

    const edit = screen.getByRole('button', { name: 'Edit playlist' });
    expect(edit).toHaveAttribute('title', 'Edit playlist');
    await fireEvent.click(edit);
    const input = screen.getByRole('textbox', { name: 'Playlist ID or URL' });
    await waitFor(() => expect(input).toHaveFocus());
    await fireEvent.input(input, { target: { value: 'WL' } });
    await fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'real-profile',
      settings: expect.objectContaining({ playlistId: 'WL' }),
    })));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit playlist' })).toHaveFocus());
    expect(screen.getByText('Watch Later')).toBeVisible();
    expect(screen.getByRole('button', { name: /Quick Sync/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Full Sync/ })).toBeEnabled();
    expect(location.hash).not.toBe('#plus');
  });

  it('returns keyboard focus to the editor button after Escape without changing the saved source', async () => {
    settings.settings.playlistId = 'PL_saved';
    render(App, { settingsStore: settings });
    await fireEvent.click(screen.getByRole('button', { name: 'Edit playlist' }));
    const input = screen.getByRole('textbox', { name: 'Playlist ID or URL' });
    await waitFor(() => expect(input).toHaveFocus());
    await fireEvent.input(input, { target: { value: 'PL_draft' } });
    await fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit playlist' })).toHaveFocus());
    expect(settings.settings.playlistId).toBe('PL_saved');
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
  });

  it.each(['Quick Sync', 'Full Sync'])('syncs a saved custom playlist without an offer or settings write: %s', async label => {
    settings.settings.playlistId = 'PL_saved';
    settings.syncMeta = { cachedVideoCount: 42, syncedPlaylistId: 'PL_saved' };
    const sync = vi.spyOn(settings, 'triggerSync').mockImplementation(() => {});
    render(App, { settingsStore: settings });

    await fireEvent.click(screen.getByRole('button', { name: label }));
    expect(sync).toHaveBeenCalledExactlyOnceWith(label === 'Quick Sync' ? 'MANUAL_SYNC' : 'FULL_SYNC');
    expect(location.hash).not.toBe('#plus');
    expect(settings.settings.playlistId).toBe('PL_saved');
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
  });

  it.each(['Enter', 'Quick Sync', 'Full Sync'])('keeps a saved custom playlist unchanged when a different paid source is requested via %s', async action => {
    settings.settings.playlistId = 'PL_saved';
    settings.syncMeta = { cachedVideoCount: 42, syncedPlaylistId: 'PL_saved' };
    const sync = vi.spyOn(settings, 'triggerSync').mockImplementation(() => {});
    render(App, { settingsStore: settings });

    await fireEvent.click(screen.getByRole('button', { name: 'Edit playlist' }));
    await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'PL_new' } });
    if (action === 'Enter') await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    else await fireEvent.click(screen.getByRole('button', { name: action }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(settings.settings.playlistId).toBe('PL_saved');
    expect(sync).not.toHaveBeenCalled();
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
  });

  it.each(['popup', 'full'] as const)('keeps paid choices unchanged through offers and cancelled sign-in in %s', async surface => {
    writePreviewState(createPreviewState('purchased'));
    const previewBefore = localStorage.getItem('laterfeed.plus-ui-preview.v2');
    const original = { ...settings.settings };
    sendMessage.mockResolvedValueOnce({ ok: true, state: { configured: true, account: null, busy: false } }).mockResolvedValueOnce({ ok: false, error: 'cancelled' });
    render(App, { settingsStore: settings, surface });

    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(screen.queryByText(/Preview · Example offer/)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Enable for this account' })).not.toBeInTheDocument();
    await fireEvent.click(await screen.findByRole('button', { name: /^Buy Plus/ }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'LATERFEED_CHECKOUT' })));
    expect(screen.queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Simulate the result in the studio/)).not.toBeInTheDocument();
    expect(createTab).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(document.querySelector('input[name="displayMode"][value="first-row"]')).toBeChecked());
    expect(screen.getByRole('checkbox', { name: 'Enable for this account' })).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('button', { name: 'Edit playlist' }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByText('Advanced Settings')).toBeVisible());
    await fireEvent.click(screen.getByText('Advanced Settings'));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Videos to cache' }), { target: { value: '1000' } });
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(settings.settings).toEqual(original);
    expect(sendMessage.mock.calls.every(([message]) => ['LATERFEED_AUTH_STATE', 'LATERFEED_CHECKOUT'].includes(message.type))).toBe(true);
    expect(localStorage.getItem('laterfeed.plus-ui-preview.v2')).toBe(previewBefore);
  });

  it('saves free choices through the existing account-scoped background message', async () => {
    render(App, { settingsStore: settings });
    await fireEvent.click(screen.getByRole('radio', { name: /^Mixed/ }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'real-profile',
      settings: expect.objectContaining({ displayMode: 'mixed' }),
    })));
    expect(localStorage.length).toBe(0);
  });

  it('opens real options from the header rather than a studio window', async () => {
    render(App, { settingsStore: settings });
    await fireEvent.click(screen.getByRole('button', { name: 'Open options in new tab' }));
    expect(openOptionsPage).toHaveBeenCalledOnce();
  });

  it('opens the common Plus page in a full tab without exporting a draft or granting access', async () => {
    render(App, { settingsStore: settings, surface: 'popup' });
    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Open in a full tab' }));
    expect(createTab).toHaveBeenCalledWith({
      url: 'chrome-extension://laterfeed/src/pages/options/index.html#plus',
    });
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
  });

  it('reports a failed tab open and allows retry without changing settings', async () => {
    createTab.mockRejectedValueOnce(new Error('Tab creation failed'));
    render(App, { settingsStore: settings, surface: 'popup' });
    await fireEvent.click(screen.getByRole('button', { name: 'LaterFeed Plus' }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Open in a full tab' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The full view could not be opened');
    await fireEvent.click(screen.getByRole('button', { name: 'Open in a full tab' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(createTab).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
  });

  it('ignores URL attempts to pass access or a paid setting in the URL', async () => {
    history.replaceState(null, '', '?plusAction=restore&plusFeature=maxVideos&access=purchased&maxVideos=2000#plus');
    render(App, { settingsStore: settings });
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(settings.settings.maxVideos).toBe(500);
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE')).toBe(true);
  });
});
