import { logger } from '../../shared/logger';
import { detectPlatform } from './platform';

/** Set layout before mounting; popup sizing must not depend on its zoomed viewport width. */
export async function initializeOptionsLayout(surface?: 'popup' | 'full'): Promise<void> {
  const root = document.documentElement;
  const isPopup = surface === undefined
    ? chrome.extension?.getViews?.({ type: 'popup' })?.includes(window) ?? false
    : surface === 'popup';
  root.classList.toggle('is-popup', isPopup);

  if (isPopup) {
    root.classList.add('is-compact');
    if (surface !== undefined) {
      root.style.removeProperty('--popup-compensation');
      return;
    }
  } else {
    const narrowViewport = window.matchMedia('(max-width: 600px)');
    const updateCompactLayout = () => root.classList.toggle('is-compact', narrowViewport.matches);
    updateCompactLayout();
    // This listener belongs to the options document and lives until the tab closes.
    narrowViewport.addEventListener('change', updateCompactLayout);
    return;
  }

  // Firefox action popups render at 100% independently of tabs.getZoomSettings().defaultZoomFactor.
  if (detectPlatform() === 'firefox') {
    root.style.removeProperty('--popup-compensation');
    return;
  }

  try {
    // The default is profile-wide; the active tab's site-specific zoom is irrelevant.
    const { defaultZoomFactor } = await chrome.tabs.getZoomSettings();
    if (defaultZoomFactor === undefined) return;
    if (!Number.isFinite(defaultZoomFactor) || defaultZoomFactor <= 0) {
      logger.warn('Invalid default browser zoom; keeping baseline popup sizing', defaultZoomFactor);
      return;
    }
    root.style.setProperty('--popup-compensation', String(1 / Math.min(defaultZoomFactor, 1)));
  } catch (error) {
    // Unavailable tab/zoom information must not prevent the settings UI from opening.
    logger.warn('Unable to read default browser zoom; keeping baseline popup sizing', error);
  }
}
