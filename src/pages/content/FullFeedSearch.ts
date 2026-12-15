import {
  HOME_READINESS_TIMEOUT_MS,
  isHomeControlsReady,
  observeHomeOwnership,
  observeHomeReadinessTargets,
} from '../../adapters/youtube/homeReadiness';
import {
  observeSearchTriggerEnvironment,
  positionHorizontalSearchTrigger,
  resetHorizontalSearchTrigger,
} from '../../adapters/youtube/horizontalSearchTrigger';
import { readNativeGridGeometry } from '../../adapters/youtube/nativeGrid';
import { emit, SET_SEARCH_PANEL_VISIBILITY_EVENT } from '../../shared/bridge';
import { logger } from '../../shared/logger';
import { isActivePage } from '../../shared/pageRouter';
import type { CachedVideo } from '../../shared/types';
import { reportFeedIssue, traceFeed, type HorizontalRowFailureReason } from './feedLogging';
import { isCacheOwnerValid, replaceFullFeedItems, type ModifyContext } from './feedModifier';
import {
  createRowSearch,
  hasActiveRowQuery,
  isInProgressVideo,
  resolvePanelPresentation,
  type PanelFeedSettings,
  type RowSearchQuery,
} from './horizontalRowSearch';
import { HorizontalRowSearchPanel } from './HorizontalRowSearchPanel';

const log = logger.withContext('Feed');
const HOME = 'ytd-browse[page-subtype="home"]';
const WAIT_TIMEOUT_MS = 15_000;
const TEXT_SEARCH_DEBOUNCE_MS = 180;

function readFallbackWidth(contents: HTMLElement): { width: number; ltr: boolean } | null {
  const style = getComputedStyle(contents);
  const gap = Number.parseFloat(style.getPropertyValue('--ytd-rich-grid-item-margin'));
  const width = Number.isFinite(gap) && gap >= 0 ? contents.clientWidth - gap : contents.clientWidth;
  if (width <= 0) return null;
  return { width, ltr: style.direction !== 'rtl' };
}

interface MountedSearch {
  root: HTMLElement;
  panel: HorizontalRowSearchPanel;
  home: HTMLElement;
  grid: HTMLElement;
  contents: HTMLElement;
  abort: AbortController;
  resize: ResizeObserver;
  triggerEnv: { sync(): void };
  rowWidth: number;
  ltr: boolean;
  ready: boolean;
  active: boolean;
  needsTriggerPosition: boolean;
  probe: MutationObserver | null;
  probeObserved: WeakSet<Node>;
  probeTimer: ReturnType<typeof setTimeout> | undefined;
  probeFrame: number;
  debounceTimer: ReturnType<typeof setTimeout> | undefined;
  lastText: string;
  appliedQuery: RowSearchQuery | null;
  isModifiedFeed: boolean;
  runSearch?: ReturnType<typeof createRowSearch>;
}

/** Mounted search/filter/sort toolbar for Full Feed, reusing YouTube's grid reload action. */
export class FullFeedSearch {
  private mounted: MountedSearch | null = null;
  private waiting: MutationObserver | null = null;
  private removal: MutationObserver | null = null;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private failed = false;
  private navigating = false;
  private waitingFailureReason: HorizontalRowFailureReason | undefined;
  private needsUnfilteredReload = false;
  private hasSettingsOverride = false;
  private searchPanelVisible: boolean | undefined;

  constructor(private readonly context: () => ModifyContext) {}

  resetAccount(): void {
    this.failed = false;
    this.needsUnfilteredReload = false;
    this.hasSettingsOverride = false;
    this.clear();
    this.navigating = false;
  }

  beginFeed(): void {
    this.failed = false;
    this.needsUnfilteredReload = false;
    this.hasSettingsOverride = false;
    this.clear();
  }

  nativeChipChanged(topic: boolean): void {
    if (topic) {
      this.needsUnfilteredReload ||= Boolean(this.mounted?.isModifiedFeed || this.hasSettingsOverride);
      this.clear();
      return;
    }
    this.failed = false;
    this.clear();
    this.refresh();
  }

  navigateStart(): void {
    this.navigating = true;
    this.stopWaiting();
  }

  navigateFinish(): void {
    this.navigating = false;
    this.failed = false;
    this.refresh();
  }

  videoRemoved(): void {
    const mount = this.mounted;
    if (!mount) return;
    mount.runSearch = undefined;
    const query = mount.appliedQuery;
    if (!query || !mount.active || this.navigating || !this.isMountAttached(mount)) return;
    const source = this.context().feedSession.fullFeedSource;
    if (!source) return;
    if (hasActiveRowQuery(query)) {
      mount.runSearch = createRowSearch(source.currentOrder);
      const { videos, total } = mount.runSearch(query);
      const filtered = Boolean(query.text.trim()) || query.durationRange !== null || query.inProgress;
      mount.panel.setCount(videos.length, total, filtered);
      return;
    }
    mount.panel.setCount(source.currentOrder.length, source.currentOrder.length, false);
  }

