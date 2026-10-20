import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PreviewShell from './PreviewShell.svelte';
import { createPreviewState, readPreviewState, writePreviewState } from '../plus/previewState';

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
  it('restores a linked comparison without resetting the saved preview scenario', async () => {
    const state = createPreviewState();
    state.access = 'purchased';
    state.settings.maxVideos = 2000;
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
});
