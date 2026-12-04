/** Remote configuration manager for dynamic client versions and runtime parameters. */

import { clearRemoteConfigState, loadRemoteConfigState, saveRemoteConfigState } from '../../shared/storage';
import { LaterFeedApi } from '../../shared/laterfeedApi';
import type { RemoteConfig, RemoteConfigState } from '../../shared/types';
import { bgLogger } from './backgroundLogger';
import { clearInnertubeContextCache } from './innertubeCache';

export const DEFAULT_CLIENT_VERSION = '2.20260205.04.01';

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  innertube: {
    clientVersion: DEFAULT_CLIENT_VERSION,
  },
};

export async function getEffectiveClientVersion(): Promise<string> {
  try {
    const state = await loadRemoteConfigState();
    const version = state?.config.innertube?.clientVersion?.trim();
    return version || DEFAULT_CLIENT_VERSION;
  } catch (error) {
    bgLogger.warn('RemoteConfig', 'Failed to load remote config state, using default version', error);
    return DEFAULT_CLIENT_VERSION;
  }
}

export async function fetchRemoteConfig(options?: { revalidate?: boolean }): Promise<RemoteConfigState> {
  const existingState = await loadRemoteConfigState().catch((error) => {
    bgLogger.warn('RemoteConfig', 'Failed to load existing remote config state from storage:', error);
    return null;
  });

  const origin = __LATERFEED_API_ORIGIN__;
  if (!origin) {
    return existingState ?? { config: DEFAULT_REMOTE_CONFIG };
  }

  const result = await new LaterFeedApi(origin).getRemoteConfig(
    options?.revalidate ? { cache: 'no-cache' } : undefined,
  );
  if (!result.ok) {
    const detail = 'status' in result.error ? `${result.error.kind} (${result.error.status})` : result.error.kind;
    bgLogger.warn('RemoteConfig', `Failed to fetch remote config: ${detail}`);
    return existingState ?? { config: DEFAULT_REMOTE_CONFIG };
  }

  const remoteVersion = result.value.innertube.clientVersion;
  const previousVersion = existingState?.config.innertube?.clientVersion?.trim() || DEFAULT_CLIENT_VERSION;
  const nextVersion = remoteVersion ?? DEFAULT_CLIENT_VERSION;

  if (nextVersion !== previousVersion) {
    bgLogger.info('RemoteConfig', `Innertube clientVersion changed from ${previousVersion} to ${nextVersion}. Invalidation triggered.`);
    try {
      await clearInnertubeContextCache();
    } catch (err) {
      bgLogger.error('RemoteConfig', 'Failed to clear Innertube cache on version update', err);
    }
  }

  if (remoteVersion === null) {
    if (existingState !== null) {
      await clearRemoteConfigState().catch((err) => {
        bgLogger.warn('RemoteConfig', 'Failed to clear remote config state from storage:', err);
      });
    }
    return { config: DEFAULT_REMOTE_CONFIG };
  }

  const newState: RemoteConfigState = {
    config: {
      innertube: {
        clientVersion: remoteVersion,
      },
    },
  };

  if (existingState?.config.innertube?.clientVersion !== remoteVersion) {
    await saveRemoteConfigState(newState).catch((err) => {
      bgLogger.warn('RemoteConfig', 'Failed to save remote config state to storage:', err);
    });
    bgLogger.info('RemoteConfig', `Successfully updated remote config (clientVersion: ${remoteVersion})`);
  }

  return newState;
}
