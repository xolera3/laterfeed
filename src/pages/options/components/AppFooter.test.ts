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

    // Version and product name temporarily commented out in UI
    // const versionElem = screen.getByText('v1.4.0');
    // expect(versionElem).toBeDefined();
    // expect(versionElem.id).toBe('footer-version');

    const links = screen.getAllByRole('link');
    expect(links.length).toBe(3);
    expect(links[0].getAttribute('href')).toBe(GITHUB_REPO_URL);

    const githubLink = screen.getByRole('link', { name: /github/i });
    expect(githubLink.getAttribute('href')).toBe(GITHUB_REPO_URL);
    expect(githubLink.getAttribute('target')).toBe('_blank');

    const issueLink = screen.getByRole('link', { name: /report issue/i });
    expect(issueLink.getAttribute('href')).toBe(GITHUB_ISSUES_URL);
    expect(issueLink.getAttribute('target')).toBe('_blank');

    const rateLink = screen.getByRole('link', { name: /rate us/i });
    expect(rateLink.getAttribute('href')).toBe(CHROME_STORE_URL);
    expect(rateLink.getAttribute('target')).toBe('_blank');

    // expect(screen.getByText('LaterFeed – Watch Later Feed for YouTube™')).toBeDefined();
    // Mailto is intentionally omitted for clean UX
    expect(screen.queryByRole('link', { name: /contact/i })).toBeNull();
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
    expect(rateLink.getAttribute('href')).toBe(FIREFOX_STORE_URL);
    expect(rateLink.getAttribute('title')).toBe('Rate on Firefox Add-ons');
  });
});
