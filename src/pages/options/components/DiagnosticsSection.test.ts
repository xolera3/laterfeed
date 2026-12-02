import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DiagnosticsSection from './DiagnosticsSection.svelte';
import { createPreviewDiagnostics } from '../preview/diagnostics';

vi.mock('../stores/settings.svelte', () => ({ getSettingsContext: () => ({ showToast: vi.fn() }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('support recording controls', () => {
  it('starts, stops and clears a recording with status and retained keyboard focus', async () => {
    render(DiagnosticsSection, { controls: createPreviewDiagnostics(null) });
    const start = await screen.findByRole('button', { name: 'Start recording' });
    expect(start).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent('Off');
    expect(screen.queryByRole('button', { name: 'Clear recording' })).not.toBeInTheDocument();
    start.focus();
    await fireEvent.click(start);
    const stop = await screen.findByRole('button', { name: 'Stop recording' });
    expect(screen.getByRole('status')).toHaveTextContent('Recording');
    expect(stop).toHaveFocus();
    await fireEvent.click(stop);
    expect(await screen.findByRole('button', { name: 'Start recording' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByText(/Started .*Stopped/)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Clear recording' }));
    expect(screen.queryByRole('button', { name: 'Clear recording' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Off');
    expect(screen.queryByText(/^Started /)).not.toBeInTheDocument();
  });

  it('keeps JSON export available when recording is unavailable and exposes retry/error feedback', async () => {
    render(DiagnosticsSection, { controls: createPreviewDiagnostics('error') });
    expect(await screen.findByRole('alert')).toHaveTextContent('Recording status is unavailable');
    expect(screen.getByRole('status')).toHaveTextContent('Unavailable');
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Retry status' })).toBeEnabled();
    await fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Recording could not be updated');
  });

  it('copies the stopped capture through the same exporter without extension APIs', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(DiagnosticsSection, { controls: createPreviewDiagnostics('stopped') });
    await screen.findByText(/^Started /);
    await fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"status": "stopped"'));
  });
});
