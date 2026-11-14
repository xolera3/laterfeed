import * as v from 'valibot';
import {
  createPreviewState, downgradePreviewState, PREVIEW_ACCOUNTS,
  readPreviewState, writePreviewState,
} from '../plus/previewState';

const ScenarioSchema = v.picklist(['free', 'trial', 'purchased', 'ended']);
const ProfileSchema = v.picklist(['personal', 'work']);

/** Explicit URL fixtures reset isolated preview data on entry; absent/invalid values preserve it. */
export function applyPreviewQuery(params: URLSearchParams): boolean {
  const scenario = v.safeParse(ScenarioSchema, params.get('scenario'));
  const profile = v.safeParse(ProfileSchema, params.get('profile'));
  if (!scenario.success && !profile.success) return true;
  const state = scenario.success
    ? scenario.output === 'ended' ? downgradePreviewState(createPreviewState('trial')) : createPreviewState(scenario.output)
    : readPreviewState();
  if (profile.success) state.selectedAccountId = PREVIEW_ACCOUNTS[profile.output === 'personal' ? 0 : 1].id;
  return writePreviewState(state);
}
