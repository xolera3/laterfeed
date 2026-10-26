import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import DisplayModeSection from './DisplayModeSection.svelte';
import { createSettingsStore, type SettingsStore } from '../stores/settings.svelte';

let store: SettingsStore;
vi.mock('../stores/settings.svelte', async importOriginal => {
  const original = await importOriginal<typeof import('../stores/settings.svelte')>();
  return { ...original, getSettingsContext: () => store };
});
beforeEach(() => {
  store = createSettingsStore();
  store.loaded = true;
  store.selectedAccountId = 'profile||';
  vi.spyOn(store, 'save').mockResolvedValue();
});
afterEach(() => { cleanup(); store.destroy(); vi.restoreAllMocks(); });

describe('horizontal top-row setting', () => {
  it('saves the toggle and retains it when switching between both top-row modes', async () => {
    render(DisplayModeSection);
    expect(screen.getByText(/Reload YouTube/)).toBeInTheDocument();
    const toggle = screen.getByRole('checkbox', { name: 'Scrollable Top Row' });
    expect(screen.getByText('Scroll horizontally through more saved videos in the top row.')).toBeInTheDocument();
    expect(toggle).not.toBeChecked();
    await fireEvent.click(toggle);
    expect(store.settings.horizontalTopRow).toBe(true);
    expect(store.save).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByRole('radio', { name: /Top Row & Mixed/ }));
    expect(screen.getByRole('checkbox', { name: 'Scrollable Top Row' })).toBeChecked();
    await fireEvent.click(screen.getByRole('radio', { name: /^Mixed/ }));
    expect(screen.queryByRole('checkbox', { name: 'Scrollable Top Row' })).not.toBeInTheDocument();
    expect(store.settings.horizontalTopRow).toBe(true);
  });
});
