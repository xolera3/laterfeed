/** Platform detection and store metadata utilities for options/popup UI. */

import { CHROME_STORE_URL, FIREFOX_STORE_URL } from './constants';

export type BrowserPlatform = 'chrome' | 'firefox';

export interface StoreInfo {
  platform: BrowserPlatform;
  name: string;
  url: string;
}

/** Detects if the current runtime context is Firefox or Chromium-based. */
export function detectPlatform(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  extensionUrl = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('') : '',
): BrowserPlatform {
  if (extensionUrl.startsWith('moz-extension://') || userAgent.includes('Firefox')) {
    return 'firefox';
  }
  return 'chrome';
}

/** Resolves platform-specific extension store details. */
export function getStoreInfo(platform = detectPlatform()): StoreInfo {
  if (platform === 'firefox') {
    return {
      platform: 'firefox',
      name: 'Firefox Add-ons',
      url: FIREFOX_STORE_URL,
    };
  }
  return {
    platform: 'chrome',
    name: 'Chrome Web Store',
    url: CHROME_STORE_URL,
  };
}
