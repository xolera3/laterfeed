import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  renderIdleSyncStats,
  setSyncButtonsActive,
  setUnifiedSyncStatus,
  renderSyncProgress,
  type OptionsElements,
} from './optionsUi';
import type { SyncMeta, SyncProgress } from '../../shared/types';

interface FakeElement {
  tagName?: string;
  disabled: boolean;
  className: string;
  textContent: string;
  innerHTML: string;
  children: FakeElement[];
  classList: {
    classes: Set<string>;
    contains: (cls: string) => boolean;
    toggle: (cls: string, force?: boolean) => boolean;
    add: (cls: string) => void;
    remove: (cls: string) => void;
  };
  querySelector: (sel: string) => FakeElement | null;
  appendChild: (child: FakeElement) => FakeElement;
  append: (...nodes: (FakeElement | string)[]) => void;
  replaceChildren: (...nodes: (FakeElement | string)[]) => void;
}

function createFakeElement(initialClass = '', tag = 'div'): FakeElement {
  const classes = new Set<string>(initialClass ? initialClass.split(' ').filter(Boolean) : []);
  const childNodes: (FakeElement | string)[] = [];
  let directText = '';

  const el: FakeElement = {
    tagName: tag.toUpperCase(),
    disabled: false,
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val: string) {
      classes.clear();
      val.split(' ').filter(Boolean).forEach((c) => classes.add(c));
    },
    get textContent() {
      if (childNodes.length === 0) return directText;
      return childNodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('');
    },
    set textContent(val: string) {
      directText = val;
      childNodes.length = 0;
    },
    get innerHTML() {
      if (childNodes.length === 0) {
        return directText
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      }
      return childNodes
        .map((n) => {
          if (typeof n === 'string') {
            return n.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          }
          const classAttr = n.className ? ` class="${n.className}"` : '';
          const tagName = (n.tagName || 'div').toLowerCase();
          return `<${tagName}${classAttr}>${n.innerHTML}</${tagName}>`;
        })
        .join('');
    },
    set innerHTML(val: string) {
      directText = val;
      childNodes.length = 0;
    },
    get children() {
      return childNodes.filter((n): n is FakeElement => typeof n !== 'string');
    },
    classList: {
      classes,
      contains: (cls: string) => classes.has(cls),
      toggle: (cls: string, force?: boolean) => {
        const next = force !== undefined ? force : !classes.has(cls);
        if (next) classes.add(cls);
        else classes.delete(cls);
        return next;
      },
      add: (cls: string) => classes.add(cls),
      remove: (cls: string) => classes.delete(cls),
    },
    querySelector: (sel: string) => {
      for (const child of el.children) {
        if (sel.startsWith('.') && child.classList.contains(sel.slice(1))) return child;
        const sub = child.querySelector(sel);
        if (sub) return sub;
      }
      return null;
    },
    appendChild: (child: FakeElement) => {
      childNodes.push(child);
      return child;
    },
    append: (...nodes: (FakeElement | string)[]) => {
      childNodes.push(...nodes);
    },
    replaceChildren: (...nodes: (FakeElement | string)[]) => {
      childNodes.length = 0;
      childNodes.push(...nodes);
    },
  };

  return el;
}

