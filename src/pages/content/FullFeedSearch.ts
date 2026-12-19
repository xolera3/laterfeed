import {
  HOME_READINESS_TIMEOUT_MS,
  isHomeControlsReady,
  observeHomeOwnership,
  observeHomeReadinessTargets,
} from '../../adapters/youtube/homeReadiness';
import { readNativeGridGeometry, readNativeLeadingSpace, reloadNativeGrid } from '../../adapters/youtube/nativeGrid';
import { emit, SET_SEARCH_PANEL_VISIBILITY_EVENT } from '../../shared/bridge';
import { logger } from '../../shared/logger';
import { isActivePage } from '../../shared/pageRouter';
import { reportFeedIssue, traceFeed, type HorizontalRowFailureReason } from './feedLogging';
import { isCacheOwnerValid, replaceFullFeedItems, type ModifyContext } from './feedModifier';
import type { FullFeedSource } from './FeedSessionManager';
import {
  createRowSearch,
  DEFAULT_ROW_SEARCH_QUERY,
  hasActiveRowQuery,
  hasRowFilters,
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

function readFallbackWidth(contents: HTMLElement): number | null {
  const style = getComputedStyle(contents);
  const gap = Number.parseFloat(style.getPropertyValue('--ytd-rich-grid-item-margin'));
  const width = Number.isFinite(gap) && gap >= 0 ? contents.clientWidth - gap : contents.clientWidth;
  return width > 0 ? width : null;
}

interface MountedSearch {
  root: HTMLElement;
  panel: HorizontalRowSearchPanel;
  home: HTMLElement;
  grid: HTMLElement;
  contents: HTMLElement;
  resize: ResizeObserver;
  rowWidth: number;
  leadingSpace: number;
  ready: boolean;
  active: boolean;
  probe: MutationObserver | null;
  probeObserved: WeakSet<Node>;
  probeTimer: ReturnType<typeof setTimeout> | undefined;
  probeFrame: number;
  debounceTimer: ReturnType<typeof setTimeout> | undefined;
  lastText: string;
  search?: { order: FullFeedSource['currentOrder']; run: ReturnType<typeof createRowSearch> };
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
  private owner: object | undefined;
  private searchPanelVisible: boolean | undefined;

  constructor(private readonly context: () => ModifyContext) {}

  resetAccount(): void {
    this.failed = false;
    this.owner = undefined;
    this.navigating = false;
    this.clear();
  }

  nativeChipChanged(topic: boolean): void {
    this.failed = false;
    this.clear();
    if (!topic) this.refresh();
  }

  navigateStart(): void {
    this.navigating = true;
    this.stopWaiting();
    if (this.mounted) this.cancelTextEdit(this.mounted);
  }

  navigateFinish(): void {
    this.navigating = false;
    this.failed = false;
    this.refresh();
  }

  videoRemoved(): void {
    const session = this.context().feedSession;
    if (this.mounted && this.owner === session.feedOwner && session.fullFeedSource) {
      this.mounted.panel.setChannelVideos(session.fullFeedSource.baseVideos);
      this.updateCount(this.mounted.panel, session.fullFeedSource);
    }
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
    return mount.root.isConnected && mount.contents.parentElement === mount.grid && mount.root.parentElement === mount.grid;
  }

  private reconcile(): void {
    if (this.navigating) return;
    const context = this.context();
    if (this.owner !== context.feedSession.feedOwner) {
      this.clear();
      this.owner = context.feedSession.feedOwner;
      this.failed = false;
    }
    if (this.failed) return;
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
    const empty = source.confirmedResult.matches === 0;
    const rowWidth = readNativeGridGeometry(contents)?.rowWidth ?? (empty ? readFallbackWidth(contents) : null);
    if (rowWidth === null) {
      this.wait('native-geometry-unavailable');
      return;
    }

    this.stopWaiting();
    this.mountPanel(home, grid, contents, rowWidth, bridge.searchPanelVisible ?? true, source);
  }

  private mountPanel(
    home: HTMLElement,
    grid: HTMLElement,
    contents: HTMLElement,
    rowWidth: number,
    persistedVisibility: boolean,
    source: FullFeedSource,
  ): void {
    const root = document.createElement('section');
    root.className = 'ytwl-full-feed-search';
    root.setAttribute('aria-label', 'Saved videos');
    root.style.width = `${rowWidth}px`;
    grid.insertBefore(root, contents);

    const visible = this.searchPanelVisible ?? persistedVisibility;
    const leadingSpace = readNativeLeadingSpace(contents, root);
    root.style.setProperty('--ytwl-row-native-top-padding', `${leadingSpace}px`);
    root.dataset.triggerLane = String(!visible);
    const query = source.confirmedResult.query;
    const panel = new HorizontalRowSearchPanel(root, root, {
      visible,
      settings: source.settings,
      channelVideos: source.baseVideos,
      hasInProgress: source.baseVideos.some(isInProgressVideo),
      query,
    }, {
      changed: query => this.handleQueryChange(query),
      settingsChanged: (nextSettings, query) => this.handleSettingsChange(nextSettings, query),
      opened: (open, query) => this.handleVisibilityChange(open, query),
    });
    panel.resize(rowWidth);
    this.updateCount(panel, source);

    const resize = new ResizeObserver(() => {
      try {
        const mount = this.mounted;
        if (!mount || !mount.active) return;
        const geometry = readNativeGridGeometry(mount.contents);
        const width = geometry ? geometry.rowWidth : readFallbackWidth(mount.contents);
        if (!width) return;
        const nextLeadingSpace = readNativeLeadingSpace(mount.contents, mount.root);
        if (width === mount.rowWidth && nextLeadingSpace === mount.leadingSpace) return;
        if (width !== mount.rowWidth) {
          mount.rowWidth = width;
          mount.root.style.width = `${width}px`;
          mount.panel.resize(width);
        }
        if (nextLeadingSpace !== mount.leadingSpace) {
          mount.leadingSpace = nextLeadingSpace;
          mount.root.style.setProperty('--ytwl-row-native-top-padding', `${nextLeadingSpace}px`);
        }
        this.scheduleMountFrame(mount);
      } catch (error) {
        this.fail('row-render-failed', error);
      }
    });
    resize.observe(contents);

    const mount: MountedSearch = {
      root, panel, home, grid, contents, resize, rowWidth, leadingSpace,
      ready: false, active: true,
      probe: null, probeObserved: new WeakSet(), probeTimer: undefined, probeFrame: 0,
      debounceTimer: undefined, lastText: query?.text ?? '',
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
    const leadingSpace = readNativeLeadingSpace(mount.contents, mount.root);
    if (leadingSpace !== mount.leadingSpace) {
      mount.leadingSpace = leadingSpace;
      mount.root.style.setProperty('--ytwl-row-native-top-padding', `${leadingSpace}px`);
    }
    mount.root.dataset.triggerLane = String(!mount.panel.visible);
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
    if (!grid.isConnected || grid.closest(HOME) !== home) {
      this.clear();
      return;
    }
    if (contents.parentElement !== grid) {
      const replacement = grid.querySelector(':scope > #contents');
      if (!(replacement instanceof HTMLElement) || root.parentElement !== grid) {
        this.clear();
        return;
      }
      mount.resize.unobserve(contents);
      mount.contents = replacement;
      if (mount.active) mount.resize.observe(replacement);
      this.scheduleMountFrame(mount);
    }
    if (root.parentElement !== grid) {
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
      this.cancelTextEdit(mount);
      mount.panel.closeMenu();
      mount.resize.disconnect();
      this.stopProbe(mount);
      return;
    }
    mount.resize.observe(mount.contents);
    if (!mount.ready) this.startProbe(mount);
    this.scheduleMountFrame(mount);
  }

  private clearDebounce(mount: MountedSearch): void {
    clearTimeout(mount.debounceTimer);
    mount.debounceTimer = undefined;
  }

  private cancelTextEdit(mount: MountedSearch): void {
    if (mount.debounceTimer === undefined) return;
    this.clearDebounce(mount);
    const session = this.context().feedSession;
    const source = session.fullFeedSource;
    if (!source || this.owner !== session.feedOwner) return;
    const query = source.confirmedResult.query ?? DEFAULT_ROW_SEARCH_QUERY;
    mount.lastText = query.text;
    mount.panel.restoreQuery(query, source.settings);
  }

  private handleQueryChange(query: RowSearchQuery): void {
    const mount = this.mounted;
    if (!mount || !mount.active || this.navigating) return;
    this.clearDebounce(mount);
    const textChanged = query.text !== mount.lastText;
    mount.lastText = query.text;
    if (textChanged && query.text.trim()) {
      mount.debounceTimer = setTimeout(() => {
        mount.debounceTimer = undefined;
        this.applyQuery(mount, query);
      }, TEXT_SEARCH_DEBOUNCE_MS);
      return;
    }
    this.applyQuery(mount, query);
  }

  private handleSettingsChange(settings: PanelFeedSettings, query: RowSearchQuery): void {
    const mount = this.mounted;
    if (!mount || !mount.active || this.navigating || !this.isMountAttached(mount)) return;
    const context = this.context();
    const source = context.feedSession.fullFeedSource;
    if (!source) return;

    this.clearDebounce(mount);
    mount.lastText = query.text;

    const currentOrder = resolvePanelPresentation(source.baseVideos, settings, {
      currentOrder: source.currentOrder,
      videoOrder: source.settings.videoOrder,
    });
    const nextSource = {
      ...source,
      currentOrder,
      settings,
    };
    this.applyQuery(mount, query, nextSource);
  }

  private handleVisibilityChange(open: boolean, query: RowSearchQuery): void {
    this.searchPanelVisible = open;
    emit(SET_SEARCH_PANEL_VISIBILITY_EVENT, { visible: open });
    const mount = this.mounted;
    if (!mount || !mount.active) return;
    this.clearDebounce(mount);
    mount.root.dataset.triggerLane = String(!open);
    this.scheduleMountFrame(mount);
    this.applyQuery(mount, open ? query : null);
  }

  private applyQuery(mount: MountedSearch, query: RowSearchQuery | null, nextSource?: FullFeedSource): void {
    if (this.mounted !== mount || !mount.active || this.navigating || !this.isMountAttached(mount)) return;
    const context = this.context();
    const session = context.feedSession;
    const previous = session.fullFeedSource;
    if (!previous || this.owner !== session.feedOwner || session.isNativeChipActive) return;
    const source = nextSource ?? previous;
    const activeQuery = query && hasActiveRowQuery(query) ? query : undefined;
    let videos = source.currentOrder;

    if (activeQuery) {
      if (mount.search?.order !== source.currentOrder) {
        mount.search = { order: source.currentOrder, run: createRowSearch(source.currentOrder, source.settings.videoOrder) };
      }
      videos = mount.search.run(activeQuery).videos;
    }

    const current = session.fullFeedVideos;
    const reload = previous.confirmedResult.matches !== current.length
      || current.length !== videos.length
      || current.some((video, index) => video !== videos[index]);
    const focused = reload ? document.activeElement : null;
    if (reload) {
      let applied;
      try {
        applied = replaceFullFeedItems(context, videos, (targetId, items) => reloadNativeGrid(mount.grid, targetId, items));
      } catch (error) {
        this.reloadFailed(mount, previous, error);
        return;
      }
      if (!applied) {
        this.reloadFailed(mount, previous);
        return;
      }
    }
    const confirmedResult = { query: activeQuery, matches: videos.length, total: source.currentOrder.length };
    session.fullFeedSource = { ...source, confirmedResult };
    mount.lastText = activeQuery?.text ?? '';
    this.updateCount(mount.panel, session.fullFeedSource);
    if (focused instanceof HTMLElement && mount.root.contains(focused) && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
  }

  private updateCount(panel: HorizontalRowSearchPanel, source: FullFeedSource): void {
    const { query, matches, total } = source.confirmedResult;
    const filtered = query !== undefined && hasRowFilters(query);
    panel.setCount(matches, total, filtered && total === source.currentOrder.length);
  }

  private reloadFailed(mount: MountedSearch, source: FullFeedSource, error?: unknown): void {
    const { query } = source.confirmedResult;
    if (!query) {
      this.fail('native-reload-rejected', error);
      return;
    }
    mount.lastText = query.text;
    mount.panel.restoreQuery(query, source.settings);
    if (!mount.panel.visible) {
      this.searchPanelVisible = true;
      emit(SET_SEARCH_PANEL_VISIBILITY_EVENT, { visible: true });
    }
    mount.panel.showReloadError();
    this.scheduleMountFrame(mount);
    reportFeedIssue('full-feed-reload-rejected', this.context(), error);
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
    this.clearDebounce(mount);
    cancelAnimationFrame(mount.probeFrame);
    this.stopProbe(mount);
    mount.resize.disconnect();
    mount.panel.dispose();
    mount.root.remove();
  }
}
