import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import StatusBanner from './StatusBanner.svelte';

describe('StatusBanner', () => {
  it('renders error banner correctly', () => {
    const { container } = render(StatusBanner, {
      id: 'test-error',
      variant: 'error',
      title: 'YouTube Account Required',
      description: 'Sign in to YouTube to sync your Watch Later playlist.',
    });

    const banner = container.querySelector('#test-error');
    expect(banner).toBeDefined();
    expect(banner?.classList.contains('status-banner')).toBe(true);
    expect(banner?.classList.contains('error')).toBe(true);
    expect(banner?.getAttribute('role')).toBe('alert');
    expect(screen.getByText('YouTube Account Required')).toBeDefined();
    expect(screen.getByText('Sign in to YouTube to sync your Watch Later playlist.')).toBeDefined();
    expect(container.querySelector('a')).toBeNull();
  });

  it('renders warning banner with action link', () => {
    const { container } = render(StatusBanner, {
      id: 'test-warning',
      variant: 'warning',
      title: 'YouTube Tab Required',
      description: 'Open or refresh YouTube to get started.',
      actionText: 'Open',
      actionHref: 'https://www.youtube.com',
    });

    const banner = container.querySelector('#test-warning');
    expect(banner?.classList.contains('warning')).toBe(true);
    expect(banner?.getAttribute('role')).toBe('status');
    expect(screen.getByText('YouTube Tab Required')).toBeDefined();
    expect(screen.getByText('Open or refresh YouTube to get started.')).toBeDefined();

    const link = container.querySelector('a.banner-action-btn') as HTMLAnchorElement | null;
    expect(link).toBeDefined();
    expect(link?.textContent?.trim()).toBe('Open');
    expect(link?.href).toBe('https://www.youtube.com/');
    expect(link?.target).toBe('_blank');
  });
});
