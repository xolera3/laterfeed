import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PreviewShell from './PreviewShell.svelte';
import { createPreviewState, PREVIEW_ACCOUNTS, readPreviewState, writePreviewState } from '../plus/previewState';
import { accountSettingsKey } from '../../../shared/storage';

beforeEach(() => {
  // Frame contents are integration-tested separately; studio tests inspect the frame URLs.
  const getAttribute = HTMLIFrameElement.prototype.getAttribute;
  vi.spyOn(HTMLIFrameElement.prototype, 'getAttribute').mockImplementation(function (this: HTMLIFrameElement, name: string) {
    return name === 'srcdoc' ? '<html></html>' : getAttribute.call(this, name);
  });
  localStorage.clear();
  window.history.replaceState(null, '', '/src/pages/options/preview/index.html');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('UI studio', () => {
  it.each(['loading', 'unavailable'])('preserves the %s offer scenario in review and standalone URLs without changing preview data', async offer => {
    const state = readPreviewState();
    window.history.replaceState(null, '', `?page=plus&offer=${offer}`);
    render(PreviewShell);
    await fireEvent.click(screen.getByText('Scenarios & simulation'));
    expect(screen.getByRole('combobox', { name: 'Public offer' })).toHaveValue(offer);
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', `./app.html?surface=popup&offer=${offer}#plus`);
    expect(screen.getByRole('link', { name: 'Preview only ↗' })).toHaveAttribute('href', `./app.html?surface=popup&offer=${offer}#plus`);
    await waitFor(() => expect(new URLSearchParams(location.search).get('offer')).toBe(offer));
    expect(readPreviewState()).toEqual(state);
  });

  it('opens with collapsed controls and removes retired design options from old links', async () => {
    const state = createPreviewState('purchased');
    writePreviewState(state);
    window.history.replaceState(null, '', '?surface=full&icon=diamond&edit=inline&page=plus&compare=1');
    const { container } = render(PreviewShell);

    expect(container.querySelector('details')).not.toHaveAttribute('open');
    expect(screen.getByRole('button', { name: 'Full page' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: 'Start from' })).not.toBeVisible();
    expect(screen.getAllByTitle('LaterFeed extension preview')).toHaveLength(1);
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', './app.html?surface=full#plus');
    await waitFor(() => {
      for (const key of ['icon', 'edit', 'compare']) expect(new URLSearchParams(location.search).has(key)).toBe(false);
    });
    expect(readPreviewState()).toEqual(state);
    await fireEvent.click(screen.getByText('Scenarios & simulation'));
    expect(screen.getByRole('combobox', { name: 'Start from' })).toHaveValue('purchased');
    expect(screen.queryByRole('combobox', { name: 'Plus icon' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Playlist edit' })).not.toBeInTheDocument();
  });

  it('applies a linked fixture before mounting the frame and never passes the reset into child navigation', async () => {
    window.history.replaceState(null, '', '?page=plus&scenario=trial&profile=work&checkout=ready&ui=long-email');
    render(PreviewShell);
    expect(readPreviewState()).toMatchObject({ access: 'trial', selectedAccountId: PREVIEW_ACCOUNTS[1].id });
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', './app.html?surface=popup&checkout=ready&ui=long-email#plus');
    expect(screen.getByRole('link', { name: 'Preview only ↗' })).toHaveAttribute('href', './app.html?surface=popup&checkout=ready&ui=long-email#plus');
    await fireEvent.click(screen.getByText('Scenarios & simulation'));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Start from' }), { target: { value: 'free' } });
    await waitFor(() => {
      expect(new URLSearchParams(location.search).get('scenario')).toBe('free');
      expect(new URLSearchParams(location.search).get('profile')).toBe('personal');
    });
  });

  it('keeps account scenarios available without unrelated simulation controls', async () => {
    window.history.replaceState(null, '', '?page=identity&identityScenario=long-email&surface=full');
    render(PreviewShell);
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', './identity.html?surface=full&scenario=long-email');
    await fireEvent.click(screen.getByText('Scenarios & simulation'));
    expect(screen.getByRole('combobox', { name: 'Account scenario' })).toHaveValue('long-email');
    expect(screen.queryByRole('button', { name: 'Confirm purchase' })).not.toBeInTheDocument();
  });

  it('ends access without resetting the cache, applies defaults to both profiles and restores access without old choices', async () => {
    writePreviewState(createPreviewState('trial'));
    const cachedMeta = readPreviewState().syncMeta;
    render(PreviewShell);
    await fireEvent.click(screen.getByText('Scenarios & simulation'));
    await fireEvent.click(screen.getByRole('button', { name: 'End access' }));

    const ended = readPreviewState();
    expect(ended.access).toBe('free');
    expect(ended.phase).toBe('ended');
    expect(ended.syncMeta).toEqual(cachedMeta);
    for (const profile of Object.values(ended.accountSettings.profiles)) {
      expect(profile.settings).toMatchObject({ displayMode: 'first-row', playlistId: 'WL', maxVideos: 500 });
    }
    expect(screen.getByRole('button', { name: 'End access' })).toBeDisabled();

    await fireEvent.change(screen.getByRole('combobox', { name: 'YouTube profile' }), {
      target: { value: PREVIEW_ACCOUNTS[1].id },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Confirm purchase' }));
    const restored = readPreviewState();
    expect(restored.access).toBe('purchased');
    expect(restored.accountSettings).toEqual(ended.accountSettings);
    expect(restored.selectedAccountId).toBe(PREVIEW_ACCOUNTS[1].id);
    expect(restored.syncMeta).toEqual(cachedMeta);
  });

  it('provides a repeatable ended scenario and never grants access on a service failure', async () => {
    render(PreviewShell);
    await fireEvent.click(screen.getByText('Scenarios & simulation'));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Start from' }), { target: { value: 'ended' } });
    const state = readPreviewState();
    expect(state.access).toBe('free');
    expect(state.syncMeta.syncedPlaylistId).not.toBe('WL');
    expect(state.accountSettings.profiles[accountSettingsKey(state.selectedAccountId)].settings.playlistId).toBe('WL');
    await fireEvent.click(screen.getByRole('button', { name: 'Service unavailable' }));
    expect(readPreviewState()).toEqual({ ...state, phase: 'unavailable' });
    expect(screen.queryByRole('option', { name: /existing|temporary/i })).not.toBeInTheDocument();
  });
});
