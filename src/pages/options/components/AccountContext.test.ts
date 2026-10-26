import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import AccountContext from './AccountContext.svelte';
import { SettingsStore } from '../stores/settings.svelte';

describe('AccountContext', () => {
  it('shows the bound account without an account-switching control', () => {
    const store = new SettingsStore();
    store.selectedAccountId = 'personal||';
    store.accountName = 'Personal';
    render(AccountContext, { store });
    expect(screen.getByRole('region', { name: 'YouTube account' })).toHaveTextContent('Personal');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('does not offer account selection before identity is available', () => {
    render(AccountContext, { store: new SettingsStore() });
    expect(screen.queryByRole('region', { name: 'YouTube account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
