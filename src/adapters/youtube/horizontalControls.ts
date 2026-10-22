import { logger } from '../../shared/logger';

export interface HorizontalArrow {
  element: HTMLElement;
  setDisabled: (disabled: boolean) => void;
}

/** Polymer wrapper around YouTube's button shape; no native scroll commands. */
export function createHorizontalArrow(direction: 'left' | 'right', label: string): HorizontalArrow {
  const host = document.createElement('ytd-button-renderer');
  if ('data' in host && 'forceModernIconButton' in host) {
    // Preserve the native dark translucent overlay and white icon in both themes.
    // Legacy icon-only conversion would override its tonal type with text.
    host.forceModernIconButton = true;
    const model = { style: 'STYLE_OVERLAY_PROTECTED', size: 'SIZE_DEFAULT',
      icon: { iconType: direction === 'left' ? 'CHEVRON_LEFT' : 'CHEVRON_RIGHT' },
      accessibility: { label }, isDisabled: false };
    host.data = model;
    let disabled = false;
    return { element: host, setDisabled(value) {
      host.hidden = value;
      if (disabled === value) return;
      disabled = value;
      host.data = { ...model, isDisabled: value };
    } };
  }
  // Optional native control unavailable: keep scrolling accessible with a normal button.
  logger.withContext('CustomRow').debug('Native tonal-button contract unavailable; using a standard arrow button.');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ytwl-horizontal-arrow-fallback';
  button.textContent = direction === 'left' ? '‹' : '›';
  button.setAttribute('aria-label', label);
  return { element: button, setDisabled(value) { button.disabled = value; button.hidden = value; } };
}

/** Source-observed no-argument action used by YouTube to dismiss its popup. */
export function closeNativePopup(source: HTMLElement): void {
  source.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true, cancelable: false,
    detail: { actionName: 'yt-close-popup-action', optionalAction: false, args: null, returnValue: undefined } }));
}
