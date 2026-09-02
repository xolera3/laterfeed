/** Bridge constants and helpers for Isolated ↔ MAIN world communication. */

import type { BridgePayload } from './types';
import { logger } from './logger';

const BRIDGE_DATA_EVENT = 'YTWL_BRIDGE_DATA';
export const MAIN_WORLD_READY_EVENT = 'YTWL_MAIN_READY';
export const SESSION_INFO_EVENT = 'YTWL_SESSION_READY';
export const LOG_EVENT = 'YTWL_LOG_EVENT';
export const EXPERIMENTS_EVENT = 'YTWL_EXPERIMENTS_READY';
/** Relay channel: isolated content script → MAIN world toast dispatch. */
export const TOAST_EVENT = 'YTWL_TOAST_COMMAND';
export const CLOSE_TOAST_EVENT = 'YTWL_CLOSE_TOAST_COMMAND';

function isValidBridgePayload(data: unknown): data is BridgePayload {
  if (!data || typeof data !== 'object') return false;
  const payload = data as Record<string, unknown>;
  return Array.isArray(payload.videos);
}

export function dispatchDataViaPostMessage(payload: BridgePayload): void {
  window.postMessage({ type: BRIDGE_DATA_EVENT, payload }, window.location.origin);
}

export function listenForDataViaPostMessage(callback: (p: BridgePayload) => void): void {
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    if (event.data?.type !== BRIDGE_DATA_EVENT) return;
    if (!isValidBridgePayload(event.data.payload)) return;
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
): void {
  document.addEventListener(eventName, (event: Event) => {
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
  }, options);
}
