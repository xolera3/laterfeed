import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeToast, toast } from './notifier';
import { logger } from '../../shared/logger';
import type { KevlarCommand } from '../../shared/types';

vi.mock('../../shared/logger', () => ({
  logger: {
    log: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('notifier', () => {
  let mockResolveCommand: ReturnType<typeof vi.fn<(c: KevlarCommand) => void>>;
  let ytdApp: HTMLElement & { resolveCommand?: (c: KevlarCommand) => void };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    document.body.innerHTML = '';

    mockResolveCommand = vi.fn<(c: KevlarCommand) => void>();
    ytdApp = document.createElement('ytd-app') as HTMLElement & {
      resolveCommand?: (c: KevlarCommand) => void;
    };
    ytdApp.resolveCommand = mockResolveCommand;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('toast', () => {
    it('dispatches a default toast command to ytd-app.resolveCommand and returns true', () => {
      document.body.appendChild(ytdApp);

      const result = toast('Sync completed');

      expect(result).toBe(true);
      expect(mockResolveCommand).toHaveBeenCalledTimes(1);
      expect(mockResolveCommand).toHaveBeenCalledWith({
        openPopupAction: {
          popupType: 'TOAST',
          uniqueId: 'ytwl-toast',
          showOncePerUniqueId: false,
          durationHintMs: 4000,
          replacePopup: true,
          popup: {
            notificationActionRenderer: {
              responseText: {
                runs: [{ text: 'Sync completed' }],
              },
            },
          },
        },
      });
    });

    it('supports custom duration, id, replace, and showOnce options', () => {
      document.body.appendChild(ytdApp);

      const result = toast('Custom alert', {
        id: 'custom-alert-id',
        duration: 8000,
        replace: false,
        showOnce: true,
      });

      expect(result).toBe(true);
      expect(mockResolveCommand).toHaveBeenCalledWith({
        openPopupAction: {
          popupType: 'TOAST',
          uniqueId: 'custom-alert-id',
          showOncePerUniqueId: true,
          durationHintMs: 8000,
          replacePopup: false,
          popup: {
            notificationActionRenderer: {
              responseText: {
                runs: [{ text: 'Custom alert' }],
              },
            },
          },
        },
      });
    });

    it('configures action button with a Kevlar command', () => {
      document.body.appendChild(ytdApp);

      const undoCommand: KevlarCommand = {
        undoDeleteEndpoint: { videoId: 'abc123xyz' },
      };

      const result = toast('Video removed', {
        action: {
          label: 'UNDO',
          command: undoCommand,
        },
      });

      expect(result).toBe(true);
      expect(mockResolveCommand).toHaveBeenCalledWith({
        openPopupAction: {
          popupType: 'TOAST',
          uniqueId: 'ytwl-toast',
          showOncePerUniqueId: false,
          durationHintMs: 4000,
          replacePopup: true,
          popup: {
            notificationActionRenderer: {
              responseText: {
                runs: [{ text: 'Video removed' }],
              },
              actionButton: {
                buttonRenderer: {
                  style: 'STYLE_TEXT',
                  text: { runs: [{ text: 'UNDO' }] },
                  command: undoCommand,
                },
              },
            },
          },
        },
      });
    });

    it('configures decorative action button with empty command when command is omitted', () => {
      document.body.appendChild(ytdApp);

      const result = toast('Notification with label', {
        action: { label: 'DISMISS' },
      });

      expect(result).toBe(true);
      expect(mockResolveCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          openPopupAction: expect.objectContaining({
            popup: {
              notificationActionRenderer: expect.objectContaining({
                actionButton: {
                  buttonRenderer: {
                    style: 'STYLE_TEXT',
                    text: { runs: [{ text: 'DISMISS' }] },
                    command: {},
                  },
                },
              }),
            },
          }),
        })
      );
    });

    it('retries command dispatch and succeeds when ytd-app is mounted asynchronously', () => {
      // ytd-app is not mounted initially
      const initialResult = toast('Deferred notification');
      expect(initialResult).toBe(false);
      expect(mockResolveCommand).not.toHaveBeenCalled();

      // Mount ytd-app after 250ms retry interval
      vi.advanceTimersByTime(250);
      document.body.appendChild(ytdApp);

      // Next retry timer fires
      vi.advanceTimersByTime(250);

      expect(mockResolveCommand).toHaveBeenCalledTimes(1);
      expect(mockResolveCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          openPopupAction: expect.objectContaining({
            popup: expect.objectContaining({
              notificationActionRenderer: {
                responseText: {
                  runs: [{ text: 'Deferred notification' }],
                },
              },
            }),
          }),
        })
      );
    });

    it('returns false and logs warning when ytd-app is never found after all retries', () => {
      const result = toast('Ghost notification');
      expect(result).toBe(false);

      // Advance through all 20 retries (20 * 250ms = 5000ms)
      vi.advanceTimersByTime(20 * 250);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('ytd-app.resolveCommand is unavailable')
      );
    });

    it('returns false and logs warning safely when ytd-app exists but resolveCommand is not a function', () => {
      const brokenApp = document.createElement('ytd-app');
      document.body.appendChild(brokenApp);

      const result = toast('Broken app notification');
      expect(result).toBe(false);

      vi.advanceTimersByTime(20 * 250);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('ytd-app.resolveCommand is unavailable')
      );
    });
  });

  describe('closeToast', () => {
    it('dispatches closePopupCommand with default uniquePopupId and returns true', () => {
      document.body.appendChild(ytdApp);

      const result = closeToast();

      expect(result).toBe(true);
      expect(mockResolveCommand).toHaveBeenCalledWith({
        closePopupCommand: {
          uniquePopupId: 'ytwl-toast',
        },
      });
    });

    it('dispatches closePopupCommand with custom uniquePopupId', () => {
      document.body.appendChild(ytdApp);

      const result = closeToast('custom-popup-id');

      expect(result).toBe(true);
      expect(mockResolveCommand).toHaveBeenCalledWith({
        closePopupCommand: {
          uniquePopupId: 'custom-popup-id',
        },
      });
    });

    it('returns false when ytd-app is missing', () => {
      const result = closeToast('any-id');
      expect(result).toBe(false);
    });
  });
});
