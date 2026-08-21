import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import SyncStatusBar from './SyncStatusBar.svelte';
import type { SettingsStore } from '../stores/settings.svelte';

describe('SyncStatusBar', () => {
  it('renders idle state correctly', () => {
    const mockStore = {
      syncStatus: 'idle',
      syncMeta: { cachedVideoCount: 42, lastQuickSyncTime: Date.now() - 60000 },
      syncProgress: null,
    } as unknown as SettingsStore;

    render(SyncStatusBar, { store: mockStore });
    
    expect(screen.getByText('42')).toBeDefined();
    expect(screen.getByText(/videos cached/i)).toBeDefined();
    expect(screen.getByText(/1m ago/i)).toBeDefined();
  });

  it('renders syncing state with correct classes', () => {
    const mockStore = {
      syncStatus: 'syncing',
      syncStatusPrimary: 'Syncing YouTube playlist…',
      syncStatusSecondary: 'Quick sync',
      syncMeta: { cachedVideoCount: 42 },
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore });
    
    expect(screen.getByText('Syncing YouTube playlist…')).toBeDefined();
    expect(screen.getByText('Quick sync')).toBeDefined();
    
    const dot = container.querySelector('.status-dot');
    expect(dot?.classList.contains('warning')).toBe(true);
    expect(dot?.classList.contains('spinning')).toBe(true);
  });
});
