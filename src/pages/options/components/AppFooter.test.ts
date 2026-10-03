import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import AppFooter from './AppFooter.svelte';
import {
  GITHUB_REPO_URL,
  GITHUB_ISSUES_URL,
  CHROME_STORE_URL,
  FIREFOX_STORE_URL,
} from '../constants';

describe('AppFooter', () => {
  it('renders GitHub, Report Issue, Rate us without mailto', () => {
    render(AppFooter, { version: 'v1.4.0' });

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', GITHUB_REPO_URL);

    const githubLink = screen.getByRole('link', { name: /github/i });
    expect(githubLink).toBeInTheDocument();
    expect(githubLink).toHaveAttribute('href', GITHUB_REPO_URL);
    expect(githubLink).toHaveAttribute('target', '_blank');

    const issueLink = screen.getByRole('link', { name: /report issue/i });
    expect(issueLink).toBeInTheDocument();
    expect(issueLink).toHaveAttribute('href', GITHUB_ISSUES_URL);
    expect(issueLink).toHaveAttribute('target', '_blank');

    const rateLink = screen.getByRole('link', { name: /rate us/i });
    expect(rateLink).toBeInTheDocument();
    expect(rateLink).toHaveAttribute('href', CHROME_STORE_URL);
    expect(rateLink).toHaveAttribute('target', '_blank');

    // Mailto is intentionally omitted for clean UX
    expect(screen.queryByRole('link', { name: /contact/i })).not.toBeInTheDocument();
  });

  it('renders firefox store metadata when platform is firefox', () => {
    render(AppFooter, {
      version: 'v1.4.0',
      storeInfo: {
        platform: 'firefox',
        name: 'Firefox Add-ons',
        url: FIREFOX_STORE_URL,
      },
    });

    const rateLink = screen.getByRole('link', { name: /rate us/i });
    expect(rateLink).toBeInTheDocument();
    expect(rateLink).toHaveAttribute('href', FIREFOX_STORE_URL);
    expect(rateLink).toHaveAttribute('title', 'Rate on Firefox Add-ons');
  });
});