describe('optionsUi', () => {
  let elements: OptionsElements;
  let syncBtn: FakeElement;
  let fullSyncBtn: FakeElement;
  let syncStatusDot: FakeElement;
  let syncInfoContent: FakeElement;
  let syncIcon: FakeElement;
  let fullIcon: FakeElement;

  beforeEach(() => {
    vi.useFakeTimers();

    (globalThis as any).document = {
      createElement: (tag: string) => createFakeElement('', tag),
      getElementById: vi.fn(),
    };

    syncBtn = createFakeElement();
    syncIcon = createFakeElement('btn-icon');
    syncBtn.querySelector = (sel) => (sel === '.btn-icon' ? syncIcon : null);

    fullSyncBtn = createFakeElement();
    fullIcon = createFakeElement('btn-icon');
    fullSyncBtn.querySelector = (sel) => (sel === '.btn-icon' ? fullIcon : null);

    syncStatusDot = createFakeElement('status-dot success');
    syncInfoContent = createFakeElement('sync-info-text');

    elements = {
      enableExtension: null,
      masterSwitchBadge: null,
      masterSwitchLabel: null,
      loggedOutWarning: null,
      syncIntervalSelect: null,
      customIntervalWrapper: null,
      customSyncIntervalInput: null,
      filterAds: null,
      filterWatched: null,
      filterWatchedThreshold: null,
      filterWatchedSliderContainer: null,
      watchedThresholdValue: null,
      maxVideosSelect: null,
      customMaxVideosWrapper: null,
      maxVideosInput: null,
      fullSyncIntervalSelect: null,
      playlistIdInput: null,
      shuffleMode: null,
      syncBtn: syncBtn as unknown as HTMLButtonElement,
      fullSyncBtn: fullSyncBtn as unknown as HTMLButtonElement,
      syncStatusDot: syncStatusDot as unknown as HTMLElement,
      syncInfoContent: syncInfoContent as unknown as HTMLElement,
      exportDiagnosticsBtn: null,
      copyDiagnosticsBtn: null,
      openTabBtn: null,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('renderIdleSyncStats', () => {
    it('renders Quick sync, Full sync, and cached video count cleanly in 2 rows', () => {
      const now = 1_700_000_000_000;
      vi.setSystemTime(now);

      const meta: SyncMeta = {
        lastQuickSyncTime: now - 60_000,
        lastFullSyncTime: now - 3_600_000,
        cachedVideoCount: 150,
      };

      renderIdleSyncStats(elements, meta);

      expect(syncStatusDot.className).toBe('status-dot idle');
      expect(syncInfoContent.textContent).toBe('150 videos cachedQuick sync: 1m ago•Full sync: 1h ago');
      expect(syncInfoContent.innerHTML).toBe(
        '<span class="sync-primary-row"><strong>150</strong> videos cached</span><span class="sync-secondary-row"><span class="sync-stat-item">Quick sync: <strong>1m ago</strong></span><span class="sync-stat-divider">•</span><span class="sync-stat-item">Full sync: <strong>1h ago</strong></span></span>'
      );
    });

    it('renders "Never" when timestamps are missing', () => {
      const meta: SyncMeta = {
        cachedVideoCount: 0,
      };

      renderIdleSyncStats(elements, meta);

      expect(syncInfoContent.textContent).toBe('0 videos cachedQuick sync: Never•Full sync: Never');
      expect(syncInfoContent.innerHTML).toBe(
        '<span class="sync-primary-row"><strong>0</strong> videos cached</span><span class="sync-secondary-row"><span class="sync-stat-item">Quick sync: <strong>Never</strong></span><span class="sync-stat-divider">•</span><span class="sync-stat-item">Full sync: <strong>Never</strong></span></span>'
      );
    });
  });

  describe('setSyncButtonsActive', () => {
    it('disables buttons and adds spinning class to active quick sync button icon', () => {
      setSyncButtonsActive(elements, false, 'quick');

      expect(syncBtn.disabled).toBe(true);
      expect(fullSyncBtn.disabled).toBe(true);
      expect(syncIcon.classList.contains('spinning')).toBe(true);
      expect(fullIcon.classList.contains('spinning')).toBe(false);
    });

    it('disables buttons and adds spinning class to active full sync button icon', () => {
      setSyncButtonsActive(elements, false, 'full');

      expect(syncBtn.disabled).toBe(true);
      expect(fullSyncBtn.disabled).toBe(true);
      expect(syncIcon.classList.contains('spinning')).toBe(false);
      expect(fullIcon.classList.contains('spinning')).toBe(true);
    });

    it('enables buttons and removes spinning classes when active is true', () => {
      setSyncButtonsActive(elements, false, 'quick');
      setSyncButtonsActive(elements, true);

      expect(syncBtn.disabled).toBe(false);
      expect(fullSyncBtn.disabled).toBe(false);
      expect(syncIcon.classList.contains('spinning')).toBe(false);
      expect(fullIcon.classList.contains('spinning')).toBe(false);
    });
  });

  describe('setUnifiedSyncStatus', () => {
    it('sets syncing status with spinning dot and primary/secondary messages', () => {
      setUnifiedSyncStatus(elements, 'syncing', 'Fetching videos… (15 / 20)', 'Page 1 • Quick sync');

      expect(syncStatusDot.className).toBe('status-dot warning spinning');
      expect(syncInfoContent.textContent).toContain('Fetching videos… (15 / 20)');
      expect(syncInfoContent.textContent).toContain('Page 1 • Quick sync');
    });

    it('sets error status with error class and triggers onReset after timeout', () => {
      const onReset = vi.fn();
      setUnifiedSyncStatus(elements, 'error', 'Sync failed', 'Network failure', onReset);

      expect(syncStatusDot.className).toBe('status-dot error');
      expect(syncInfoContent.textContent).toContain('Sync failed');
      expect(syncInfoContent.textContent).toContain('Network failure');

      expect(onReset).not.toHaveBeenCalled();
      vi.advanceTimersByTime(3500);
      expect(onReset).toHaveBeenCalled();
    });

    it('safely handles dynamic error message with special characters without HTML parsing', () => {
      setUnifiedSyncStatus(elements, 'error', '<img src=x onerror=alert(1)>', '<script>alert(2)</script>');
      expect(syncStatusDot.className).toBe('status-dot error');
      expect(syncInfoContent.textContent).toBe('<img src=x onerror=alert(1)><script>alert(2)</script>');
      expect(syncInfoContent.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(syncInfoContent.innerHTML).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    });

    it('sets success status with primary and secondary message and triggers onReset after timeout', () => {
      const onReset = vi.fn();
      setUnifiedSyncStatus(elements, 'success', 'Quick sync complete', 'Refreshed first 20 videos', onReset);

      expect(syncStatusDot.className).toBe('status-dot success');
      expect(syncInfoContent.textContent).toContain('Quick sync complete');
      expect(syncInfoContent.textContent).toContain('Refreshed first 20 videos');

      expect(onReset).not.toHaveBeenCalled();
      vi.advanceTimersByTime(3500);
      expect(onReset).toHaveBeenCalled();
    });

    it('supports node array in secondary message for rich formatting without innerHTML', () => {
      const strong = document.createElement('strong');
      strong.textContent = '20';
      setUnifiedSyncStatus(elements, 'success', 'Quick sync complete', ['Refreshed first ', strong as unknown as Node, ' videos']);

      expect(syncInfoContent.textContent).toBe('Quick sync completeRefreshed first 20 videos');
      expect(syncInfoContent.innerHTML).toBe(
        '<span class="sync-primary-row"><span>Quick sync complete</span></span><span class="sync-secondary-row"><span>Refreshed first <strong>20</strong> videos</span></span>'
      );
    });
  });

  describe('renderSyncProgress', () => {
    it('calls onReset and re-enables buttons when progress is null', () => {
      const onReset = vi.fn();
      renderSyncProgress(elements, null, onReset);

      expect(syncBtn.disabled).toBe(false);
      expect(fullSyncBtn.disabled).toBe(false);
      expect(onReset).toHaveBeenCalled();
    });

    it('renders fetching phase progress for full sync', () => {
      const progress: SyncProgress = {
        type: 'full',
        phase: 'fetching',
        fetched: 0,
        total: 500,
        page: 1,
        startedAt: Date.now(),
      };

      renderSyncProgress(elements, progress);

      expect(syncBtn.disabled).toBe(true);
      expect(syncStatusDot.className).toBe('status-dot warning spinning');
      expect(syncInfoContent.innerHTML).toContain('Fetching videos');
      expect(syncInfoContent.innerHTML).toContain('Full sync');
    });

    it('renders fetching phase progress for quick sync', () => {
      const progress: SyncProgress = {
        type: 'quick',
        phase: 'fetching',
        fetched: 15,
        total: 20,
        page: 1,
        startedAt: Date.now(),
      };

      renderSyncProgress(elements, progress);

      expect(syncInfoContent.innerHTML).toContain('Fetching videos… (15 / 20)');
      expect(syncInfoContent.innerHTML).toContain('Page 1 • Quick sync');
    });

    it('renders saving phase progress', () => {
      const progress: SyncProgress = {
        type: 'quick',
        phase: 'saving',
        fetched: 20,
        total: 20,
        page: 1,
        startedAt: Date.now(),
      };

      renderSyncProgress(elements, progress);

      expect(syncInfoContent.innerHTML).toContain('Saving 20 videos…');
      expect(syncInfoContent.innerHTML).toContain('Writing to cache • Quick sync');
    });
  });
});
