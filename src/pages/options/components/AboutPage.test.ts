import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, it, expect, vi } from 'vitest';
import AboutPage from './AboutPage.svelte';
import { createPreviewDiagnostics } from '../preview/diagnostics';

describe('AboutPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders Help & FAQ title and calls onBack when back button is clicked', async () => {
    const onBack = vi.fn();
    render(AboutPage, { onBack, diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText('Help & FAQ')).toBeInTheDocument();

    const backBtn = screen.getByRole('button', { name: 'Back to Settings' });
    expect(backBtn).toBeInTheDocument();
    await fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('renders FAQ entries with thread structure', () => {
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText('How are videos ordered in the feed?')).toBeInTheDocument();
    expect(screen.getByText('Why don\'t animated previews play when hovering?')).toBeInTheDocument();
    expect(screen.getByText('When do newly added playlist videos appear?')).toBeInTheDocument();
  });

  it('shows the suggested keys and opens Chrome shortcut settings', async () => {
    const create = vi.fn().mockResolvedValue({});
    vi.stubGlobal('chrome', { tabs: { create } });
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText('Alt+Shift+F')).toBeInTheDocument();
    expect(screen.getByText('Alt+Shift+S')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('link', { name: 'Manage shortcuts' }));
    expect(create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
  });

  it('opens Firefox shortcut settings through the commands API', async () => {
    const openShortcutSettings = vi.fn().mockResolvedValue(undefined);
    const create = vi.fn();
    vi.stubGlobal('chrome', {
      runtime: { getURL: () => 'moz-extension://test/' },
      commands: { openShortcutSettings },
      tabs: { create },
    });
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    await fireEvent.click(screen.getByRole('link', { name: 'Manage shortcuts' }));
    expect(openShortcutSettings).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it('links to Mozilla instructions when Firefox has no shortcut settings API', () => {
    vi.stubGlobal('chrome', { runtime: { getURL: () => 'moz-extension://test/' } });
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByRole('link', { name: 'Manage shortcuts' })).toHaveAttribute(
      'href', 'https://support.mozilla.org/en-US/kb/manage-extension-shortcuts-firefox',
    );
  });

  it('displays the installed manifest version when available', () => {
    vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '1.0.0' }) } });
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText('v1.0.0')).toBeInTheDocument();
  });
});
