import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import AccountSelector from './AccountSelector.svelte';
import { SettingsStore } from '../stores/settings.svelte';

describe('AccountSelector', () => {
  it('labels the selected profile and changes it through the native select', async () => {
    const store = new SettingsStore();
    store.accounts = [
      { dataSyncId: 'personal||', label: 'Personal' },
      { dataSyncId: 'work||', label: 'Work' },
    ];
    store.loaded = true;
    store.selectedAccountId = 'personal||';
    const select = vi.spyOn(store, 'selectAccount').mockResolvedValue();
    render(AccountSelector, { store });

    const control = screen.getByRole('combobox', { name: 'YouTube account' });
    expect(control).toHaveValue('personal||');
    expect(control).toBeEnabled();
    expect(screen.getByRole('option', { name: 'Work' })).toBeInTheDocument();
    expect(screen.getByText(/Settings and the On \/ Off switch apply only to this account\./)).toBeInTheDocument();
    await fireEvent.change(control, { target: { value: 'work||' } });
    expect(select).toHaveBeenCalledWith('work||');
  });

  it('leaves the selector disabled before any profile has been identified', () => {
    render(AccountSelector, { store: new SettingsStore() });
    expect(screen.getByRole('combobox', { name: 'YouTube account' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Choose an account' })).toBeInTheDocument();
  });
});
