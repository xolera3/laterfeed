import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPlusSettings } from './plusSettings';
import { accountSettingsKey, loadAccountSettings, loadSessionInfo, loadSettings } from '../../shared/storage';
import { writeLocalStorage } from '../../shared/storageAccess';
import { cancelActiveSync } from './syncRunner';
import { DEFAULT_SETTINGS } from '../../shared/schemas';

vi.mock('../../shared/storage', async () => ({
  ...await vi.importActual<typeof import('../../shared/storage')>('../../shared/storage'),
  loadAccountSettings: vi.fn(), loadSessionInfo: vi.fn(), loadSettings: vi.fn(),
}));
vi.mock('../../shared/storageAccess', () => ({ writeLocalStorage: vi.fn(async () => {}) }));
vi.mock('./syncRunner', () => ({ cancelActiveSync: vi.fn(async () => {}) }));

beforeEach(() => vi.clearAllMocks());
describe('production Plus downgrade', () => {
  it('resets every profile and active settings while keeping cache/source metadata outside the write', async () => {
    const paid = { ...DEFAULT_SETTINGS, displayMode: 'full-feed' as const, horizontalTopRow: true, playlistId: 'PL_custom', maxVideos: 2000, filterWatched: true };
    vi.mocked(loadSessionInfo).mockResolvedValue({ sessionIndex: 0, dataSyncId: 'active||' });
    vi.mocked(loadSettings).mockResolvedValue(paid);
    vi.mocked(loadAccountSettings).mockResolvedValue({ version: 1, profiles: {
      [accountSettingsKey('active||')]: { name: 'Personal', settings: paid },
      [accountSettingsKey('work||')]: { name: 'Work', settings: paid },
    } });
    await resetPlusSettings();
    expect(cancelActiveSync).toHaveBeenCalledOnce();
    expect(writeLocalStorage).toHaveBeenCalledExactlyOnceWith({
      settings: { ...DEFAULT_SETTINGS, filterWatched: true },
      accountSettings: { version: 1, profiles: {
        [accountSettingsKey('active||')]: { name: 'Personal', settings: { ...DEFAULT_SETTINGS, filterWatched: true } },
        [accountSettingsKey('work||')]: { name: 'Work', settings: { ...DEFAULT_SETTINGS, filterWatched: true } },
      } },
    });
  });
});
