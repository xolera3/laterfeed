import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlusPage from './PlusPage.svelte';
import { PlusStore } from './plus.svelte';
import { PlusPreviewStore } from './preview.svelte';
import { SettingsStore } from '../stores/settings.svelte';
import { SUPPORT_EMAIL } from '../constants';
import { EMPTY_PLUS_STATE } from '../../../shared/laterfeedPlus';

const offer = {
  group: 'test', plan: 'plus', billingType: 'one_time', amountMinor: 1234,
  currency: 'USD', trialDurationDays: 14, checkoutAvailable: true,
};
const request = vi.fn<typeof fetch>();
const sendMessage = vi.fn();
let settings: SettingsStore;

beforeEach(() => {
  history.replaceState(null, '', '/src/pages/options/index.html');
  localStorage.clear();
  vi.stubGlobal('__LATERFEED_API_ORIGIN__', 'https://api.example.test');
  vi.stubGlobal('fetch', request);
  request.mockReset().mockImplementation(async () => Response.json(offer));
  settings = new SettingsStore();
  settings.selectedAccountId = 'profile';
  sendMessage.mockReset().mockResolvedValue({ ok: true, state: { configured: true, account: null, busy: false } });
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
});

afterEach(() => {
  cleanup();
  settings.destroy();
  vi.unstubAllGlobals();
});

