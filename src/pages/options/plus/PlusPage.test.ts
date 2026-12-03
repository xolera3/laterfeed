import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlusPage from './PlusPage.svelte';
import { PlusStore } from './plus.svelte';
import { PlusPreviewStore } from './preview.svelte';
import {
  PRIVACY_POLICY_URL,
  REFUND_POLICY_URL,
  SUPPORT_EMAIL,
  TERMS_OF_SERVICE_URL,
} from '../constants';
import { EMPTY_PLUS_STATE, type LaterFeedPlusState, type PlusError } from '../../../shared/laterfeedPlus';
import type { LaterFeedAuthResult } from '../../../shared/laterfeedAuth';

let preview: PlusPreviewStore;
const sendMessage = vi.fn();
const paymentState = (checkout: LaterFeedPlusState['checkout'], error: PlusError | null = null,
  access: LaterFeedPlusState['access'] = 'trial'): LaterFeedAuthResult => ({
  ok: true, plusError: error ?? undefined,
  state: {
    configured: true, busy: false,
    account: { subjectId: '253a0f76-ae95-4c19-b903-02b2463e5a11', expiresAt: '2030-01-01T00:00:00Z', email: 'alex@example.com' },
    plus: access === 'trial' || access === 'purchased' ? { access, checkout, accessEndsAt: '2030-01-01T00:00:00Z' }
      : access === 'development' ? { access, checkout } : { ...EMPTY_PLUS_STATE, checkout },
  },
});

