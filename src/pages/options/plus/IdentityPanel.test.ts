import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import IdentityPanel from './IdentityPanel.svelte';
import type { LaterFeedAuthAction, LaterFeedAuthResult, LaterFeedAuthState } from '../../../shared/laterfeedAuth';

const account = { subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11', expiresAt: '2026-11-05T12:00:00Z', email: 'alex@example.com' };
const state = (value: Partial<LaterFeedAuthState> = {}): LaterFeedAuthResult => ({ ok: true, state: { configured: true, busy: false, account: null, ...value } });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('LaterFeed sign-in UI', () => {
  it('shows a neutral Google account label when email is unavailable and allows logout', async () => {
    render(IdentityPanel, { request: async () => state({ account: { ...account, email: null } }), subscribe: () => () => {} });
    expect(await screen.findByText('Google account — email unavailable')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    expect(screen.queryByText(account.subjectId, { exact: false })).not.toBeInTheDocument();
  });

  it('renders email as text', async () => {
    const email = '<img src=x onerror=alert(1)>@example.com';
    const { container } = render(IdentityPanel, { request: async () => state({ account: { ...account, email } }), subscribe: () => () => {} });
    expect(await screen.findByText(email)).toBeVisible();
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows the saved account and permits logout when the session check fails', async () => {
    const request = vi.fn(async (action: LaterFeedAuthAction): Promise<LaterFeedAuthResult> => action === 'LATERFEED_AUTH_STATE'
      ? { ok: false, error: 'unavailable', state: { configured: true, busy: false, account } } : state());
    render(IdentityPanel, { request, subscribe: () => () => {} });
    expect(await screen.findByText(account.email)).toBeVisible();
    expect(screen.getByText('Saved LaterFeed account')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('The sign-in service is temporarily unavailable.');
    await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
    expect(request).toHaveBeenLastCalledWith('LATERFEED_SIGN_OUT');
  });
  it('shows a useful error for a rejection from the shared storage/version gate', async () => {
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: false, error: 'Reload the extension page to use the current storage format.' }) },
      storage: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
    });
    render(IdentityPanel);
    expect(await screen.findByRole('alert')).toHaveTextContent('Please reload this page and try again.');
  });
  it('starts interactive sign-in only after an explicit click, then signs out', async () => {
    const request = vi.fn(async (action: LaterFeedAuthAction) => state(action === 'LATERFEED_SIGN_IN' ? { account } : {}));
    render(IdentityPanel, { request, subscribe: () => () => {} });
    const button = await screen.findByRole('button', { name: 'Continue with Google' });
    expect(request).toHaveBeenCalledExactlyOnceWith('LATERFEED_AUTH_STATE');
    await fireEvent.click(button);
    expect(await screen.findByText(account.email)).toBeVisible();
    expect(screen.getByText(/This account is separate from your YouTube profile/)).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
    expect(request.mock.calls.map(([action]) => action)).toEqual(['LATERFEED_AUTH_STATE', 'LATERFEED_SIGN_IN', 'LATERFEED_SIGN_OUT']);
  });

  it('retains a cancellation error when the mutation notification precedes its response', async () => {
    let refresh = () => {};
    const request = vi.fn(async (action: LaterFeedAuthAction): Promise<LaterFeedAuthResult> => {
      if (action === 'LATERFEED_SIGN_IN') { refresh(); return { ok: false, error: 'cancelled' }; }
      return state();
    });
    const unsubscribe = vi.fn();
    const view = render(IdentityPanel, { request, subscribe: (callback: () => void) => { refresh = callback; return unsubscribe; } });
    await fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in cancelled.');
    expect(request).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('refreshes after a change from another extension surface', async () => {
    let refresh = () => {};
    const request = vi.fn(async () => state()).mockResolvedValueOnce(state()).mockResolvedValueOnce(state({ account }));
    render(IdentityPanel, { request, subscribe: (callback: () => void) => { refresh = callback; return () => {}; } });
    await screen.findByRole('button', { name: 'Continue with Google' });
    refresh();
    expect(await screen.findByText(account.email)).toBeVisible();
  });

  it('disables duplicate actions while sign-in is pending', async () => {
    const request = vi.fn(async (action: LaterFeedAuthAction) => action === 'LATERFEED_SIGN_IN'
      ? new Promise<LaterFeedAuthResult>(() => {}) : state());
    render(IdentityPanel, { request, subscribe: () => () => {} });
    await fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
  });

  it('offers retry after a transport failure and hides sign-in when the build is unconfigured', async () => {
    const request = vi.fn(async () => state({ configured: false })).mockRejectedValueOnce(new Error('message channel closed'));
    render(IdentityPanel, { request, subscribe: () => () => {} });
    expect(await screen.findByRole('alert')).toHaveTextContent('The extension could not complete');
    await fireEvent.click(screen.getByRole('button', { name: 'Check sign-in again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByText('Sign-in isn’t available in this build.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
  });
});
