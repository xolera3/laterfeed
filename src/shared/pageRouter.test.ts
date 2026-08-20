import { describe, it, expect } from 'vitest';
import { resolvePageType, isActivePage } from './pageRouter';

describe('resolvePageType', () => {
  it('resolves root path as home', () => {
    expect(resolvePageType('/')).toBe('home');
  });

  it('resolves empty string as home', () => {
    expect(resolvePageType('')).toBe('home');
  });

  it('resolves trailing slash as home', () => {
    expect(resolvePageType('//')).toBe('home');
  });

  it('resolves /watch as unknown', () => {
    expect(resolvePageType('/watch')).toBe('unknown');
  });

  it('resolves /feed/subscriptions as unknown', () => {
    expect(resolvePageType('/feed/subscriptions')).toBe('unknown');
  });

  it('resolves /channel/... as unknown', () => {
    expect(resolvePageType('/channel/UCxxxxxxx')).toBe('unknown');
  });

  it('resolves /shorts/... as unknown', () => {
    expect(resolvePageType('/shorts/abc123')).toBe('unknown');
  });

  it('resolves /results as unknown', () => {
    expect(resolvePageType('/results')).toBe('unknown');
  });
});

describe('isActivePage', () => {
  it('returns true for home', () => {
    expect(isActivePage('home')).toBe(true);
  });

  it('returns false for unknown', () => {
    expect(isActivePage('unknown')).toBe(false);
  });
});
