import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';
import { SettingsStore } from './stores/settings.svelte';
import { PlusStore } from './plus/plus.svelte';
vi.mock('./diagnosticsControls', () => ({ diagnosticsControls: {
  read: async () => null, subscribe: () => () => {}, control: async () => null, generate: async () => '{}',
} }));

beforeEach(() => {
  // Account discovery/storage recovery tests do not exercise the separate worker account API.
  vi.spyOn(PlusStore.prototype, 'initialize').mockResolvedValue();
  vi.spyOn(PlusStore.prototype, 'setupAccessListener').mockReturnValue(() => {});
});

afterEach(() => { cleanup(); history.replaceState(null, '', window.location.pathname); vi.restoreAllMocks(); });

describe('settings before account discovery', () => {
  it('shows a persistent storage error and a retry action while controls stay disabled', async () => {
    let currentStore: SettingsStore | undefined;
    const retry = vi.spyOn(SettingsStore.prototype, 'recoverStorage').mockResolvedValue();
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      currentStore = this;
      this.storageError = 'storage-io-failed';
      this.loaded = false;
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    expect(screen.getByRole('alert')).toHaveTextContent('Settings are unavailable');
    expect(screen.getByRole('alert')).toHaveTextContent('The extension could not access saved settings. Retry storage access.');
    expect(screen.getByRole('group', { name: 'Account settings' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(currentStore?.canEdit).toBe(false);
  });

  it.each([
    ['readiness-timeout', 'Check again', 'Storage is taking longer than expected to respond. Check again.'],
    ['client-version-mismatch', 'Reload page', 'This options page is out of date. Reload it to continue.'],
    ['invalid-storage', 'Open help & diagnostics', 'Saved settings could not be read. Open help to view diagnostics.'],
    ['migration-failed', 'Open help & diagnostics', 'The extension could not safely prepare saved settings. Open help to view diagnostics.'],
    ['unsupported-version', 'Open help & diagnostics', 'These settings need a compatible extension update. Open help to view diagnostics.'],
  ] as const)('shows recovery guidance for %s', async (code, action, message) => {
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      this.storageError = code;
      this.loaded = false;
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: action })).toBeEnabled();
    expect(screen.getByRole('group', { name: 'Account settings' })).toBeDisabled();
  });

  it('checks readiness without retrying a failed initialization', async () => {
    const recovery = vi.spyOn(SettingsStore.prototype, 'recoverStorage').mockResolvedValue();
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      this.storageError = 'readiness-timeout';
      this.loaded = false;
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    await fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(recovery).toHaveBeenCalledTimes(1);
  });

  it('reloads the page when the options client is out of date', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      this.storageError = 'client-version-mismatch';
      this.loaded = false;
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    await fireEvent.click(screen.getByRole('button', { name: 'Reload page' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('opens help and diagnostics for stable storage errors', async () => {
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      this.storageError = 'invalid-storage';
      this.loaded = false;
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    await fireEvent.click(screen.getByRole('button', { name: 'Open help & diagnostics' }));
    expect(await screen.findByText('Diagnostics & Export')).toBeVisible();
  });

  it.each(['uninitialized', 'anonymous'])('keeps settings visible but disabled for an %s session', async state => {
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      this.loaded = true;
      this.needsYouTubeVisit = state === 'uninitialized';
      this.isLoggedOut = state === 'anonymous';
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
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

  it('shows last saved values as a disabled preview while confirming the active account', async () => {
    let currentStore: SettingsStore | undefined;
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      currentStore = this;
      this.loaded = true;
      this.displayedAccountId = 'profile||';
      this.settings = { ...this.settings, enabled: true, filterAds: false, maxVideos: 200 };
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();

    const masterSwitch = screen.getByRole('checkbox', { name: 'Enable for this account' });
    expect(masterSwitch).toBeChecked();
    expect(masterSwitch).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Filter Ads & Promotions' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Filter Ads & Promotions' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Account settings' })).toBeDisabled();
    expect(currentStore?.selectedAccountId).toBeNull();
    expect(currentStore?.canEdit).toBe(false);

    if (!currentStore) throw new Error('Expected mounted settings store');
    currentStore.selectedAccountId = 'profile||';
    currentStore.activeAccountId = 'profile||';
    await tick();
    expect(screen.getByRole('checkbox', { name: 'Enable for this account' })).toBe(masterSwitch);
    expect(masterSwitch).toBeEnabled();
  });

  it('enables the visible controls after the account becomes available', async () => {
    let currentStore: SettingsStore | undefined;
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      currentStore = this;
      this.loaded = true;
    });
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    if (!currentStore) throw new Error('Expected mounted settings store');
    currentStore.selectedAccountId = 'profile||';
    currentStore.displayedAccountId = 'profile||';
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

  it.each([true, false])('keeps the preview switch state for profile confirmation (%s) and animates user toggles', async enabled => {
    let currentStore: SettingsStore | undefined;
    vi.spyOn(SettingsStore.prototype, 'loadAll').mockImplementation(async function (this: SettingsStore) {
      currentStore = this;
      this.loaded = true;
    });
    const save = vi.spyOn(SettingsStore.prototype, 'save').mockResolvedValue();
    vi.spyOn(SettingsStore.prototype, 'setupListeners').mockReturnValue(() => {});
    render(App);
    await tick();
    if (!currentStore) throw new Error('Expected mounted settings store');
    const placeholder = screen.getByRole('checkbox', { name: 'Enable for this account' });
    expect(placeholder).toBeDisabled();
    const openOptions = screen.getByRole('button', { name: 'Open options in new tab' });
    openOptions.focus();
    currentStore.settings.enabled = enabled;
    currentStore.settings.filterAds = false;
    currentStore.settings.maxVideos = 200;
    currentStore.displayedAccountId = 'profile||';
    await tick();
    const previewToggle = screen.getByRole('checkbox', { name: 'Enable for this account' });
    expect(previewToggle).not.toBe(placeholder);
    expect(previewToggle).toBeDisabled();
    if (enabled) expect(previewToggle).toBeChecked();
    else expect(previewToggle).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Filter Ads & Promotions' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Filter Ads & Promotions' })).toBeDisabled();
    expect(openOptions).toHaveFocus();

    currentStore.selectedAccountId = 'profile||';
    currentStore.activeAccountId = 'profile||';
    await tick();
    const toggle = screen.getByRole('checkbox', { name: 'Enable for this account' });
    expect(toggle).toBe(previewToggle);
    expect(toggle).toBeEnabled();
    if (enabled) expect(toggle).toBeChecked();
    else expect(toggle).not.toBeChecked();
    expect(openOptions).toHaveFocus();

    toggle.focus();
    await fireEvent.click(toggle);
    expect(currentStore.settings.enabled).toBe(!enabled);
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('checkbox', { name: 'Enable for this account' })).toBe(toggle);
    expect(toggle).toHaveFocus();
  });
});
