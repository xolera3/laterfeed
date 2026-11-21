import '@testing-library/jest-dom/vitest';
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
    
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText(/videos cached/i)).toBeInTheDocument();
    expect(screen.getByText(/1m ago/i)).toBeInTheDocument();
  });

  it('renders syncing state with correct classes', () => {
    const mockStore = {
      syncStatus: 'syncing',
      syncStatusPrimary: 'Syncing YouTube playlist…',
      syncStatusSecondary: 'Quick sync',
      syncMeta: { cachedVideoCount: 42 },
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore });
    
    expect(screen.getByText('Syncing YouTube playlist…')).toBeInTheDocument();
    expect(screen.getByText('Quick sync')).toBeInTheDocument();
    
    const dot = container.querySelector('.status-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass('warning');
    expect(dot).toHaveClass('spinning');
  });

  it('renders playlist changed state with warning dot and action hint', () => {
    const mockStore = {
      syncStatus: 'idle',
      syncMeta: { cachedVideoCount: 42, syncedPlaylistId: 'WL' },
      syncProgress: null,
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store: mockStore, isPlaylistChanged: true });

    expect(screen.getByText('Playlist changed')).toBeInTheDocument();
    expect(screen.getByText('Run Full Sync to load videos')).toBeInTheDocument();

    const dot = container.querySelector('.status-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass('warning');
    expect(dot).not.toHaveClass('spinning');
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

    expect(screen.getByText('Syncing…')).toBeInTheDocument();
    expect(screen.getByText('Full sync')).toBeInTheDocument();
    expect(screen.queryByText('Playlist changed')).not.toBeInTheDocument();

    const dot = container.querySelector('.status-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass('warning');
    expect(dot).toHaveClass('spinning');
  });

  it('keeps an empty secondary row when cancellation has no details', () => {
    const store = {
      syncStatus: 'cancelled',
      syncStatusPrimary: 'Sync cancelled',
      syncStatusSecondary: '',
      syncMeta: { cachedVideoCount: 42 },
    } as unknown as SettingsStore;

    const { container } = render(SyncStatusBar, { store });
    expect(screen.getByText('Sync cancelled')).toBeVisible();
    expect(container.querySelector('.sync-secondary-row')).toBeEmptyDOMElement();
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

    expect(screen.getByText('Sync failed')).toBeInTheDocument();
    expect(screen.getByText('Network error')).toBeInTheDocument();
    expect(screen.queryByText('Playlist changed')).not.toBeInTheDocument();

    const dot = container.querySelector('.status-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass('error');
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

    expect(screen.getByText('Partial sync')).toBeInTheDocument();
    expect(screen.getByText('(YouTube limited)')).toBeInTheDocument();
    expect(screen.getByText('150')).toBeInTheDocument();
    expect(screen.getByText(/videos preserved/i)).toBeInTheDocument();

    const dot = container.querySelector('.status-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass('warning');
    expect(dot).not.toHaveClass('spinning');

    const primaryRow = container.querySelector('.sync-primary-row');
    expect(primaryRow).toBeInTheDocument();
    expect(primaryRow).toHaveAttribute('title', expect.stringContaining('YouTube stopped pagination early'));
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

    expect(screen.getByText('Playlist changed')).toBeInTheDocument();
    expect(screen.queryByText('Partial sync')).not.toBeInTheDocument();

    const dot = container.querySelector('.status-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass('warning');
    expect(dot).not.toHaveClass('spinning');
  });
});
