import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import AccountContext from './AccountContext.svelte';
import { SettingsStore } from '../stores/settings.svelte';

describe('AccountContext', () => {
  it('explains account-scoped settings without displaying account identity', () => {
    const store = new SettingsStore();
    store.selectedAccountId = 'personal||';
    render(AccountContext, { store });
    expect(screen.getByRole('region', { name: 'YouTube account' })).toHaveTextContent('Settings and the On / Off switch apply only to this account.');
    expect(screen.queryByText('personal||')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('does not offer account selection before identity is available', () => {
    render(AccountContext, { store: new SettingsStore() });
    expect(screen.queryByRole('region', { name: 'YouTube account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
