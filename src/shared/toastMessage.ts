/** Shared by manual sync and the content script's cache-status notifications. */
export const SYNC_TOAST_ID = 'ytwl-sync';
export const SYNC_DONE_TOAST_ID = 'ytwl-sync-done';
export const MOVE_ERROR_TOAST_ID = 'ytwl-move-error';

export interface ToastOptions {
  id?: string;
  duration?: number;
  /** Suppress repeated shows for this ID within the same document. */
  showOnce?: boolean;
}

export interface ShowToastMessage {
  type: 'SHOW_TOAST';
  text: string;
  options?: ToastOptions;
}
