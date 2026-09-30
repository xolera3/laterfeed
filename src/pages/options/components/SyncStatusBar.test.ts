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

  it('renders playlist changed state with warning dot and action hint', () => {
    const mockStore = {
      syncStatus: 'idle',
      syncMeta: { cachedVideoCount: 42, syncedPlaylistId: 'WL' },
      syncProgress: null,
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore, isPlaylistChanged: true });

    expect(screen.getByText('Playlist changed')).toBeDefined();
    expect(screen.getByText('Run Full Sync to load videos')).toBeDefined();

    const dot = container.querySelector('.status-dot');
    expect(dot?.classList.contains('warning')).toBe(true);
    expect(dot?.classList.contains('spinning')).toBe(false);
  });

  it('syncing state takes precedence over isPlaylistChanged: true', () => {
    const mockStore = {
      syncStatus: 'syncing',
      syncStatusPrimary: 'Syncing…',
      syncStatusSecondary: 'Full sync',
      syncMeta: { cachedVideoCount: 42, syncedPlaylistId: 'WL' },
      syncProgress: null,
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore, isPlaylistChanged: true });

    expect(screen.getByText('Syncing…')).toBeDefined();
    expect(screen.getByText('Full sync')).toBeDefined();
    expect(screen.queryByText('Playlist changed')).toBeNull();

    const dot = container.querySelector('.status-dot');
    expect(dot?.classList.contains('warning')).toBe(true);
    expect(dot?.classList.contains('spinning')).toBe(true);
  });

  it('error state takes precedence over isPlaylistChanged: true', () => {
    const mockStore = {
      syncStatus: 'error',
      syncStatusPrimary: 'Sync failed',
      syncStatusSecondary: 'Network error',
      syncMeta: { cachedVideoCount: 42, syncedPlaylistId: 'WL' },
      syncProgress: null,
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore, isPlaylistChanged: true });

    expect(screen.getByText('Sync failed')).toBeDefined();
    expect(screen.getByText('Network error')).toBeDefined();
    expect(screen.queryByText('Playlist changed')).toBeNull();

    const dot = container.querySelector('.status-dot');
    expect(dot?.classList.contains('error')).toBe(true);
  });

  it('renders truncated sync state with warning dot and partial sync text', () => {
    const mockStore = {
      syncStatus: 'idle',
      syncMeta: {
        cachedVideoCount: 150,
        lastFullSyncTime: Date.now() - 60000,
        isTruncated: true,
      },
      syncProgress: null,
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore });

    expect(screen.getByText('Partial sync')).toBeDefined();
    expect(screen.getByText('(YouTube limited)')).toBeDefined();
    expect(screen.getByText('150')).toBeDefined();
    expect(screen.getByText(/videos preserved/i)).toBeDefined();

    const dot = container.querySelector('.status-dot');
    expect(dot?.classList.contains('warning')).toBe(true);
    expect(dot?.classList.contains('spinning')).toBe(false);

    const primaryRow = container.querySelector('.sync-primary-row');
    expect(primaryRow?.getAttribute('title')).toContain('YouTube stopped pagination early');
  });

  it('isPlaylistChanged takes precedence over isTruncated: true', () => {
    const mockStore = {
      syncStatus: 'idle',
      syncMeta: {
        cachedVideoCount: 150,
        lastFullSyncTime: Date.now() - 60000,
        isTruncated: true,
      },
      syncProgress: null,
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore, isPlaylistChanged: true });

    expect(screen.getByText('Playlist changed')).toBeDefined();
    expect(screen.queryByText('Partial sync')).toBeNull();

    const dot = container.querySelector('.status-dot');
    expect(dot?.classList.contains('warning')).toBe(true);
    expect(dot?.classList.contains('spinning')).toBe(false);
  });
});
