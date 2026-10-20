import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App.svelte';
import { PlusPreviewStore } from './preview.svelte';
import { createPreviewState, readPreviewState, writePreviewState } from './previewState';

let preview: PlusPreviewStore;

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  preview?.destroy();
  vi.restoreAllMocks();
});

function renderPreview() {
  preview = new PlusPreviewStore();
  return render(App, { settingsStore: preview, plusPreview: preview, surface: 'full' });
}

describe('Plus interactions in the real settings UI', () => {
  it('opens a contextual offer, cancels without saving, then applies Full Feed after simulated purchase', async () => {
    renderPreview();
    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    expect(await screen.findByRole('heading', { name: 'Only the videos you saved.' })).toBeInTheDocument();
    expect(readPreviewState().settings.displayMode).toBe('first-row');
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: /^Top Row Replace/ })).toBeChecked());

    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Get LaterFeed Plus' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Simulate successful purchase' }));
    expect(screen.getByRole('heading', { name: 'Plus preview is active' })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Continue with my selection' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: /^Full Feed/ })).toBeChecked());
  });

  it('uses the same gate for a preset and a manually entered sync limit', async () => {
    renderPreview();
    await fireEvent.click(screen.getByText('Advanced Settings'));
    const paidLimits = screen.getByRole('group', { name: 'LaterFeed Plus' });
    expect(paidLimits.querySelectorAll('option')).toHaveLength(3);
    expect(paidLimits).toContainElement(screen.getByRole('option', { name: '1000 videos' }));
    expect(paidLimits).not.toContainElement(screen.getByRole('option', { name: '500 videos (Default)' }));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Videos to cache' }), { target: { value: '1000' } });
    expect(await screen.findByRole('heading', { name: 'Bring more of your library.' })).toBeInTheDocument();
    expect(readPreviewState().settings.maxVideos).toBe(500);
    await fireEvent.click(screen.getByRole('button', { name: 'Back to settings' }));
    await waitFor(() => expect(screen.getByText('Advanced Settings')).toBeInTheDocument());
    await fireEvent.click(screen.getByText('Advanced Settings'));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Videos to cache' }), { target: { value: 'custom' } });
    const input = screen.getByRole('spinbutton', { name: 'Custom Videos to cache' });
    await fireEvent.input(input, { target: { value: '1500' } });
    await fireEvent.change(input, { target: { value: '1500' } });
    expect(await screen.findByRole('heading', { name: 'Bring more of your library.' })).toBeInTheDocument();
    expect(readPreviewState().pending?.value).toBe(1500);
  });

  it('allows an existing Full Feed to switch to Free immediately and gates the return', async () => {
    const state = createPreviewState();
    state.settings.displayMode = 'full-feed';
    writePreviewState(state);
    renderPreview();
    await fireEvent.click(screen.getByRole('radio', { name: /^Mixed Feed/ }));
    expect(screen.getByRole('radio', { name: /^Mixed Feed/ })).toBeChecked();
    expect(screen.queryByRole('heading', { name: 'Only the videos you saved.' })).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('radio', { name: /^Full Feed/ }));
    expect(await screen.findByRole('heading', { name: 'Only the videos you saved.' })).toBeInTheDocument();
  });

  it('shows the playlist offer without changing Watch Later or starting sync', async () => {
    renderPreview();
    await fireEvent.click(screen.getByRole('button', { name: 'Edit playlist' }));
    expect(await screen.findByRole('heading', { name: 'Give any playlist a home.' })).toBeInTheDocument();
    expect(readPreviewState().settings.playlistId).toBe('WL');
    expect(preview.isSyncing).toBe(false);
  });
});
