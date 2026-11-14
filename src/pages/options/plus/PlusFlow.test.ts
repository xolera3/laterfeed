import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.svelte';
import { PlusPreviewStore } from './preview.svelte';
import {
  createPreviewState, downgradePreviewState, PREVIEW_ACCOUNTS, PREVIEW_STORAGE_KEY,
  readPreviewState, writePreviewState,
} from './previewState';
import { DEFAULT_SETTINGS } from '../../../shared/schemas';
import { DEFAULT_PLAYLIST_ID } from '../../../shared/types';
import { accountSettingsKey } from '../../../shared/storage';

let preview: PlusPreviewStore;
let bodyScrollTo: PropertyDescriptor | undefined;

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  bodyScrollTo = Object.getOwnPropertyDescriptor(document.body, 'scrollTo');
  Object.defineProperty(document.body, 'scrollTo', { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  preview?.destroy();
  vi.restoreAllMocks();
  if (bodyScrollTo) Object.defineProperty(document.body, 'scrollTo', bodyScrollTo);
  else Reflect.deleteProperty(document.body, 'scrollTo');
});

function renderPreview() {
  preview = new PlusPreviewStore();
  return render(App, { settingsStore: preview, plusFlow: preview, surface: 'full' });
}

function expectDefaultDisplayModeSelected() {
  const radio = document.querySelector<HTMLInputElement>('input[name="displayMode"][value="first-row"]');
  expect(radio).not.toBeNull();
  expect(radio).toBeChecked();
}

