import { describe, it, expect } from 'vitest';
import {
  isSameSession,
  isSessionAuthenticated,
  isSessionUninitialized,
  isSessionAnonymous,
  getSessionSyncBlockReason,
} from './session';

describe('isSameSession', () => {
  it('identifies identical sessions correctly', () => {
    expect(isSameSession({ sessionIndex: 0 }, { sessionIndex: 0 })).toBe(true);
    expect(isSameSession({ sessionIndex: '0' as unknown as number }, { sessionIndex: 0 })).toBe(true);
    expect(isSameSession({ sessionIndex: 1, delegatedSessionId: 'abc' }, { sessionIndex: 1, delegatedSessionId: 'abc' })).toBe(true);
    expect(isSameSession(undefined, undefined)).toBe(true);
    expect(isSameSession({}, {})).toBe(true);
    expect(isSameSession({ sessionIndex: null }, { sessionIndex: null })).toBe(true);
  });

  it('identifies different sessions correctly', () => {
    expect(isSameSession({ sessionIndex: 0 }, { sessionIndex: 1 })).toBe(false);
    expect(isSameSession({ sessionIndex: 0 }, undefined)).toBe(false);
    expect(isSameSession({ sessionIndex: 0 }, { sessionIndex: null })).toBe(false);
    expect(isSameSession({ sessionIndex: undefined }, { sessionIndex: null })).toBe(false);
    expect(isSameSession({ sessionIndex: 0, delegatedSessionId: 'a' }, { sessionIndex: 0, delegatedSessionId: 'b' })).toBe(false);
    expect(isSameSession({ sessionIndex: 0, delegatedSessionId: 'a' }, { sessionIndex: 0 })).toBe(false);
  });
});

describe('session predicates and helpers', () => {
  it('correctly identifies authenticated, uninitialized, and anonymous states', () => {
    expect(isSessionAuthenticated({ sessionIndex: 0 })).toBe(true);
    expect(isSessionAuthenticated({ sessionIndex: null })).toBe(false);
    expect(isSessionAuthenticated({ sessionIndex: undefined })).toBe(false);

    expect(isSessionUninitialized({ sessionIndex: undefined })).toBe(true);
    expect(isSessionUninitialized({})).toBe(true);
    expect(isSessionUninitialized({ sessionIndex: 0 })).toBe(false);
    expect(isSessionUninitialized({ sessionIndex: null })).toBe(false);

    expect(isSessionAnonymous({ sessionIndex: null })).toBe(true);
    expect(isSessionAnonymous({ sessionIndex: undefined })).toBe(false);
    expect(isSessionAnonymous({ sessionIndex: 0 })).toBe(false);
  });

  it('resolves correct sync block reasons', () => {
    expect(getSessionSyncBlockReason({ sessionIndex: undefined })).toBe(
      'Please open or refresh YouTube to get started.',
    );
    expect(getSessionSyncBlockReason({ sessionIndex: null })).toBe(
      'You are not logged into YouTube.',
    );
    expect(getSessionSyncBlockReason({ sessionIndex: 0 })).toBeNull();
  });
});