  refresh(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      try {
        this.reconcile();
      } catch (error) {
        this.fail('row-render-failed', error);
      }
    });
  }

  private isMountAttached(mount: MountedSearch): boolean {
    return mount.root.isConnected && mount.contents.isConnected && mount.root.parentElement === mount.grid;
  }

  private reconcile(): void {
    if (this.navigating || this.failed) return;
    const context = this.context();
    const bridge = context.bridgeData;
    const source = context.feedSession.fullFeedSource;
    if (!bridge?.settings.enabled || bridge.settings.displayMode !== 'full-feed'
      || !source || !context.feedSession.targetId || !bridge.cachePlaylistId) {
      this.clear();
      return;
    }
    if (!isCacheOwnerValid(context)) {
      this.clear();
      return;
    }
    this.updateMount();
    if (!isActivePage(context.currentPage)) {
      this.stopWaiting();
      return;
    }
    if (context.feedSession.isNativeChipActive) {
      this.clear();
      return;
    }
    if (this.mounted) return;

    const grid = document.querySelector(`${HOME}:not([hidden]) ytd-rich-grid-renderer`);
    const contents = grid?.querySelector(':scope > #contents');
    const home = grid?.closest(HOME);
    if (!(grid instanceof HTMLElement) || !(contents instanceof HTMLElement) || !(home instanceof HTMLElement)) {
      this.wait('native-grid-unavailable');
      return;
    }
    const geometry = readNativeGridGeometry(contents);
    const fallback = !geometry && this.needsUnfilteredReload ? readFallbackWidth(contents) : null;
    if (!geometry && !fallback) {
      this.wait('native-geometry-unavailable');
      return;
    }

    const rowWidth = geometry ? geometry.rowWidth : fallback!.width;
    const ltr = geometry ? geometry.direction !== 'rtl' : fallback!.ltr;
    this.stopWaiting();
    this.mountPanel(home, grid, contents, rowWidth, ltr,
      bridge.searchPanelVisible ?? true, source.settings, source.baseVideos.some(isInProgressVideo));
    if (this.needsUnfilteredReload && this.mounted) {
      this.needsUnfilteredReload = false;
      this.dispatchReload(this.mounted, context, source.currentOrder);
    }
  }

  private mountPanel(
    home: HTMLElement,
    grid: HTMLElement,
    contents: HTMLElement,
    rowWidth: number,
    ltr: boolean,
    persistedVisibility: boolean,
    settings: PanelFeedSettings,
    hasInProgress: boolean,
  ): void {
    const root = document.createElement('section');
    root.className = 'ytwl-full-feed-search';
    root.setAttribute('aria-label', 'Saved videos');
    root.style.width = `${rowWidth}px`;
    grid.insertBefore(root, contents);

    const abort = new AbortController();
    const signal = abort.signal;
    const visible = this.searchPanelVisible ?? persistedVisibility;
    const panel = new HorizontalRowSearchPanel(root, root, {
      visible,
      settings,
      hasInProgress,
    }, {
      changed: query => this.handleQueryChange(query),
      settingsChanged: (nextSettings, query) => this.handleSettingsChange(nextSettings, query),
      opened: (open, query) => this.handleVisibilityChange(open, query),
    });
    panel.resize(rowWidth);

    const resize = new ResizeObserver(() => {
      try {
        const mount = this.mounted;
        if (!mount || !mount.active) return;
        const geometry = readNativeGridGeometry(mount.contents);
        const measured = geometry
          ? { width: geometry.rowWidth, ltr: geometry.direction !== 'rtl' }
          : readFallbackWidth(mount.contents);
        if (!measured) return;
        if (measured.width === mount.rowWidth && measured.ltr === mount.ltr) return;
        mount.rowWidth = measured.width;
        mount.ltr = measured.ltr;
        mount.root.style.width = `${measured.width}px`;
        mount.panel.resize(measured.width);
        mount.needsTriggerPosition = true;
        this.scheduleMountFrame(mount);
      } catch (error) {
        this.fail('row-render-failed', error);
      }
    });
    resize.observe(contents);

    const triggerEnv = observeSearchTriggerEnvironment(root, signal, () => {
      const mount = this.mounted;
      if (!mount || !mount.active) return;
      mount.needsTriggerPosition = true;
      this.scheduleMountFrame(mount);
    });

    const mount: MountedSearch = {
      root, panel, home, grid, contents, abort, resize, triggerEnv, rowWidth, ltr,
      ready: false, active: true, needsTriggerPosition: true,
      probe: null, probeObserved: new WeakSet(), probeTimer: undefined, probeFrame: 0,
      debounceTimer: undefined, lastText: '', appliedQuery: null, isModifiedFeed: false,
    };
    this.mounted = mount;

    this.removal = observeHomeOwnership(home, grid, () => {
      this.updateMount();
      if (!this.navigating && !this.failed) this.refresh();
    });

    this.startProbe(mount);
    this.renderMountFrame(mount);
  }

  private startProbe(mount: MountedSearch): void {
    this.stopProbe(mount);
    mount.probeObserved = new WeakSet();
    mount.probe = new MutationObserver(() => this.scheduleMountFrame(mount));
    mount.probe.observe(mount.grid, { childList: true });
    mount.probeTimer = setTimeout(() => {
      this.stopProbe(mount);
      this.scheduleMountFrame(mount);
    }, HOME_READINESS_TIMEOUT_MS);
  }

  private stopProbe(mount: MountedSearch): void {
    mount.probe?.disconnect();
    mount.probe = null;
    clearTimeout(mount.probeTimer);
    mount.probeTimer = undefined;
  }

  private canReveal(mount: MountedSearch): boolean {
    if (!mount.probe) return true;
    observeHomeReadinessTargets(mount.probe, mount.probeObserved, mount.grid);
    return isHomeControlsReady(mount.grid);
  }

  private scheduleMountFrame(mount: MountedSearch): void {
    if (mount.probeFrame || !mount.active || this.mounted !== mount) return;
    mount.probeFrame = requestAnimationFrame(() => {
      mount.probeFrame = 0;
      if (this.mounted !== mount || !mount.active) return;
      try {
        this.renderMountFrame(mount);
      } catch (error) {
        this.fail('row-render-failed', error);
      }
    });
  }

  private renderMountFrame(mount: MountedSearch): void {
    if (!this.isMountAttached(mount)) return;
    const revealing = !mount.ready;
    if (revealing) {
      if (!this.canReveal(mount)) return;
      mount.root.style.visibility = 'visible';
    }
    if (mount.needsTriggerPosition) {
      mount.needsTriggerPosition = false;
      mount.triggerEnv.sync();
      if (!mount.panel.visible && mount.ltr) {
        positionHorizontalSearchTrigger(mount.root, mount.panel.trigger);
      } else {
        resetHorizontalSearchTrigger(mount.root);
      }
      const inRow = !mount.panel.visible && mount.root.style.getPropertyValue('--ytwl-search-trigger-top') === '';
      mount.root.dataset.triggerLane = String(inRow);
    }
    if (revealing) {
      mount.ready = true;
      mount.root.dataset.ytwlReady = 'true';
      this.stopProbe(mount);
    }
  }

  private updateMount(): void {
    const mount = this.mounted;
    if (!mount) return;
    const { root, home, grid, contents } = mount;
    if (!grid.isConnected || grid.closest(HOME) !== home || contents.parentElement !== grid) {
      this.clear();
    } else if (root.parentElement !== grid) {
      this.fail('native-row-removed');
    } else {
      this.setMountActive(mount, !home.hidden);
    }
  }

  private setMountActive(mount: MountedSearch, active: boolean): void {
    if (mount.active === active) return;
    mount.active = active;
    cancelAnimationFrame(mount.probeFrame);
    mount.probeFrame = 0;
    if (!active) {
      clearTimeout(mount.debounceTimer);
      mount.debounceTimer = undefined;
      mount.panel.closeMenu();
      mount.resize.disconnect();
      this.stopProbe(mount);
      return;
    }
    mount.resize.observe(mount.contents);
    mount.triggerEnv.sync();
    mount.needsTriggerPosition = true;
    if (!mount.ready) this.startProbe(mount);
    this.scheduleMountFrame(mount);
  }

  private handleQueryChange(query: RowSearchQuery): void {
    const mount = this.mounted;
    if (!mount || !mount.active) return;
    clearTimeout(mount.debounceTimer);
    mount.debounceTimer = undefined;
    const textChanged = query.text !== mount.lastText;
    mount.lastText = query.text;
    if (textChanged && query.text.trim()) {
      mount.debounceTimer = setTimeout(() => {
        mount.debounceTimer = undefined;
        this.applyQuery(query);
      }, TEXT_SEARCH_DEBOUNCE_MS);
      return;
    }
    this.applyQuery(query);
  }

  private handleSettingsChange(settings: PanelFeedSettings, query: RowSearchQuery): void {
    const mount = this.mounted;
    if (!mount || !mount.active || this.navigating || !this.isMountAttached(mount)) return;
    const context = this.context();
    const source = context.feedSession.fullFeedSource;
    if (!source) return;

    clearTimeout(mount.debounceTimer);
    mount.debounceTimer = undefined;
    mount.lastText = query.text;

    const currentOrder = resolvePanelPresentation(source.baseVideos, settings, {
      currentOrder: source.currentOrder,
      videoOrder: source.settings.videoOrder,
    });
    context.feedSession.fullFeedSource = {
      ...source,
      currentOrder,
      settings,
    };
    mount.runSearch = undefined;
    this.hasSettingsOverride = true;
    this.applyQuery(query, true);
  }

  private handleVisibilityChange(open: boolean, query: RowSearchQuery): void {
    this.searchPanelVisible = open;
    emit(SET_SEARCH_PANEL_VISIBILITY_EVENT, { visible: open });
    const mount = this.mounted;
    if (!mount || !mount.active) return;
    clearTimeout(mount.debounceTimer);
    mount.debounceTimer = undefined;
    mount.needsTriggerPosition = true;
    this.scheduleMountFrame(mount);
    this.applyQuery(open ? query : null);
  }

  private applyQuery(query: RowSearchQuery | null, forceReload = false): void {
    const mount = this.mounted;
    if (!mount || !mount.active || this.navigating || !this.isMountAttached(mount)) return;
    const context = this.context();
    const source = context.feedSession.fullFeedSource;
    if (!source) return;

    let nextVideos: readonly CachedVideo[];
    let nextModified: boolean;
    let countArgs: [number, number, boolean] | null = null;

    if (query && hasActiveRowQuery(query)) {
      mount.runSearch ??= createRowSearch(source.currentOrder);
      const { videos, total } = mount.runSearch(query);
      nextVideos = videos;
      nextModified = true;
      countArgs = [videos.length, total, Boolean(query.text.trim()) || query.durationRange !== null || query.inProgress];
    } else {
      nextVideos = source.currentOrder;
      nextModified = false;
      if (query) countArgs = [nextVideos.length, nextVideos.length, false];
    }

    if (forceReload || nextModified || mount.isModifiedFeed) {
      if (!this.dispatchReload(mount, context, nextVideos)) return;
    }
    mount.isModifiedFeed = nextModified;
    mount.appliedQuery = query;
    if (countArgs) mount.panel.setCount(...countArgs);
  }

  private dispatchReload(mount: MountedSearch, context: ModifyContext, videos: readonly CachedVideo[]): boolean {
    const items = replaceFullFeedItems(context, videos);
    const targetId = context.feedSession.targetId;
    if (!items || !targetId) return false;

    const focused = document.activeElement;
    mount.grid.dispatchEvent(new CustomEvent('yt-action', {
      bubbles: true,
      composed: true,
      detail: {
        actionName: 'yt-reload-continuation-items-command',
        optionalAction: true,
        args: [{
          reloadContinuationItemsCommand: {
            targetId,
            slot: 'RELOAD_CONTINUATION_SLOT_BODY',
            continuationItems: items,
          },
        }],
        returnValue: [],
      },
    }));
    if (focused instanceof HTMLElement && mount.root.contains(focused) && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
    return true;
  }

  private fail(reason: HorizontalRowFailureReason, error?: unknown): void {
    this.failed = true;
    this.clear();
    log.event('full-feed-search-omitted', { reason });
    reportFeedIssue('full-feed-search-unavailable', this.context(), error, reason);
    traceFeed('Full-feed search omitted:', reason);
  }

  private wait(reason: HorizontalRowFailureReason): void {
    this.waitingFailureReason = reason;
    if (this.waiting) return;
    this.waiting = new MutationObserver(() => this.refresh());
    this.waiting.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
    this.deadline = setTimeout(() => this.fail(this.waitingFailureReason ?? reason), WAIT_TIMEOUT_MS);
  }

  private stopWaiting(): void {
    this.waiting?.disconnect();
    this.waiting = null;
    clearTimeout(this.deadline);
    this.deadline = undefined;
    this.waitingFailureReason = undefined;
  }

  private clear(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.stopWaiting();
    this.removal?.disconnect();
    this.removal = null;
    const mount = this.mounted;
    if (!mount) return;
    this.mounted = null;
    clearTimeout(mount.debounceTimer);
    cancelAnimationFrame(mount.probeFrame);
    this.stopProbe(mount);
    mount.abort.abort();
    mount.resize.disconnect();
    mount.panel.dispose();
    mount.root.remove();
  }
}