describe('Plus offer in the real component', () => {
  it('retains known terms and buttons when revalidating the offer on a return visit', async () => {
    const flow = new PlusStore();
    const view = render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    await screen.findByText('$12.34');
    view.unmount();
    let finish: (value: Response) => void = () => { throw new Error('Offer read did not start'); };
    request.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    expect(screen.getByText('$12.34')).toBeVisible();
    expect(screen.getByRole('button', { name: /Buy Plus — \$12\.34/ })).toBeEnabled();
    expect(screen.queryByText('Loading current price and trial terms…')).not.toBeInTheDocument();
    await act(() => finish(Response.json({ ...offer, amountMinor: 1500 })));
    expect(await screen.findByText('$15')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(['popup', 'full'] as const)('shows server price and trial terms before sign-in in %s', async surface => {
    const flow = new PlusStore();
    render(PlusPage, { flow, surface, onBack: vi.fn() });
    expect(await screen.findByText('$12.34')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(screen.getByText('Try 14 days free')).toBeVisible();
    expect(screen.getByText('No card. No automatic charge.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Buy Plus — \$12\.34/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument();
    expect(screen.getByText('One-time purchase · All future features included')).toBeVisible();
    expect(screen.getByRole('list', { name: 'Included with Plus' })).toHaveTextContent('Scrollable Top Row');
    await fireEvent.click(screen.getByText('Contact support'));
    expect(screen.getByText(SUPPORT_EMAIL)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copy email' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open email app' })).not.toBeInTheDocument();
    const details = screen.getByText('Trial & purchase details');
    expect(screen.getByText(/Already purchased/)).toBeVisible();
    await fireEvent.click(details);
    expect(screen.getByText(/Trial is available once per account/)).toBeVisible();
    expect(screen.getByText(/Trial is available once per account/)).toHaveTextContent('Free needs no account.');
    expect(flow.hasAccess).toBe(false);
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(['popup', 'full'] as const)('shows price and trial with checkout paused in %s', async surface => {
    request.mockResolvedValueOnce(Response.json({ ...offer, checkoutAvailable: false }));
    render(PlusPage, { flow: new PlusStore(), surface, onBack: vi.fn() });
    const notice = await screen.findByText('Payment temporarily unavailable.');
    expect(notice).toBeVisible();
    expect(screen.getByText('Please check back later.')).toBeVisible();
    const price = screen.getByText('$12.34');
    expect(price).toBeVisible();
    expect(notice.closest('[role="status"]')).not.toContainElement(price);
    expect(screen.getByText('Try 14 days free')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Buy Plus/ })).not.toBeInTheDocument();
  });

  it('applies a checkout pause immediately and ignores availability from an earlier offer read', async () => {
    const flow = new PlusStore();
    const view = render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    const buy = await screen.findByRole('button', { name: /^Buy Plus/ });
    await waitFor(() => expect(buy).toBeEnabled());
    let finish: (value: Response) => void = () => { throw new Error('Offer read did not start'); };
    request.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const earlierOffer = flow.loadOffer();
    sendMessage.mockResolvedValueOnce({ ok: true, state: {
      configured: true, account: null, busy: false, plus: { ...EMPTY_PLUS_STATE, error: 'checkout-paused' },
    } });
    buy.focus();
    await fireEvent.click(buy);
    expect((await screen.findByText('Payment temporarily unavailable.')).closest('[role="status"]')).toHaveFocus();
    expect(screen.getByText('$12.34')).toBeVisible();
    await act(async () => { finish(Response.json({ ...offer, amountMinor: 1300 })); await earlierOffer; });
    expect(screen.queryByRole('button', { name: /^Buy Plus/ })).not.toBeInTheDocument();
    expect(screen.getByText('$13')).toBeVisible();
    view.unmount();
    render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    expect(await screen.findByRole('button', { name: /^Buy Plus/ })).toBeEnabled();
  });

  it.each(['ready', 'failed', 'expired'] as const)('keeps payment checks and only allows continuation of a live attempt (%s)', async checkout => {
    history.replaceState(null, '', `?offer=paused&checkout=${checkout}`);
    const flow = new PlusPreviewStore();
    render(PlusPage, { flow, surface: 'full', onBack: vi.fn() });
    expect(screen.getByRole('button', { name: 'Check payment' })).toBeEnabled();
    if (checkout === 'ready') {
      expect(screen.getByRole('button', { name: 'Continue payment' })).toBeEnabled();
    } else {
      expect(screen.getByText('Payment temporarily unavailable.')).toBeVisible();
      expect(screen.getByText('Please check back later.')).toBeVisible();
      expect(screen.queryByRole('button', { name: /Create new payment link|Try payment again/ })).not.toBeInTheDocument();
    }
    flow.destroy();
  });

  it('coalesces loading and keeps settings unchanged through failure, retry and cancellation', async () => {
    let resolve: (value: Response) => void = () => { throw new Error('Request has not started'); };
    request.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const before = { ...settings.settings };
    const flow = new PlusStore();
    flow.request();
    const onBack = vi.fn();
    render(PlusPage, { flow, surface: 'full', onBack });
    expect(await screen.findByText('Loading current price and trial terms…')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: /^Buy Plus/ })).toBeDisabled();
    const overlapping = flow.loadOffer();
    expect(request).toHaveBeenCalledOnce();
    await act(async () => { resolve(new Response(null, { status: 503 })); await overlapping; });
    expect(screen.getByRole('alert')).toHaveTextContent('LaterFeed is temporarily unavailable. Couldn’t load pricing.');
    expect(screen.queryByText(/\$12\.34/)).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Retry loading offer' }));
    expect(await screen.findByText('$12.34')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Buy Plus/ })).toHaveFocus());
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(2);
    expect(settings.settings).toEqual(before);
  });

  it('leaves the offer and sign-in out of the local Plus mode', async () => {
    vi.stubGlobal('__LATERFEED_API_ORIGIN__', null);
    sendMessage.mockResolvedValue({
      ok: true, state: { configured: false, account: null, busy: false, plus: { ...EMPTY_PLUS_STATE, access: 'development' } },
    });
    render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    expect(await screen.findByRole('heading', { name: 'Plus enabled for development' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Buy Plus/ })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it('reports an offline connection directly when loading the offer fails without internet', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(PlusPage, { flow: new PlusStore(), surface: 'full', onBack: vi.fn() });
    expect(await screen.findByRole('alert')).toHaveTextContent('No internet connection. Couldn’t load pricing.');
  });

  it('keeps studio offer failure isolated from the service and retries with explicit example terms', async () => {
    history.replaceState(null, '', '?offer=unavailable');
    const flow = new PlusPreviewStore();
    render(PlusPage, { flow, surface: 'popup', onBack: vi.fn() });
    expect(screen.getByRole('alert')).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Retry loading offer' }));
    expect(await screen.findByText('$10')).toBeVisible();
    expect(request).not.toHaveBeenCalled();
    expect(flow.hasAccess).toBe(false);
    flow.destroy();
  });
});
