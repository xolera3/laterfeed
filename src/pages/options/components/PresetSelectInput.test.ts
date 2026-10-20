import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';
import PresetSelectInput from './PresetSelectInput.svelte';
import {
  SYNC_INTERVAL_PRESETS,
  MAX_VIDEOS_PRESETS,
  FULL_SYNC_INTERVAL_PRESETS,
  type PresetOption,
} from '../constants';

describe('PresetSelectInput', () => {
  const customPresets: PresetOption<string>[] = [
    { value: '10', label: '10 minutes' },
    { value: '30', label: '30 minutes' },
    { value: '60', label: '1 hour' },
  ];

  it('renders presets and selects the matching preset value', () => {
    const onchange = vi.fn();
    const { container } = render(PresetSelectInput, {
      id: 'test-sync',
      label: 'Sync Frequency',
      description: 'How often to sync',
      value: '30',
      presets: customPresets,
      allowCustom: true,
      onchange,
    });

    expect(screen.getByLabelText('Sync Frequency')).toBeInTheDocument();
    expect(screen.getByText('How often to sync')).toBeInTheDocument();

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe('30');

    const customWrapper = container.querySelector('#test-sync-custom-wrapper');
    expect(customWrapper).toBeInTheDocument();
    expect(customWrapper).toHaveClass('hidden');
  });

  it('shows custom input when initial value is not in presets', () => {
    const onchange = vi.fn();
    const { container } = render(PresetSelectInput, {
      id: 'test-sync',
      label: 'Sync Frequency',
      value: '25',
      presets: customPresets,
      allowCustom: true,
      customUnit: 'min',
      onchange,
    });

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe('custom');

    const customWrapper = container.querySelector('#test-sync-custom-wrapper');
    expect(customWrapper).toBeInTheDocument();
    expect(customWrapper).not.toHaveClass('hidden');

    const input = screen.getByLabelText('Custom Sync Frequency') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe('25');
  });

  it('calls onchange when a preset is chosen', async () => {
    const onchange = vi.fn();
    render(PresetSelectInput, {
      id: 'test-sync',
      label: 'Sync Frequency',
      value: '10',
      presets: customPresets,
      allowCustom: true,
      onchange,
    });

    const select = screen.getByRole('combobox');
    expect(select).toBeInTheDocument();
    await fireEvent.change(select, { target: { value: '60' } });

    expect(onchange).toHaveBeenCalledWith('60');
  });

  it('recognizes and selects presets inside a named group', async () => {
    const onchange = vi.fn();
    render(PresetSelectInput, {
      id: 'grouped-limit', label: 'Videos to cache', value: 1000,
      presets: [{ value: 500, label: '500 videos' }],
      presetGroup: { label: 'LaterFeed Plus', presets: [{ value: 1000, label: '1000 videos' }] },
      allowCustom: true, onchange,
    });
    const select = screen.getByRole('combobox', { name: 'Videos to cache' });
    expect(select).toHaveValue('1000');
    expect(screen.getByRole('group', { name: 'LaterFeed Plus' })).toContainElement(screen.getByRole('option', { name: '1000 videos' }));
    await fireEvent.change(select, { target: { value: '500' } });
    await fireEvent.change(select, { target: { value: '1000' } });
    expect(onchange).toHaveBeenLastCalledWith(1000);
  });

  it('reveals custom input when user selects Custom option', async () => {
    const onchange = vi.fn();
    const { container } = render(PresetSelectInput, {
      id: 'test-sync',
      label: 'Sync Frequency',
      value: '30',
      presets: customPresets,
      allowCustom: true,
      onchange,
    });

    const select = screen.getByRole('combobox');
    expect(select).toBeInTheDocument();
    await fireEvent.change(select, { target: { value: 'custom' } });

    const customWrapper = container.querySelector('#test-sync-custom-wrapper');
    expect(customWrapper).toBeInTheDocument();
    expect(customWrapper).not.toHaveClass('hidden');
  });

  it('calls clampCustom and onchange when custom input value is committed', async () => {
    const onchange = vi.fn();
    const clampCustom = vi.fn((val: string | number) => `clamped-${val}`);

    render(PresetSelectInput, {
      id: 'test-sync',
      label: 'Sync Frequency',
      value: 'custom-val',
      presets: customPresets,
      allowCustom: true,
      clampCustom,
      onchange,
    });

    const input = screen.getByLabelText('Custom Sync Frequency');
    expect(input).toBeInTheDocument();
    await fireEvent.change(input, { target: { value: '45' } });

    expect(clampCustom).toHaveBeenCalledWith('45');
    expect(onchange).toHaveBeenCalledWith('clamped-45');
  });

  it('renders purely as a select dropdown when allowCustom is false', () => {
    const onchange = vi.fn();
    const { container } = render(PresetSelectInput, {
      id: 'test-full-sync',
      label: 'Full Sync Interval',
      value: '60',
      presets: FULL_SYNC_INTERVAL_PRESETS,
      allowCustom: false,
      onchange,
    });

    const select = screen.getByRole('combobox');
    expect(select).toBeInTheDocument();
    expect(select.querySelectorAll('option')).toHaveLength(FULL_SYNC_INTERVAL_PRESETS.length); // No "Custom…" option
    expect(container.querySelector('.custom-interval-wrapper')).not.toBeInTheDocument();
  });

  it('works with real SYNC_INTERVAL_PRESETS and numeric MAX_VIDEOS_PRESETS', () => {
    const onSyncChange = vi.fn();
    render(PresetSelectInput, {
      id: 'sync-interval',
      label: 'Sync Interval',
      value: '30',
      presets: SYNC_INTERVAL_PRESETS,
      allowCustom: true,
      onchange: onSyncChange,
    });
    expect(screen.getByLabelText('Sync Interval')).toBeInTheDocument();

    const onMaxVideosChange = vi.fn();
    render(PresetSelectInput, {
      id: 'max-videos-preset',
      label: 'Videos to cache',
      value: 500,
      presets: MAX_VIDEOS_PRESETS,
      allowCustom: true,
      onchange: onMaxVideosChange,
    });
    expect(screen.getByLabelText('Videos to cache')).toBeInTheDocument();
  });

  it('retains the custom input value when the user enters a number that matches a preset', async () => {
    let currentValue = '10';
    const onchange = vi.fn((val: string | number) => {
      currentValue = String(val);
    });

    const { rerender } = render(PresetSelectInput, {
      id: 'test-sync',
      label: 'Sync Frequency',
      value: currentValue,
      presets: customPresets,
      allowCustom: true,
      onchange,
    });

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    await fireEvent.change(select, { target: { value: 'custom' } });

    const input = screen.getByLabelText('Custom Sync Frequency') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    await fireEvent.input(input, { target: { value: '30' } });
    await fireEvent.change(input, { target: { value: '30' } });

    expect(onchange).toHaveBeenCalledWith('30');

    // Simulate parent updating prop
    await rerender({
      id: 'test-sync',
      label: 'Sync Frequency',
      value: currentValue,
      presets: customPresets,
      allowCustom: true,
      onchange,
    });

    expect(input).toBeInTheDocument();
    expect(input.value).toBe('30');
    expect(select).toBeInTheDocument();
    expect(select.value).toBe('custom');
  });
});
