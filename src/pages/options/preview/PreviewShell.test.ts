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

describe('UI studio comparisons', () => {
  it.each(['loading', 'unavailable'])('preserves the %s offer scenario in review and standalone URLs without changing preview data', async offer => {
    const state = readPreviewState();
    window.history.replaceState(null, '', `?page=plus&offer=${offer}`);
    render(PreviewShell);
    expect(screen.getByRole('combobox', { name: 'Public offer' })).toHaveValue(offer);
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', `./app.html?surface=popup&icon=sparkles&edit=combined&offer=${offer}#plus`);
    expect(screen.getByRole('link', { name: 'Open standalone ↗' })).toHaveAttribute('href', `./app.html?surface=full&icon=sparkles&edit=combined&offer=${offer}#plus`);
    await waitFor(() => expect(new URLSearchParams(location.search).get('offer')).toBe(offer));
    expect(readPreviewState()).toEqual(state);
  });

  it('restores a linked comparison without resetting the saved preview scenario', async () => {
    const state = createPreviewState('purchased');
    writePreviewState(state);
    window.history.replaceState(null, '', '?surface=full&icon=diamond&edit=inline&page=plus&compare=1');
    render(PreviewShell);

    expect(screen.getByRole('button', { name: 'Full page' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: 'Start from' })).toHaveValue('purchased');
    expect(screen.getByTitle('Accepted LaterFeed preview')).toHaveAttribute('src', './app.html?surface=full&icon=sparkles&edit=combined#plus');
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', './app.html?surface=full&icon=diamond&edit=inline#plus');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('compare')).toBe('1'));
    expect(readPreviewState()).toEqual(state);
  });

  it('adds the accepted variant beside a candidate and preserves the comparison on reload', async () => {
    window.history.replaceState(null, '', '?edit=corner&page=plus');
    render(PreviewShell);
    await fireEvent.click(screen.getByRole('button', { name: 'Compare A/B' }));

    await waitFor(() => expect(screen.getByTitle('Accepted LaterFeed preview')).toHaveAttribute('src', './app.html?surface=popup&icon=sparkles&edit=combined#plus'));
    expect(screen.getByTitle('LaterFeed extension preview')).toHaveAttribute('src', './app.html?surface=popup&icon=sparkles&edit=corner#plus');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('edit')).toBe('corner'));
    cleanup();
    render(PreviewShell);
    expect(screen.getByRole('combobox', { name: 'Playlist edit' })).toHaveValue('corner');
    expect(screen.getByRole('combobox', { name: 'Start page' })).toHaveValue('plus');
    expect(screen.getByRole('button', { name: 'Compare A/B' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('ends access without resetting the cache, applies defaults to both profiles and restores access without old choices', async () => {
    writePreviewState(createPreviewState('trial'));
    const cachedMeta = readPreviewState().syncMeta;
    render(PreviewShell);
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
    await fireEvent.click(screen.getByRole('button', { name: 'Confirm purchase / restore' }));
    const restored = readPreviewState();
    expect(restored.access).toBe('purchased');
    expect(restored.accountSettings).toEqual(ended.accountSettings);
    expect(restored.selectedAccountId).toBe(PREVIEW_ACCOUNTS[1].id);
    expect(restored.syncMeta).toEqual(cachedMeta);
  });

  it('provides a repeatable ended scenario and never grants access on a service failure', async () => {
    render(PreviewShell);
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
