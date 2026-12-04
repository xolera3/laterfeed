import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../shared/logger';
import { initializeOptionsLayout } from './layout';

const getViews = vi.fn<() => Window[]>();
const getZoomSettings = vi.fn<() => Promise<chrome.tabs.ZoomSettings>>();
let viewport: MediaQueryList;

beforeEach(() => {
  viewport = window.matchMedia('(max-width: 600px)');
  Object.defineProperty(viewport, 'matches', { value: false, configurable: true });
  vi.spyOn(window, 'matchMedia').mockReturnValue(viewport);
  getViews.mockReturnValue([window]);
  getZoomSettings.mockResolvedValue({ defaultZoomFactor: 1 });
  vi.stubGlobal('chrome', { extension: { getViews }, tabs: { getZoomSettings } });
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  document.documentElement.className = '';
  document.documentElement.style.removeProperty('--popup-compensation');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('popup zoom compensation', () => {
  it.each([
    [0.9, 1 / 0.9],
    [0.8, 1.25],
    [0.5, 2],
    [0.25, 4],
  ])('preserves baseline size at default zoom %s', async (zoom, compensation) => {
    getZoomSettings.mockResolvedValue({ defaultZoomFactor: zoom });
    await initializeOptionsLayout();
    expect(document.documentElement.classList.contains('is-popup')).toBe(true);
    expect(document.documentElement.classList.contains('is-compact')).toBe(true);
    expect(Number(document.documentElement.style.getPropertyValue('--popup-compensation'))).toBeCloseTo(compensation);
  });

  it.each([1, 1.1, 1.25, 2])('retains user enlargement at default zoom %s', async zoom => {
    getZoomSettings.mockResolvedValue({ defaultZoomFactor: zoom });
    await initializeOptionsLayout();
    expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('1');
  });

  it('keeps a wide CSS viewport compact when browser zoom is small', async () => {
    getZoomSettings.mockResolvedValue({ defaultZoomFactor: 0.25 });
    await initializeOptionsLayout();
    viewport.dispatchEvent(new Event('change'));
    expect(document.documentElement.classList.contains('is-compact')).toBe(true);
  });

  it('opens with baseline sizing if zoom information is unavailable', async () => {
    getZoomSettings.mockRejectedValue(new Error('No current tab'));
    await expect(initializeOptionsLayout()).resolves.toBeUndefined();
    expect(document.documentElement.classList.contains('is-popup')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('');
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it.each([undefined, 0, -1, NaN, Infinity])('does not apply invalid or missing zoom %s', async zoom => {
    getZoomSettings.mockResolvedValue({ defaultZoomFactor: zoom });
    await initializeOptionsLayout();
    expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('');
  });

  it('keeps baseline sizing in Firefox popups without applying tab default zoom compensation', async () => {
    getZoomSettings.mockResolvedValue({ defaultZoomFactor: 0.75 });
    vi.stubGlobal('chrome', {
      runtime: { getURL: () => 'moz-extension://uuid-1234/' },
      extension: { getViews },
      tabs: { getZoomSettings },
    });
    await initializeOptionsLayout();
    expect(document.documentElement.classList.contains('is-popup')).toBe(true);
    expect(document.documentElement.classList.contains('is-compact')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('');
    expect(getZoomSettings).not.toHaveBeenCalled();
  });

  it('falls back to responsive tab layout when extension.getViews is unavailable', async () => {
    vi.stubGlobal('chrome', { tabs: { getZoomSettings } });
    await expect(initializeOptionsLayout()).resolves.toBeUndefined();
    expect(document.documentElement.classList.contains('is-popup')).toBe(false);
    expect(getZoomSettings).not.toHaveBeenCalled();
  });
});

it('keeps options tabs responsive without querying their zoom', async () => {
  getViews.mockReturnValue([]);
  await initializeOptionsLayout();
  expect(document.documentElement.classList.contains('is-popup')).toBe(false);
  expect(document.documentElement.classList.contains('is-compact')).toBe(false);
  Object.defineProperty(viewport, 'matches', { value: true, configurable: true });
  viewport.dispatchEvent(new Event('change'));
  expect(document.documentElement.classList.contains('is-compact')).toBe(true);
  Object.defineProperty(viewport, 'matches', { value: false, configurable: true });
  viewport.dispatchEvent(new Event('change'));
  expect(document.documentElement.classList.contains('is-compact')).toBe(false);
  expect(getZoomSettings).not.toHaveBeenCalled();
  expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('');
});

describe('explicit UI preview surfaces', () => {
  beforeEach(() => vi.stubGlobal('chrome', undefined));

  it('uses popup layout at baseline zoom without requiring Chrome APIs', async () => {
    await expect(initializeOptionsLayout('popup')).resolves.toBeUndefined();

    expect(document.documentElement.classList.contains('is-popup')).toBe(true);
    expect(document.documentElement.classList.contains('is-compact')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('');
    expect(getViews).not.toHaveBeenCalled();
    expect(getZoomSettings).not.toHaveBeenCalled();
  });

  it('uses the full-page responsive layout without requiring Chrome APIs', async () => {
    Object.defineProperty(viewport, 'matches', { value: false, configurable: true });
    await expect(initializeOptionsLayout('full')).resolves.toBeUndefined();

    expect(document.documentElement.classList.contains('is-popup')).toBe(false);
    expect(document.documentElement.classList.contains('is-compact')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--popup-compensation')).toBe('');
    expect(getViews).not.toHaveBeenCalled();
    expect(getZoomSettings).not.toHaveBeenCalled();

    Object.defineProperty(viewport, 'matches', { value: true, configurable: true });
    viewport.dispatchEvent(new Event('change'));
    expect(document.documentElement.classList.contains('is-compact')).toBe(true);
  });
});
