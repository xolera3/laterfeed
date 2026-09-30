import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import AboutPage from './AboutPage.svelte';

describe('AboutPage', () => {
  it('renders Help & FAQ title and calls onBack when back button is clicked', async () => {
    const onBack = vi.fn();
    render(AboutPage, { onBack });

    expect(screen.getByText('Help & FAQ')).toBeDefined();

    const backBtn = screen.getByTitle('Back to Settings');
    await fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('renders the partial sync FAQ entry explaining YouTube limitation and preservation', () => {
    render(AboutPage, { onBack: vi.fn() });

    expect(screen.getByText(/Why does sync show "Partial sync \(YouTube limited\)"\?/i)).toBeDefined();
    expect(screen.getByText(/YouTube changes prevented loading your full playlist/i)).toBeDefined();
    expect(screen.getByText(/Existing videos remain safely preserved/i)).toBeDefined();
    expect(screen.getByText(/once a fix is released/i)).toBeDefined();
  });
});
