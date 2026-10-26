import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';
import { SettingsStore } from './stores/settings.svelte';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('settings before account discovery', () => {
  it.each(['uninitialized', 'anonymous'])('keeps settings visible but disabled for an %s session', async state => {
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      this.loaded = true;
      this.needsYouTubeVisit = state === 'uninitialized';
      this.isLoggedOut = state === 'anonymous';
    });
    vi.spyOn(SettingsStore.prototype, 'setupStorageListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    expect(screen.getByRole('heading', { name: 'Homepage Display Mode' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Content Filters' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Synchronization' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Advanced Settings' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Account settings' })).toBeDisabled();
    expect(screen.queryByText('—')).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio')[0]).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Filter Ads & Promotions' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit playlist' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Quick Sync' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Full Sync' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Help & FAQ/ })).toBeEnabled();
    const playlist = screen.getByRole('button', { name: /Watch Later/ });
    expect(playlist).toHaveAttribute('aria-disabled', 'true');
    expect(playlist).toHaveAttribute('tabindex', '-1');
    await fireEvent.click(playlist);
    await fireEvent.keyDown(playlist, { key: 'Enter' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('enables the visible controls after the account becomes available', async () => {
    let currentStore: SettingsStore | undefined;
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      currentStore = this;
      this.loaded = true;
    });
    vi.spyOn(SettingsStore.prototype, 'setupStorageListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    if (!currentStore) throw new Error('Expected mounted settings store');
    currentStore.selectedAccountId = 'profile||';
    currentStore.activeAccountId = 'profile||';
    await tick();
    expect(screen.getByRole('group', { name: 'Account settings' })).toBeEnabled();
    expect(screen.getByText('On', { exact: true })).toBeVisible();
    expect(screen.queryByText(/Settings and the On \/ Off switch apply/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio')[0]).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit playlist' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Quick Sync' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Watch Later/ })).toHaveAttribute('tabindex', '0');
  });
});
