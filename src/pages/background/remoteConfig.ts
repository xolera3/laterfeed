/** Remote configuration manager for dynamic client versions and runtime parameters. */

import * as v from 'valibot';
import { loadRemoteConfigState, saveRemoteConfigState } from '../../shared/storage';
import { RemoteConfigSchema } from '../../shared/schemas';
import type { RemoteConfig, RemoteConfigState } from '../../shared/types';
import { bgLogger } from './backgroundLogger';
import { clearInnertubeContextCache } from './innertubeCache';

export const DEFAULT_CLIENT_VERSION = '2.20260205.04.01';

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  innertube: {
    clientVersion: DEFAULT_CLIENT_VERSION,
  },
};

// export const REMOTE_CONFIG_URL =
//   'https://raw.githubusercontent.com/xolera3/yt-watchlater/main/config/remote-config.json';
export const REMOTE_CONFIG_URL =
  'https://gist.githubusercontent.com/xolera3/ab0a966626f668ac3b4133e9388fdb60/raw/remote-config.json'; // test

const FETCH_TIMEOUT_MS = 3_000; // 3 seconds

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

export async function fetchRemoteConfig(): Promise<RemoteConfigState> {
  const existingState = await loadRemoteConfigState().catch((error) => {
    bgLogger.warn('RemoteConfig', 'Failed to load existing remote config state from storage:', error);
    return null;
  });

  const headers = new Headers();
  if (existingState?.etag) {
    headers.set('If-None-Match', existingState.etag);
  }

  try {
    const response = await fetch(REMOTE_CONFIG_URL, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers,
    });

    if (response.status === 304 && existingState) {
      bgLogger.info('RemoteConfig', 'Remote config unchanged (304 Not Modified)');
      return existingState;
    }

    if (!response.ok) {
      bgLogger.warn('RemoteConfig', `Failed to fetch remote config: HTTP ${response.status}`);
      return existingState ?? { config: DEFAULT_REMOTE_CONFIG };
    }

    const json: unknown = await response.json();
    const parseResult = v.safeParse(RemoteConfigSchema, json);

    if (!parseResult.success) {
      bgLogger.warn('RemoteConfig', 'Remote config payload had invalid structure, retaining current config');
      return existingState ?? { config: DEFAULT_REMOTE_CONFIG };
    }

    const parsedConfig: RemoteConfig = {
      innertube: {
        clientVersion: parseResult.output.innertube.clientVersion,
      },
    };

    const previousVersion = existingState?.config.innertube?.clientVersion ?? DEFAULT_CLIENT_VERSION;
    const nextVersion = parseResult.output.innertube.clientVersion;

    if (nextVersion !== previousVersion) {
      bgLogger.info('RemoteConfig', `Innertube clientVersion changed from ${previousVersion} to ${nextVersion}. Invalidation triggered.`);
      try {
        await clearInnertubeContextCache();
      } catch (err) {
        bgLogger.error('RemoteConfig', 'Failed to clear Innertube cache on version update', err);
      }
    }

    const etag = response.headers.get('etag') ?? undefined;
    const newState: RemoteConfigState = {
      config: parsedConfig,
      etag,
    };

    await saveRemoteConfigState(newState);
    bgLogger.info('RemoteConfig', `Successfully updated remote config (clientVersion: ${nextVersion})`);
    return newState;
  } catch (error) {
    bgLogger.warn('RemoteConfig', 'Network or parsing error fetching remote config:', error);
    return existingState ?? { config: DEFAULT_REMOTE_CONFIG };
  }
}