describe('Plus interactions in the real settings UI', () => {
  it.each(['signed-in-free', 'signout-error', 'long-email'])('preserves the %s account fixture through app initialization', async scenario => {
    history.replaceState(null, '', `?ui=${scenario}#plus`);
    renderPreview();
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).not.toBeInTheDocument();
    expect(screen.getByText(scenario === 'long-email' ? 'alex.with.a.very.long.account.address@example.com' : 'alex@example.com')).toBeVisible();
    await act(() => preview.loadAll());
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  it('requires a fresh Scrollable Top Row choice after access returns', async () => {
    renderPreview();
    await fireEvent.click(screen.getByRole('checkbox', { name: /^Scrollable Top Row/ }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeVisible();
    expect(preview.settings.horizontalTopRow).toBe(false);
    await act(() => preview.simulateAccess('trial'));
    expect(screen.queryByRole('button', { name: /Continue with my selection|Explore Plus settings/ })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Scrollable Top Row' })).not.toBeChecked());
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Scrollable Top Row' }));
    expect(screen.getByRole('checkbox', { name: 'Scrollable Top Row' })).toBeChecked();
    const downgraded = downgradePreviewState(readPreviewState());
    writePreviewState(downgraded);
    await act(() => window.dispatchEvent(new StorageEvent('storage', { key: PREVIEW_STORAGE_KEY })));
    expect(screen.getByRole('checkbox', { name: /^Scrollable Top Row/ })).not.toBeChecked();
    for (const profile of Object.values(downgraded.accountSettings.profiles)) {
      expect(profile.settings.horizontalTopRow).toBe(false);
    }
  });

  it('opens an offer, cancels without saving, then applies Full Feed after access is restored', async () => {
    renderPreview();
    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeInTheDocument();
    const personalKey = accountSettingsKey(PREVIEW_ACCOUNTS[0].id);
    expect(readPreviewState().accountSettings.profiles[personalKey].settings.displayMode)
      .toBe(DEFAULT_SETTINGS.displayMode);
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(expectDefaultDisplayModeSelected);

    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    await fireEvent.click(await screen.findByRole('button', { name: /^Buy Plus/ }));
    await act(() => preview.simulateAccess('purchased'));
    expect(screen.getByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Continue with my selection|Explore Plus settings/ })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: /^Full Feed/ })).not.toBeChecked());
    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    expect(screen.getByRole('radio', { name: /^Full Feed/ })).toBeChecked();
    expect(readPreviewState().accountSettings.profiles[personalKey].settings.displayMode).toBe('full-feed');
  });

  it('uses the same gate for a preset and a manually entered sync limit', async () => {
    renderPreview();
    await fireEvent.click(screen.getByText('Advanced Settings'));
    const paidLimits = screen.getByRole('group', { name: 'LaterFeed Plus' });
    expect(paidLimits.querySelectorAll('option')).toHaveLength(3);
    expect(paidLimits).toContainElement(screen.getByRole('option', { name: '1000 videos' }));
    expect(paidLimits).not.toContainElement(screen.getByRole('option', { name: '500 videos (Default)' }));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Videos to cache' }), { target: { value: '1000' } });
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeInTheDocument();
    expect(readPreviewState().accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings.maxVideos)
      .toBe(DEFAULT_SETTINGS.maxVideos);
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByText('Advanced Settings')).toBeInTheDocument());
    await fireEvent.click(screen.getByText('Advanced Settings'));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Videos to cache' }), { target: { value: 'custom' } });
    const input = screen.getByRole('spinbutton', { name: 'Custom Videos to cache' });
    await fireEvent.input(input, { target: { value: '1500' } });
    await fireEvent.change(input, { target: { value: '1500' } });
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeInTheDocument();
    expect(readPreviewState().accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings.maxVideos).toBe(500);
  });

  it('downgrades all paid choices without deleting cache, blocks Quick Sync, and does not restore choices when access returns', async () => {
    const paidState = createPreviewState('trial');
    writePreviewState(paidState);
    renderPreview();

    const cacheBefore = { ...readPreviewState().syncMeta };
    const downgraded = downgradePreviewState(readPreviewState());
    writePreviewState(downgraded);
    await act(() => window.dispatchEvent(new StorageEvent('storage', { key: PREVIEW_STORAGE_KEY })));

    const personalKey = accountSettingsKey(PREVIEW_ACCOUNTS[0].id);
    expectDefaultDisplayModeSelected();
    expect(screen.getByText(DEFAULT_PLAYLIST_ID)).toBeInTheDocument();
    expect(readPreviewState().accountSettings.profiles[personalKey].settings.maxVideos).toBe(DEFAULT_SETTINGS.maxVideos);
    expect(readPreviewState().syncMeta).toEqual(cacheBefore);
    expect(screen.getByRole('button', { name: 'Quick Sync' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Full Sync' })).toBeEnabled();

    await fireEvent.click(screen.getByRole('button', { name: /^LaterFeed Plus/ }));
    expect(await screen.findByRole('heading', { name: 'Your Plus access has ended' })).toBeInTheDocument();
    await fireEvent.click(await screen.findByRole('button', { name: /^Buy Plus/ }));
    await act(() => preview.simulateAccess('purchased'));
    expect(screen.getByRole('heading', { name: 'Enjoy your LaterFeed Plus' })).toBeInTheDocument();
    const backButtons = screen.getAllByRole('button', { name: 'Back to settings' });
    await fireEvent.click(backButtons[backButtons.length - 1]);
    await waitFor(expectDefaultDisplayModeSelected);
    expect(readPreviewState().access).toBe('purchased');
    expect(readPreviewState().accountSettings.profiles[personalKey].settings.displayMode).toBe(DEFAULT_SETTINGS.displayMode);
    expect(readPreviewState().accountSettings.profiles[personalKey].settings.playlistId).toBe(DEFAULT_PLAYLIST_ID);
    expect(readPreviewState().accountSettings.profiles[personalKey].settings.maxVideos).toBe(DEFAULT_SETTINGS.maxVideos);
    expect(readPreviewState().syncMeta).toEqual(cacheBefore);
  });

  it('shows the playlist offer without changing Watch Later or starting sync', async () => {
    renderPreview();
    await fireEvent.click(screen.getByRole('button', { name: 'Edit playlist' }));
    expect(await screen.findByRole('heading', { name: 'More ways to watch your saved videos.' })).toBeInTheDocument();
    expect(readPreviewState().accountSettings.profiles[accountSettingsKey(PREVIEW_ACCOUNTS[0].id)].settings.playlistId)
      .toBe(DEFAULT_PLAYLIST_ID);
    expect(preview.isSyncing).toBe(false);
  });
});
