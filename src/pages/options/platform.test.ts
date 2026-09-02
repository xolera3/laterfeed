import { describe, it, expect } from 'vitest';
import { detectPlatform, getStoreInfo } from './platform';
import { CHROME_STORE_URL, FIREFOX_STORE_URL } from './constants';

describe('platform utilities', () => {
  describe('detectPlatform', () => {
    it('detects firefox when userAgent includes Firefox', () => {
      const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/119.0';
      expect(detectPlatform(ua, 'chrome-extension://abc/')).toBe('firefox');
    });

    it('detects firefox when extensionUrl starts with moz-extension://', () => {
      expect(detectPlatform('CustomAgent', 'moz-extension://uuid-1234/')).toBe('firefox');
    });

    it('defaults to chrome for non-firefox contexts', () => {
      const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
      expect(detectPlatform(ua, 'chrome-extension://abc/')).toBe('chrome');
    });
  });

  describe('getStoreInfo', () => {
    it('returns firefox store metadata for firefox platform', () => {
      const info = getStoreInfo('firefox');
      expect(info).toEqual({
        platform: 'firefox',
        name: 'Firefox Add-ons',
        url: FIREFOX_STORE_URL,
      });
    });

    it('returns chrome store metadata for chrome platform', () => {
      const info = getStoreInfo('chrome');
      expect(info).toEqual({
        platform: 'chrome',
        name: 'Chrome Web Store',
        url: CHROME_STORE_URL,
      });
    });
  });
});
