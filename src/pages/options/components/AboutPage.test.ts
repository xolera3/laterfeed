import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import AboutPage from './AboutPage.svelte';
import { createPreviewDiagnostics } from '../preview/diagnostics';

describe('AboutPage', () => {
  it('renders Help & FAQ title and calls onBack when back button is clicked', async () => {
    const onBack = vi.fn();
    render(AboutPage, { onBack, diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText('Help & FAQ')).toBeInTheDocument();

    const backBtn = screen.getByRole('button', { name: 'Back to Settings' });
    expect(backBtn).toBeInTheDocument();
    await fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('renders the partial sync FAQ entry explaining YouTube limitation and preservation', () => {
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText(/Why does sync show "Partial sync \(YouTube limited\)"\?/i)).toBeInTheDocument();
    expect(screen.getByText(/YouTube changes prevented loading your full playlist/i)).toBeInTheDocument();
    expect(screen.getByText(/Existing videos remain safely preserved/i)).toBeInTheDocument();
    expect(screen.getByText(/once a fix is released/i)).toBeInTheDocument();
  });

  it('renders FAQ entries with thread structure', () => {
    render(AboutPage, { onBack: vi.fn(), diagnostics: createPreviewDiagnostics(null) });

    expect(screen.getByText('How are videos ordered in the feed?')).toBeInTheDocument();
    expect(screen.getByText('Why don\'t animated previews play when hovering?')).toBeInTheDocument();
    expect(screen.getByText('When do newly added playlist videos appear?')).toBeInTheDocument();
    expect(screen.getByText(/Why does sync show "Partial sync/i)).toBeInTheDocument();
  });
});