beforeEach(() => {
  history.replaceState(null, '', '/src/pages/options/preview/app.html');
  localStorage.clear();
  vi.stubGlobal('__LATERFEED_API_ORIGIN__', 'https://api.example.test');
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    group: 'test', plan: 'plus', billingType: 'one_time', amountMinor: 1000,
    currency: 'USD', trialDurationDays: 7, checkoutAvailable: true,
  })));
  sendMessage.mockReset();
  preview = new PlusPreviewStore();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  preview.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Plus page scenarios', () => {
  it.each(['popup', 'full'] as const)('shows a verification failure and keeps the account visible in %s', async surface => {
    const failedCheck = { ...paymentState('none', 'invalid-response', 'free'), accessFailure: true };
    sendMessage.mockResolvedValue(failedCheck);
    render(PlusPage, { flow: new PlusStore(), surface, onBack: vi.fn() });
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t verify your Plus access.');
    expect(screen.getByText('alex@example.com')).toBeVisible();
    expect(screen.queryByText('Plus isn’t active for this account')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Buy Plus|Continue with Google|Check again/ })).not.toBeInTheDocument();
  });

  it('waits for server confirmation after return and stops when purchased access arrives', async () => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/src/pages/options/index.html?payment-return=1#plus');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let reads = 0;
    sendMessage.mockImplementation(async ({ type }: { type: string }) => {
      if (type !== 'LATERFEED_CHECKOUT_STATE') return paymentState('saved');
      return ++reads === 1 ? paymentState('ready') : paymentState('completed', null, 'purchased');
    });
    render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('heading', { name: 'Confirming your payment' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue payment' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Checking payment…' })).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.getByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(reads).toBe(2);
    expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
      'LATERFEED_AUTH_STATE', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_CHECKOUT_STATE',
    ]);
  });

  it('bounds automatic confirmation reads and leaves manual checking available', async () => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/src/pages/options/index.html?payment-return=1#plus');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    sendMessage.mockImplementation(async ({ type }: { type: string }) => paymentState(type === 'LATERFEED_AUTH_STATE' ? 'saved' : 'ready'));
    render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByText('Payment confirmation hasn’t arrived yet. Select Check payment to check again.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Check payment' })).toBeEnabled();
    const reads = sendMessage.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(sendMessage).toHaveBeenCalledTimes(reads);
    await fireEvent.click(screen.getByRole('button', { name: 'Check payment' }));
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'LATERFEED_PLUS_REFRESH' }));
  });

  it.each(['expired', 'failed', 'completed', 'error', 'signed-out', 'none'] as const)('stops automatic return reads on %s', async outcome => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/src/pages/options/index.html?payment-return=1#plus');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    sendMessage.mockImplementation(async ({ type }: { type: string }) => {
      if (outcome === 'signed-out') return { ok: true, state: { configured: true, busy: false, account: null, plus: EMPTY_PLUS_STATE } };
      if (outcome === 'none') return paymentState('none');
      if (type === 'LATERFEED_AUTH_STATE') return paymentState('saved');
      return outcome === 'error' ? paymentState('ready', 'checkout-unavailable') : paymentState(outcome);
    });
    render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    await act(() => vi.advanceTimersByTimeAsync(0));
    const reads = sendMessage.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(sendMessage).toHaveBeenCalledTimes(reads);
    expect(sendMessage.mock.calls.every(([message]) => message.type === 'LATERFEED_AUTH_STATE' || message.type === 'LATERFEED_CHECKOUT_STATE')).toBe(true);
  });

  it.each(['ordinary', 'hidden', 'unmounted'] as const)('does not keep polling an %s Plus page', async mode => {
    vi.useFakeTimers();
    history.replaceState(null, '', `/src/pages/options/index.html${mode === 'ordinary' ? '' : '?payment-return=1'}#plus`);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    sendMessage.mockImplementation(async ({ type }: { type: string }) => paymentState(type === 'LATERFEED_AUTH_STATE' ? 'saved' : 'ready'));
    const view = render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    await act(() => vi.advanceTimersByTimeAsync(0));
    if (mode === 'hidden') hidden.mockReturnValue(true);
    if (mode === 'unmounted') view.unmount();
    const reads = sendMessage.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(sendMessage).toHaveBeenCalledTimes(reads);
  });

  it.each(['popup', 'full'] as const)('shows local development access without account or payment actions on %s', async surface => {
    sendMessage.mockResolvedValue({ ok: true, state: {
      configured: false, busy: false, account: null, plus: { checkout: 'none', access: 'development' },
    } } satisfies LaterFeedAuthResult);
    const flow = new PlusStore();
    const onBack = vi.fn();
    render(PlusPage, { flow, surface, onBack });
    expect(await screen.findByRole('heading', { name: 'Plus enabled for development' })).toBeVisible();
    expect(screen.getByText('All Plus features are unlocked locally. No account or payment is required.')).toBeVisible();
    expect(flow.hasAccess).toBe(true);
    expect(screen.queryByRole('button', { name: /Google|Buy Plus|Sign out|payment/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Trial & purchase details')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Legal documents' })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('delays a slow initial check by 250ms and reveals the actual account as soon as it arrives', async () => {
    vi.useFakeTimers();
    let finish: (result: LaterFeedAuthResult) => void = () => { throw new Error('Read did not start'); };
    sendMessage.mockResolvedValue(paymentState('none'));
    sendMessage.mockImplementationOnce(() => new Promise<LaterFeedAuthResult>(resolve => { finish = resolve; }));
    render(PlusPage, { flow: new PlusStore(), surface: 'popup', onBack: vi.fn() });
    await act(() => vi.advanceTimersByTimeAsync(249));
    expect(screen.queryByText('Checking your Plus access…')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText('Checking your Plus access…')).toBeVisible();
    await act(() => finish(paymentState('none')));
    expect(screen.getByRole('heading', { name: 'Your Plus trial is active' })).toBeVisible();
    expect(screen.queryByText('Checking your Plus access…')).not.toBeInTheDocument();
  });

  it('does not flash a progress label for a fast payment check or leak its timer into the next check', async () => {
    vi.useFakeTimers();
    preview.simulateAccess('trial');
    preview.checkoutStatus = 'ready';
    let finish: () => void = () => { throw new Error('Check did not start'); };
    vi.spyOn(preview, 'refreshAccess').mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    render(PlusPage, { flow: preview, surface: 'popup', onBack: vi.fn() });
    const check = screen.getByRole('button', { name: 'Check payment' });
    check.focus();
    await fireEvent.click(check);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(check).toHaveAccessibleName('Check payment');
    expect(check).toHaveAttribute('aria-disabled', 'true');
    await act(() => finish());
    expect(check).toHaveAttribute('aria-disabled', 'false');
    expect(check).toHaveFocus();
    await fireEvent.click(check);
    await act(() => vi.advanceTimersByTimeAsync(249));
    expect(check).toHaveAccessibleName('Check payment');
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(check).toHaveAccessibleName('Checking payment…');
    await act(() => finish());
    expect(check).toHaveAccessibleName('Check payment');
  });

  it('keeps the current content and empty feedback during background access and payment reads', async () => {
    vi.useFakeTimers();
    preview.simulateAccess('trial');
    preview.checkoutStatus = 'ready';
    render(PlusPage, { flow: preview, surface: 'full', onBack: vi.fn() });
    const title = screen.getByRole('heading', { name: 'Finish on the payment page' });
    const refreshing = preview.refreshAccess();
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(screen.getByRole('heading', { name: 'Finish on the payment page' })).toBe(title);
    expect(screen.queryByText(/Checking your Plus access|Checking your payment|Working on your Plus request/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check payment' })).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(750); await refreshing; });
  });

  it('shows the Google instruction immediately and reports a fast cancellation without delayed stale progress', async () => {
    vi.useFakeTimers();
    let finish: (result: LaterFeedAuthResult) => void = () => { throw new Error('Sign-in did not start'); };
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, busy: false, account: null } });
    const flow = new PlusStore();
    await flow.initialize();
    render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    sendMessage.mockImplementationOnce(() => new Promise<LaterFeedAuthResult>(resolve => { finish = resolve; }));
    await fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(screen.queryByText(/Working on your Plus request|Opening Google/)).not.toBeInTheDocument();
    await act(() => { flow.progress = 'signing-in'; flow.serviceBusy = true; });
    expect(screen.getByText('Complete sign-in in the Google window.')).toBeVisible();
    await act(async () => { finish({ ok: false, error: 'cancelled' }); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('Sign-in cancelled.')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByText('Complete sign-in in the Google window.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  });

  it('keeps the signed-in Free summary while a local operation is pending', async () => {
    history.replaceState(null, '', '?ui=signed-in-free');
    preview.destroy();
    preview = new PlusPreviewStore();
    let finish: () => void = () => { throw new Error('Sign-out did not start'); };
    vi.spyOn(preview, 'signOut').mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    render(PlusPage, { flow: preview, surface: 'full', onBack: vi.fn() });
    const title = screen.getByRole('heading', { name: 'Plus isn’t active for this account' });
    await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('heading', { name: 'Plus isn’t active for this account' })).toBe(title);
    await act(() => finish());
  });

  it('shows an initial transport failure without feedback actions', async () => {
    sendMessage.mockRejectedValueOnce(new Error('Worker unavailable'));
    render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    expect(await screen.findByRole('alert')).toHaveTextContent('background service didn’t respond');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Get help' })).not.toBeInTheDocument();
  });

  it.each(['popup', 'full'] as const)('renders the worker Google stage on opening another %s window', async surface => {
    sendMessage.mockResolvedValue({ ok: true, state: { configured: true, busy: true, progress: 'signing-in', account: null } });
    render(PlusPage, { flow: new PlusStore(), surface, onBack: vi.fn() });
    expect(await screen.findByText('Complete sign-in in the Google window.')).toBeVisible();
    expect(screen.queryByText('Preparing your payment page…')).not.toBeInTheDocument();
    expect(screen.queryByText('Checking your Plus access…')).not.toBeInTheDocument();
  });

  it('does not flash a Free offer before the saved account check resolves or steal focus on its result', async () => {
    let finish: (value: unknown) => void = () => { throw new Error('Account check did not start'); };
    sendMessage.mockResolvedValue(paymentState('none', null, 'purchased'));
    sendMessage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(PlusPage, { flow: new PlusStore(), surface: 'popup', onBack: vi.fn() });
    expect(screen.queryByText('Checking your Plus access…')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Buy Plus|Continue with Google/ })).not.toBeInTheDocument();
    const back = screen.getByRole('button', { name: 'Back to settings' });
    back.focus();
    await act(() => finish(paymentState('none', null, 'purchased')));
    expect(await screen.findByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Go to settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Buy Plus/ })).not.toBeInTheDocument();
    expect(back).toHaveFocus();
  });

  it('allows existing customers to sign in during an offer outage and gives activation a keyboard destination', async () => {
    preview.offerState = { status: 'unavailable', reason: 'unavailable' };
    render(PlusPage, { flow: preview, surface: 'popup', onBack: vi.fn() });
    const signIn = screen.getByRole('button', { name: 'Continue with Google' });
    signIn.focus();
    await fireEvent.click(signIn);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your Plus trial is active' })).toHaveFocus());
    expect(screen.getByRole('heading', { name: 'Your Plus trial is active' })).toBeVisible();
  });

  it('treats cancellation as a neutral status with the main sign-in action and no duplicate retry', async () => {
    history.replaceState(null, '', '?ui=cancelled');
    preview.destroy();
    preview = new PlusPreviewStore();
    const signIn = vi.spyOn(preview, 'signIn');
    render(PlusPage, { flow: preview, surface: 'full', onBack: vi.fn() });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Your Plus access' })).getByRole('status')).toHaveTextContent('Sign-in cancelled.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(signIn).toHaveBeenCalledOnce();
    expect(screen.queryByText('Sign-in cancelled.')).not.toBeInTheDocument();
  });

  it.each(['pending', 'unknown'] as const)('keeps %s payment on the same attempt without a new-purchase action', async checkout => {
    preview.checkoutStatus = checkout;
    const continueCheckout = vi.spyOn(preview, 'checkout');
    const restart = vi.spyOn(preview, 'restartCheckout');
    render(PlusPage, { flow: preview, surface: 'full', onBack: vi.fn() });
    expect(screen.queryByRole('button', { name: /Buy Plus|Try payment again|Create new payment link|^Check payment$/ })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Check payment preparation' }));
    expect(continueCheckout).toHaveBeenCalledWith('full');
    expect(restart).not.toHaveBeenCalled();
  });

  it('shows trial access alongside the unfinished payment without treating trial as purchase completion', () => {
    preview.simulateAccess('trial');
    preview.checkoutStatus = 'ready';
    render(PlusPage, { flow: preview, surface: 'popup', onBack: vi.fn() });
    expect(screen.getByRole('heading', { name: 'Your Plus trial is active' })).toBeVisible();
    expect(screen.queryByText('Trial active', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to settings' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue payment' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Check payment' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Buy Plus/ })).not.toBeInTheDocument();
  });

  it.each(['ready', 'expired', 'unavailable'] as const)('keeps the current payment content through both check phases, then displays %s', async outcome => {
    sendMessage.mockResolvedValue(paymentState('ready'));
    const flow = new PlusStore();
    render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    await screen.findByRole('heading', { name: 'Finish on the payment page' });
    await waitFor(() => expect(flow.busy).toBe(false));
    sendMessage.mockClear();
    let finishAccess: (result: LaterFeedAuthResult) => void = () => { throw new Error('Access read did not start'); };
    let finishCheckout: (result: LaterFeedAuthResult) => void = () => { throw new Error('Checkout read did not start'); };
    sendMessage.mockImplementation((message: { type: string }) => message.type === 'LATERFEED_PLUS_REFRESH'
      ? new Promise<LaterFeedAuthResult>(resolve => { finishAccess = resolve; })
      : new Promise<LaterFeedAuthResult>(resolve => { finishCheckout = resolve; }));
    const title = screen.getByRole('heading', { name: 'Finish on the payment page' });
    const check = screen.getByRole('button', { name: 'Check payment' });
    check.focus();
    await fireEvent.click(check);
    expect(screen.getByRole('button', { name: 'Check payment' })).toBe(check);
    expect(check).toHaveAttribute('aria-busy', 'true');
    expect(check).toHaveFocus();
    await fireEvent.click(check);
    expect(sendMessage.mock.calls.filter(([message]) => message.type === 'LATERFEED_PLUS_REFRESH')).toHaveLength(1);
    expect(await screen.findByRole('button', { name: 'Checking payment…' })).toBe(check);
    expect(screen.queryByText('Checking your Plus access…')).not.toBeInTheDocument();
    await act(() => finishAccess(paymentState('ready')));
    expect(screen.getByRole('heading', { name: 'Finish on the payment page' })).toBe(title);
    expect(screen.queryByRole('heading', { name: 'Continue your purchase' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Checking payment…' })).toBe(check);
    expect(flow.checkoutStatus).toBe('ready');
    await act(() => finishCheckout(outcome === 'unavailable' ? paymentState('ready', 'checkout-unavailable') : paymentState(outcome)));
    await waitFor(() => expect(flow.busy).toBe(false));
    expect(await screen.findByRole('button', { name: 'Check payment' })).toBe(check);
    expect(check).toHaveFocus();
    if (outcome === 'expired') expect(screen.getByRole('heading', { name: 'Your payment link expired' })).toBeVisible();
    else expect(screen.getByRole('heading', { name: 'Finish on the payment page' })).toBe(title);
    if (outcome === 'unavailable') expect(screen.getByRole('alert')).toHaveTextContent('Payment service is temporarily unavailable.');
  });

  it('removes the signed-in account and checkout controls after signing out of an unfinished purchase', async () => {
    preview.simulateAccess('trial');
    preview.checkoutStatus = 'ready';
    render(PlusPage, { flow: preview, surface: 'popup', onBack: vi.fn() });
    await fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Continue payment|Check payment|Sign out/ })).not.toBeInTheDocument();
  });

  it.each([true, false])('offers a copyable support email with honest clipboard feedback (success: %s)', async success => {
    const writeText = vi.fn(async () => { if (!success) throw new Error('Clipboard unavailable'); });
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
    render(PlusPage, { flow: preview, surface: 'full', onBack: vi.fn() });
    await fireEvent.click(screen.getByText('Contact support'));
    await fireEvent.click(screen.getByRole('button', { name: 'Copy email' }));
    expect(writeText).toHaveBeenCalledWith(SUPPORT_EMAIL);
    if (success) expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
    else expect(await screen.findByText('Couldn’t copy. Select and copy the address above.')).toBeVisible();
    expect(screen.getByText(SUPPORT_EMAIL)).toBeVisible();
  });

  it('shows links to public legal documents in the footer', () => {
    render(PlusPage, { flow: preview, surface: 'full', onBack: vi.fn() });
    const legal = screen.getByRole('navigation', { name: 'Legal documents' });
    for (const [label, href] of [
      ['Privacy', PRIVACY_POLICY_URL],
      ['Terms', TERMS_OF_SERVICE_URL],
      ['Refunds', REFUND_POLICY_URL],
    ] as const) {
      const link = within(legal).getByRole('link', { name: label });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });
});
