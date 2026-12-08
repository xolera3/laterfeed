/** Bridge constants and helpers for Isolated ↔ MAIN world communication. */

import type { BridgePayload } from './types';
import { logger } from './logger';

const BRIDGE_DATA_EVENT = 'YTWL_BRIDGE_DATA';
export const MAIN_WORLD_READY_EVENT = 'YTWL_MAIN_READY';
export const SESSION_INFO_EVENT = 'YTWL_SESSION_READY';
export const SESSION_INFO_REQUEST_EVENT = 'YTWL_SESSION_REQUEST';
export const LOG_EVENT = 'YTWL_LOG_EVENT';
export const CONFIGURE_LOGGING_EVENT = 'YTWL_CONFIGURE_LOGGING';
/** On-demand relay channel for tab diagnostics: isolated -> MAIN -> isolated. */
export const TAB_DIAGNOSTICS_REQUEST_EVENT = 'YTWL_TAB_DIAGNOSTICS_REQUEST';
export const TAB_DIAGNOSTICS_RESPONSE_EVENT = 'YTWL_TAB_DIAGNOSTICS_RESPONSE';
/** Relay channel: MAIN world → isolated content script cache removal. */
export const REMOVE_CACHED_VIDEO_EVENT = 'YTWL_REMOVE_CACHED_VIDEO';
/** Relay channel: MAIN world ↔ isolated content script move to archive playlist. */
export const MOVE_PLAYLIST_VIDEO_EVENT = 'YTWL_MOVE_PLAYLIST_VIDEO';
export const MOVE_PLAYLIST_VIDEO_RESULT_EVENT = 'YTWL_MOVE_PLAYLIST_VIDEO_RESULT';
export const SET_SEARCH_PANEL_VISIBILITY_EVENT = 'YTWL_SET_SEARCH_PANEL_VISIBILITY';

function isValidBridgePayload(data: unknown): data is BridgePayload {
  if (!data || typeof data !== 'object') return false;
  const payload = data as Record<string, unknown>;
  return Array.isArray(payload.videos)
    && (payload.cachePlaylistId === null || typeof payload.cachePlaylistId === 'string')
    && (payload.searchPanelVisible === undefined || typeof payload.searchPanelVisible === 'boolean');
}

/**
 * WHY postMessage instead of CustomEvent (emit/on)?
 * The BRIDGE_DATA_EVENT passes an array of videos, which can contain thousands of items.
 * postMessage allows the browser to use the native Structured Clone algorithm, transferring 
 * large objects without blocking the main thread. JSON.stringify (used in CustomEvent) 
 * on such an array would create unnecessary overhead and micro-freezes (jank) during page load.
 */
export function dispatchDataViaPostMessage(payload: BridgePayload): void {
  window.postMessage({ type: BRIDGE_DATA_EVENT, payload }, window.location.origin);
}

export function listenForDataViaPostMessage(callback: (p: BridgePayload) => void): void {
  window.addEventListener('message', (event) => {
    // TODO(debug): Re-evaluate this diagnostic logging. Added to trace intermittent 
    // "Bridge data not received" timeouts caused either by MV3 event.source proxying 
    // or YouTube Kevlar wiping DOM dataset flags during SPA hydration.
    if (event.source !== window) {
      if (event.data?.type === BRIDGE_DATA_EVENT) {
        logger.withContext('Bridge').warn('Dropped payload: source mismatch.');
      }
      return;
    }
    if (event.origin !== window.location.origin) {
      if (event.data?.type === BRIDGE_DATA_EVENT) {
        logger.withContext('Bridge').warn('Dropped payload: origin mismatch.');
      }
      return;
    }
    if (event.data?.type !== BRIDGE_DATA_EVENT) return;
    if (!isValidBridgePayload(event.data.payload)) {
      logger.withContext('Bridge').warn('Dropped invalid payload.');
      return;
    }
    callback(event.data.payload);
  });
}

export function emit<T>(eventName: string, payload: T): void {
  document.dispatchEvent(
    new CustomEvent(eventName, { detail: JSON.stringify(payload) })
  );
}

export function on<T>(
  eventName: string,
  callback: (payload: T) => void | Promise<void>,
  options?: AddEventListenerOptions
): () => void {
  const listener = (event: Event) => {
    const customEvent = event as CustomEvent<string>;
    if (customEvent.detail) {
      try {
        const payload = JSON.parse(customEvent.detail) as T;
        const result = callback(payload);
        if (result instanceof Promise) {
          result.catch((err) => {
            logger.error(`Unhandled error in event ${eventName}:`, err);
          });
        }
      } catch (err) {
        logger.error(`Failed to parse event ${eventName}:`, err);
      }
    }
  };

  document.addEventListener(eventName, listener, options);
  return () => {
    document.removeEventListener(eventName, listener, options);
  };
}
