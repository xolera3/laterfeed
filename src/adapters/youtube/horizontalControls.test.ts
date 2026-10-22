import { describe, expect, it } from 'vitest';
import { closeNativePopup, createHorizontalArrow } from './horizontalControls';

describe('native horizontal controls boundary', () => {
  it('uses a standard accessible button when the native wrapper is unavailable', () => {
    const arrow = createHorizontalArrow('left', 'Previous saved videos');
    expect(arrow.element).toBeInstanceOf(HTMLButtonElement);
    expect(arrow.element.getAttribute('aria-label')).toBe('Previous saved videos');
    arrow.setDisabled(true);
    expect(arrow.element.hidden).toBe(true);
    arrow.setDisabled(false);
    expect(arrow.element.hidden).toBe(false);
  });

  it('passes the observed model through a supported native wrapper', () => {
    class NativeButton extends HTMLElement { data: unknown = null; forceModernIconButton = false; }
    customElements.define('ytd-button-renderer', NativeButton);
    const arrow = createHorizontalArrow('right', 'Next saved videos');
    if (!(arrow.element instanceof NativeButton)) throw new Error('Missing native wrapper');
    expect(arrow.element.forceModernIconButton).toBe(true);
    expect(arrow.element.data).toMatchObject({ style: 'STYLE_OVERLAY_PROTECTED', icon: { iconType: 'CHEVRON_RIGHT' }, accessibility: { label: 'Next saved videos' }, isDisabled: false });
    const original = arrow.element.data;
    arrow.setDisabled(false);
    expect(arrow.element.data).toBe(original);
    arrow.setDisabled(true);
    expect(arrow.element.data).toMatchObject({ isDisabled: true });
  });

  it('emits the native close action from its source without cancelling native handling', () => {
    const source = document.createElement('section');
    let received: CustomEvent<unknown> | null = null;
    source.addEventListener('yt-action', event => { if (event instanceof CustomEvent) received = event; });
    closeNativePopup(source);
    expect(received).toMatchObject({ bubbles: true, composed: true, cancelable: false,
      detail: { actionName: 'yt-close-popup-action', args: null } });
  });
});
