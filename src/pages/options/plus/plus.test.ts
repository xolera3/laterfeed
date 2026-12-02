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
    currency: 'USD', trialDurationDays: 14, checkoutAvailable: true,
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
  it.each(['sign-in', 'popup checkout', 'full checkout'])('receives Google progress while its own %s IPC call is pending', async action => {
    sendMessage.mockResolvedValueOnce({ ok: true, state: { configured: true, busy: false, account: null } });
    const flow = new PlusStore();
    await flow.initialize();
    const dispose = flow.setupAccessListener();
    let finish: (result: unknown) => void = () => { throw new Error('Request did not start'); };
    sendMessage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = action === 'sign-in' ? flow.signIn() : flow.checkout(action === 'popup checkout' ? 'popup' : 'full');
    const changed = vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
    changed({ laterfeedAuthChanged: { newValue: { id: 'progress', progress: 'signing-in' } } }, 'session');
    expect(flow.busy).toBe(true);
    expect(flow.progress).toBe('signing-in');
    expect(sendMessage).toHaveBeenCalledTimes(2);
    finish({ ok: false, error: 'cancelled' });
    await pending;
    expect(flow.cancelled).toBe(true);
    expect(flow.progress).toBeNull();
    expect(flow.serviceBusy).toBe(false);
    dispose();
  });

  it('initializes another window with the current Google stage and follows subsequent stages to completion', async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, state: { configured: true, busy: true, progress: 'signing-in', account: null } });
    const flow = new PlusStore();
    const dispose = flow.setupAccessListener();
    await flow.initialize();
    expect(flow.progress).toBe('signing-in');
    expect(flow.serviceBusy).toBe(true);
    const changed = vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
    changed({ laterfeedAuthChanged: { newValue: { id: 'next', progress: 'checking-access' } } }, 'session');
    expect(flow.progress).toBe('checking-access');
    sendMessage.mockResolvedValueOnce({ ok: true, action: 'LATERFEED_SIGN_IN', state: {
      configured: true, busy: false, account: { email: 'alex@example.com' }, plus: { access: 'trial', accessEndsAt: '2030-01-01T00:00:00Z' },
    } });
    changed({ laterfeedAuthChanged: { newValue: 'finished' } }, 'session');
    await waitFor(() => expect(flow.serviceBusy).toBe(false));
    expect(flow.progress).toBeNull();
    expect(flow.access).toBe('trial');
    dispose();
  });

  it('does not replace an observed operation with a competing saved-checkout read on entering Plus', async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, state: {
      configured: true, busy: true, progress: 'checking-access', account: { email: 'alex@example.com' },
      plus: { access: 'trial', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'saved' },
    } });
    const flow = new PlusStore();
    await flow.loadCheckout();
    expect(flow.progress).toBe('checking-access');
    expect(flow.serviceBusy).toBe(true);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'LATERFEED_AUTH_STATE' }));
  });

  it('opens Plus for a new anonymous account without a sign-out recovery message or action', async () => {
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, account: null, busy: false,
      plus: { access: 'free', checkout: 'none' } } });
    history.replaceState(null, '', '#plus');
    render(App, { settingsStore: settings });
    expect(await screen.findByText('Try 14 days free')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try again|cleanup|Sign out/i })).not.toBeInTheDocument();
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual(['LATERFEED_AUTH_STATE']);
  });
  it('checks account access on opening and refreshes access and saved checkout on entering Plus', async () => {
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'trial', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'saved' } } });
    render(App, { settingsStore: settings });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'LATERFEED_AUTH_STATE' }));
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'trial', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'ready' } } });
    await fireEvent.click(screen.getByRole('button', { name: /^LaterFeed Plus/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue payment' })).toBeEnabled());
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE',
    ]);
    const checkPayment = await screen.findByRole('button', { name: 'Check payment' });
    await waitFor(() => expect(checkPayment).toBeEnabled());
    await fireEvent.click(checkPayment);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(5));
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE',
    ]);
    expect(createTab).not.toHaveBeenCalled();
  });

  it.each(['popup', 'full'] as const)('offers an explicit new link only after Expired in %s', async surface => {
    history.replaceState(null, '', '#plus');
    sendMessage.mockImplementation(async (message: { type: string }) => ({ ok: true, state: {
      configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'free', checkout: message.type === 'LATERFEED_CHECKOUT_STATE' ? 'expired' : 'saved' },
    } }));
    render(App, { settingsStore: settings, surface });
    const restart = await screen.findByRole('button', { name: 'Create new payment link' });
    expect(restart).toBeEnabled();
    expect(screen.getByText('Your payment link has expired. Create a new link to continue.')).toBeVisible();
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE',
    ]);
    await fireEvent.click(restart);
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'LATERFEED_CHECKOUT_RESTART' })));
  });

  it('unlocks settings immediately and prompts re-auth on Plus when session expired with active receipt', async () => {
    sendMessage.mockResolvedValue({ ok: true, state: {
      configured: true, account: null, busy: false,
      plus: { access: 'purchased', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'none' },
    } });
    render(App, { settingsStore: settings });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    expect(document.querySelectorAll('.plus-marker')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Edit playlist' })).toHaveAttribute('title', 'Edit playlist');
    await fireEvent.click(screen.getByRole('button', { name: /^LaterFeed Plus/ }));
    expect(await screen.findByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeVisible();
    expect(screen.getByText('Your session has expired. Sign in again to continue using your active Plus access.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual(['LATERFEED_AUTH_STATE']);
  });

  it.each(['unavailable', 'offline'] as const)('keeps active Plus clean when background revalidation fails (%s) on entering Plus', async error => {
    sendMessage.mockImplementation(async (message: { type: string }) => {
      if (message.type === 'LATERFEED_AUTH_STATE') {
        return { ok: true, state: {
          configured: true, account: { email: 'alex@example.com' }, busy: false,
          plus: { access: 'purchased', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'none' },
        } };
      }
      return { plusError: error, ok: true, state: {
        configured: true, account: { email: 'alex@example.com' }, busy: false,
        plus: { access: 'purchased', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'none' },
      } };
    });
    history.replaceState(null, '', '#plus');
    render(App, { settingsStore: settings });
    expect(await screen.findByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeVisible();
    await waitFor(() => expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'LATERFEED_AUTH_STATE', 'LATERFEED_PLUS_REFRESH',
    ]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides Plus restriction markers until local initialization completes', async () => {
    let finish: (value: unknown) => void = () => { throw new Error('Auth state did not start'); };
    sendMessage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(App, { settingsStore: settings });
    expect(document.querySelectorAll('.plus-marker')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Edit playlist' })).toHaveAttribute('title', 'Edit playlist');
    finish({ ok: true, state: {
      configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'purchased', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'none' },
    } });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    expect(document.querySelectorAll('.plus-marker')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Edit playlist' })).toHaveAttribute('title', 'Edit playlist');
  });

  it('shows account-wide Plus after payment of another checkout without requiring completion of the saved one', async () => {
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'purchased', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'saved' } } });
    history.replaceState(null, '', '#plus');
    render(App, { settingsStore: settings });
    expect(await screen.findByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Buy Plus|Continue payment|Create new payment/ })).not.toBeInTheDocument();
  });

  it.each([false, true])('identifies a browser sign-in failure with or without saved state (%s)', async withSavedState => {
    sendMessage.mockResolvedValueOnce({ ok: false, error: 'browser-authorization-failed',
      ...(withSavedState ? { state: { configured: true, account: null, busy: false } } : {}),
    });
    const plus = new PlusStore();
    await plus.signIn();
    expect(plus.error).toBe('Google sign-in didn’t complete in the browser.');
  });

  it('tailors offline errors for sign-in, sign-out and saved checkout', async () => {
    const flow = new PlusStore();
    sendMessage.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await flow.signIn();
    expect(flow.error).toBe('No internet connection.');

    sendMessage.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await flow.signOut();
    expect(flow.error).toBe('No internet connection. Session kept on this device.');

    sendMessage.mockResolvedValueOnce({ plusError: 'offline', ok: true, state: {
      configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'free', checkout: 'saved' },
    } });
    await flow.checkout('full');
    expect(flow.error).toBe('No internet connection. Your payment attempt is saved.');
  });

  it('does not leave controls disabled after observing an operation owned by another panel', async () => {
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, account: null, busy: true } });
    const flow = new PlusStore();
    await flow.initialize();
    expect(flow.busy).toBe(false);
    await flow.signIn();
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'LATERFEED_SIGN_IN' }));
  });

  it.each([false, true])('explains unconfirmed sign-out and preserves the visible account (%s)', async withSavedState => {
    const state = { configured: true, account: { email: 'alex@example.com' }, busy: false,
      plus: { access: 'trial', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'ready' } };
    sendMessage.mockResolvedValueOnce({ ok: true, state });
    const flow = new PlusStore();
    await flow.initialize();
    sendMessage.mockResolvedValueOnce({ ok: false, error: 'unavailable',
      ...(withSavedState ? { plusError: 'unavailable', state: { ...state, plus: { ...state.plus } } } : {}),
    });
    await flow.signOut();
    expect(flow.error).toBe('LaterFeed is unavailable. Session kept on this device.');
    expect(flow.account?.email).toBe('alex@example.com');
    expect(flow.access).toBe('trial');
    expect(flow.checkoutStatus).toBe('ready');
    expect(flow.busy).toBe(false);
  });

  it('identifies a busy sign-out without suggesting a clock problem', async () => {
    sendMessage.mockResolvedValueOnce({ ok: false, error: 'busy' });
    const flow = new PlusStore();
    await flow.signOut();
    expect(flow.error).toContain('Another account action');
    expect(flow.error).not.toContain('clock');
  });

  it('delivers the original purchase outcome to the full page without replacing it with a new access read', async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, action: 'LATERFEED_CHECKOUT',
      state: { configured: true, busy: false, account: { email: 'alex@example.com' },
        plus: { access: 'free', checkout: 'failed' } },
    });
    const flow = new PlusStore();
    const dispose = flow.setupAccessListener();
    const changed = vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
    changed({ laterfeedAuthChanged: { newValue: 'purchase-result' } }, 'session');
    await waitFor(() => expect(flow.busy).toBe(false));
    expect(flow.checkoutStatus).toBe('failed');
    expect(flow.account?.email).toBe('alex@example.com');
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'LATERFEED_ACCOUNT_UPDATE' }));
    dispose();
  });

  it('expires paid access in two open panels and honors an updated signed deadline', async () => {
    vi.useFakeTimers();
    const reply = (accessEndsAt: string | null) => ({ ok: true, action: 'LATERFEED_CHECKOUT_STATE', state: {
      configured: true, busy: false, account: { email: 'alex@example.com' },
      plus: { access: accessEndsAt ? 'purchased' : 'free', accessEndsAt, ended: !accessEndsAt, checkout: 'failed' },
    } });
    const now = Date.now();
    sendMessage.mockResolvedValue(reply(new Date(now + 1000).toISOString()));
    const panels = [new PlusStore(), new PlusStore()];
    const disposers = panels.map(panel => panel.setupAccessListener());
    try {
      await Promise.all(panels.map(panel => panel.initialize()));
      expect(panels.every(panel => panel.hasAccess)).toBe(true);
      sendMessage.mockResolvedValue(reply(new Date(now + 2000).toISOString()));
      for (const [changed] of vi.mocked(chrome.storage.onChanged.addListener).mock.calls) {
        changed({ laterfeedAuthChanged: { newValue: 'extended' } }, 'session');
      }
      await vi.advanceTimersByTimeAsync(1000);
      expect(panels.every(panel => panel.hasAccess)).toBe(true);
      sendMessage.mockResolvedValue(reply(null));
      await vi.advanceTimersByTimeAsync(1000);
      expect(panels.every(panel => !panel.hasAccess && panel.ended && panel.checkoutStatus === 'failed')).toBe(true);
    } finally {
      disposers.forEach(dispose => dispose());
      vi.useRealTimers();
    }
  });

  it('reads a notification that arrives while its own account request is pending', async () => {
    let finish: ((result: unknown) => void) | undefined;
    sendMessage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const flow = new PlusStore();
    const dispose = flow.setupAccessListener();
    const initializing = flow.initialize();
    const changed = vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0];
    changed({ laterfeedAuthChanged: { newValue: 'purchase-result' } }, 'session');
    sendMessage.mockResolvedValueOnce({ ok: true, action: 'LATERFEED_CHECKOUT', state: {
      configured: true, busy: false, account: { email: 'alex@example.com' },
      plus: { access: 'free', checkout: 'failed' },
    } });
    finish?.({ ok: true, state: { configured: true, busy: true, account: null } });
    await initializing;
    expect(flow.serviceBusy).toBe(false);
    expect(flow.checkoutStatus).toBe('failed');
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual(['LATERFEED_AUTH_STATE', 'LATERFEED_ACCOUNT_UPDATE']);
    dispose();
  });

  it.each(['transport', 'busy'])('keeps verified access when the follow-up checkout read fails with %s', async failure => {
    sendMessage.mockResolvedValueOnce({ ok: true, state: {
      configured: true, busy: false, account: { email: 'alex@example.com' }, plus: { access: 'free' },
    } });
    const flow = new PlusStore();
    await flow.initialize();
    sendMessage.mockResolvedValueOnce({ ok: true, state: {
      configured: true, busy: false, account: { email: 'alex@example.com' },
      plus: { access: 'purchased', accessEndsAt: '2030-01-01T00:00:00Z', checkout: 'saved' },
    } });
    if (failure === 'transport') sendMessage.mockRejectedValueOnce(new Error('Disconnected'));
    else sendMessage.mockResolvedValueOnce({ ok: false, error: 'busy' });
    await flow.refreshAccess();
    expect(flow.access).toBe('purchased');
    expect(flow.error).not.toBe('');
    expect(flow.busy).toBe(false);
  });

  it('retrieves the completed operation when checking worker status', async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, state: { configured: true, busy: true, account: null } });
    const flow = new PlusStore();
    await flow.initialize();
    sendMessage.mockResolvedValueOnce({ plusError: 'checkout-timeout', ok: true, action: 'LATERFEED_CHECKOUT', state: {
      configured: true, busy: false, account: null, plus: { access: 'free' },
    } });
    await flow.refreshAccess();
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual(['LATERFEED_AUTH_STATE', 'LATERFEED_ACCOUNT_UPDATE']);
    expect(flow.error).toContain('didn’t respond in time');
    expect(flow.serviceBusy).toBe(false);
  });

  it('shows a cleanup error while reporting the signed-out account accurately', async () => {
    sendMessage.mockResolvedValueOnce({ plusError: 'settings-reset', ok: true, state: { configured: true, busy: false, account: null,
      plus: { access: 'free', checkout: 'none' } } });
    history.replaceState(null, '', '#plus');
    render(App, { settingsStore: settings });
    expect(await screen.findByRole('alert')).toHaveTextContent('You’re signed out');
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    sendMessage.mockResolvedValueOnce({ ok: true, state: { configured: true, busy: false, account: null,
      plus: { access: 'free', ended: false, checkout: 'none' } } });
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'LATERFEED_RETRY_SETTINGS_RESET' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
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
      type: 'SAVE_ACCOUNT_SETTINGS', dataSyncId: 'real-profile', syncChangedPlaylist: true,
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
    const purchaseMessage = sendMessage.mock.calls.find(([message]) => message.type === 'LATERFEED_CHECKOUT')?.[0];
    if (surface === 'popup') expect(purchaseMessage).toHaveProperty('openFullView', true);
    else expect(purchaseMessage).not.toHaveProperty('openFullView');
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
    await fireEvent.click(screen.getByRole('button', { name: /^LaterFeed Plus/ }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Open in a full tab' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t open the full tab.');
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
