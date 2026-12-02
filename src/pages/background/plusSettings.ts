import { resetPaidAccountSettings, resetPaidSettings } from '../../shared/plusSettings';
import { accountSettingsKey, loadAccountSettings, loadSessionInfo, loadSettings } from '../../shared/storage';
import { writeLocalStorage } from '../../shared/storageAccess';
import { runAccountOperation } from './accountOperations';
import { cancelActiveSync } from './syncRunner';

/** Reuse the same all-profile downgrade as the studio. Keep cache/source metadata intact. */
export function resetPlusSettings(): Promise<void> {
  return runAccountOperation(async () => {
    const [profiles, session, settings] = await Promise.all([loadAccountSettings(), loadSessionInfo(), loadSettings()]);
    const accountSettings = resetPaidAccountSettings(profiles);
    const active = session.dataSyncId ? accountSettings.profiles[accountSettingsKey(session.dataSyncId)]?.settings : undefined;
    const next = active ?? resetPaidSettings(settings);
    if (JSON.stringify(profiles) === JSON.stringify(accountSettings) && JSON.stringify(settings) === JSON.stringify(next)) return;
    await cancelActiveSync();
    await writeLocalStorage({ accountSettings, settings: next });
  });
}
