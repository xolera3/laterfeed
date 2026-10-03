import '@testing-library/jest-dom/vitest';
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
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveClass('status-banner');
    expect(banner).toHaveClass('error');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(screen.getByText('YouTube Account Required')).toBeInTheDocument();
    expect(screen.getByText('Sign in to YouTube to sync your Watch Later playlist.')).toBeInTheDocument();
    expect(container.querySelector('a')).not.toBeInTheDocument();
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
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveClass('warning');
    expect(banner).toHaveAttribute('role', 'status');
    expect(screen.getByText('YouTube Tab Required')).toBeInTheDocument();
    expect(screen.getByText('Open or refresh YouTube to get started.')).toBeInTheDocument();

    const link = container.querySelector('a.banner-action-btn') as HTMLAnchorElement | null;
    expect(link).toBeInTheDocument();
    expect(link).toHaveTextContent('Open');
    expect(link).toHaveAttribute('href', 'https://www.youtube.com');
    expect(link).toHaveAttribute('target', '_blank');
  });
});
