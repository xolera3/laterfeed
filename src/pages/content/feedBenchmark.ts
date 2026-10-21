/** Opt-in development measurements. Never enabled by a persistent setting. */
import * as v from 'valibot';
import type { BridgePayload } from '../../shared/types';
import { logger } from '../../shared/logger';

export function readFeedBenchmark(search: string) {
  const result = v.safeParse(
    v.picklist(['on-debug', 'off-debug', 'on-quiet', 'off-quiet']),
    new URLSearchParams(search).get('ytwl-benchmark'),
  );
  if (!result.success) return null;
  return { mode: result.output, enabled: result.output.startsWith('on-'), debug: result.output.endsWith('-debug') };
}

type Benchmark = NonNullable<ReturnType<typeof readFeedBenchmark>>;

export function benchmarkBridgeData(data: BridgePayload | null, benchmark: Benchmark | null): BridgePayload | null {
  if (!data || !benchmark || data.settings.enabled === benchmark.enabled) return data;
  return { ...data, settings: { ...data.settings, enabled: benchmark.enabled } };
}

interface Metadata {
  configuredEnabled: boolean | null;
  displayMode: string | null;
  cachedVideos: number | null;
}

const SAMPLE_MS = 25_000;
const RESULT_ATTRIBUTE = 'data-ytwl-benchmark-result';

/** First regular video row only; thumbnails are measured separately from card DOM. */
function firstRow() {
  const grid = document.querySelector('ytd-rich-grid-renderer');
  const contents = grid?.querySelector(':scope > #contents');
  if (!grid || !contents) return null;
  const columns = Number.parseInt(getComputedStyle(grid).getPropertyValue('--ytd-rich-grid-items-per-row'), 10);
  if (!Number.isFinite(columns) || columns < 1) return null;

  // Only inspect the leading candidates, not the entire 401/5000-card shelf each frame.
  const cards = [];
  const candidates = contents.querySelectorAll('yt-lockup-view-model');
  let top: number | null = null;
  for (let index = 0; index < Math.min(candidates.length, columns * 2); index++) {
    const card = candidates[index];
    const rect = card.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.top >= innerHeight || rect.bottom <= 0 || rect.left >= innerWidth) continue;
    if (top === null) top = rect.top;
    if (Math.abs(rect.top - top) > 2) break;
    const image = card.querySelector('yt-thumbnail-view-model img');
    if (!(image instanceof HTMLImageElement) || !card.querySelector('h3 a[href]')?.textContent?.trim()) continue;
    cards.push(image);
    if (cards.length === columns) break;
  }
  return cards.length === columns ? { columns, images: cards } : null;
}

export function startFeedBenchmark(getMetadata: () => Metadata): Benchmark | null {
  const benchmark = readFeedBenchmark(location.search);
  if (!benchmark) return null;
  try {
    collectFeedBenchmark(benchmark, getMetadata);
    return benchmark;
  } catch (error) {
    logger.withContext('Benchmark').error('Could not initialize measurements; leaving normal feed settings intact:', error);
    return null;
  }
}

function collectFeedBenchmark(benchmark: Benchmark, getMetadata: () => Metadata): void {
  const log = logger.withContext('Benchmark');
  const startedAt = performance.now();
  const initialVisibility = document.visibilityState;
  const phases: { rowDomMs: number | null; rowAfterFramesMs: number | null; rowImagesMs: number | null } = {
    rowDomMs: null, rowAfterFramesMs: null, rowImagesMs: null,
  };
  let samplingWorkMs = 0;
  let frame = 0;
  let paintFrame = 0;
  let visibilityChanges = 0;
  let stopped = false;
  let sampleError: string | null = null;
  let columns: number | null = null;
  let longTaskCount = 0;
  let longTaskTotalMs = 0;
  let longestTaskMs = 0;
  let thumbnailResponses = 0;
  let thumbnailDurationMs = 0;
  const rowAlreadyPresentAtStart = firstRow() !== null;
  const longTasksSupported = PerformanceObserver.supportedEntryTypes.includes('longtask');

  const addLongTasks = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      if (entry.startTime >= SAMPLE_MS) continue;
      longTaskCount++;
      longTaskTotalMs += Math.min(entry.duration, SAMPLE_MS - entry.startTime);
      longestTaskMs = Math.max(longestTaskMs, entry.duration);
    }
  };
  const addResources = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      if (!(entry instanceof PerformanceResourceTiming) || entry.initiatorType !== 'img' || entry.responseEnd > SAMPLE_MS) continue;
      // Aggregate timings only; never retain resource URLs, video IDs or titles.
      const host = new URL(entry.name).hostname;
      if (host === 'ytimg.com' || host.endsWith('.ytimg.com')) {
        thumbnailResponses++;
        thumbnailDurationMs += entry.duration;
      }
    }
  };
  const longTasks = longTasksSupported ? new PerformanceObserver((list) => addLongTasks(list.getEntries())) : null;
  const resources = new PerformanceObserver((list) => addResources(list.getEntries()));
  longTasks?.observe({ type: 'longtask', buffered: true });
  resources.observe({ type: 'resource', buffered: true });

  const sample = () => {
    frame = 0;
    if (stopped || performance.now() >= SAMPLE_MS) return;
    const before = performance.now();
    try {
      const row = firstRow();
      if (!row) return;
      columns = row.columns;
      if (phases.rowDomMs === null) {
        phases.rowDomMs = performance.now();
        // A frame opportunity after DOM readiness, not an asserted exact paint timestamp.
        paintFrame = requestAnimationFrame(() => {
          paintFrame = requestAnimationFrame(() => { phases.rowAfterFramesMs = performance.now(); });
        });
      }
      if (row.images.every((image) => image.complete && image.naturalWidth > 0)) phases.rowImagesMs ??= performance.now();
      if (phases.rowImagesMs !== null) observer.disconnect();
    } catch (error) {
      sampleError = error instanceof Error ? error.message : 'Unknown sampling error';
      log.error('Feed sampling failed:', error);
      observer.disconnect();
    } finally {
      samplingWorkMs += performance.now() - before;
    }
  };
  const schedule = () => {
    if (!stopped && !frame && phases.rowImagesMs === null && sampleError === null) frame = requestAnimationFrame(sample);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'class'] });
  const visibility = () => { visibilityChanges++; };
  document.addEventListener('load', schedule, true);
  document.addEventListener('visibilitychange', visibility);
  schedule();

  setTimeout(() => {
    stopped = true;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(paintFrame);
    observer.disconnect();
    document.removeEventListener('load', schedule, true);
    document.removeEventListener('visibilitychange', visibility);
    if (longTasks) addLongTasks(longTasks.takeRecords());
    addResources(resources.takeRecords());
    longTasks?.disconnect();
    resources.disconnect();
    const navigation = performance.getEntriesByType('navigation')[0];
    const nav = navigation instanceof PerformanceNavigationTiming ? navigation : null;
    const paints = performance.getEntriesByType('paint');
    const contents = document.querySelector('ytd-rich-grid-renderer > #contents');
    const result = {
      version: 1,
      mode: benchmark.mode,
      effectiveEnabled: benchmark.enabled,
      eventDebuggerEnabled: benchmark.debug,
      ...getMetadata(),
      capturedAt: new Date().toISOString(),
      probeStartedAtMs: startedAt,
      rowAlreadyPresentAtStart,
      windowMs: SAMPLE_MS,
      capturedAtMs: performance.now(),
      initialVisibility,
      finalVisibility: document.visibilityState,
      visibilityChanges,
      scrollY,
      sampleError,
      navigationType: nav?.type ?? null,
      responseStartMs: nav?.responseStart ?? null,
      responseEndMs: nav?.responseEnd ?? null,
      domContentLoadedMs: nav?.domContentLoadedEventEnd || null,
      loadMs: nav?.loadEventEnd || null,
      fcpMs: paints.find((entry) => entry.name === 'first-contentful-paint')?.startTime ?? null,
      ...phases,
      columns,
      totalCards: contents?.querySelectorAll('yt-lockup-view-model').length ?? 0,
      savedShelf: [...document.querySelectorAll('ytd-rich-shelf-renderer #title')].some((element) => element.textContent?.trim() === 'Saved videos'),
      longTaskCount: longTasksSupported ? longTaskCount : null,
      longTaskTotalMs: longTasksSupported ? longTaskTotalMs : null,
      longestTaskMs: longTasksSupported ? longestTaskMs : null,
      thumbnailResponses,
      thumbnailDurationMs,
      samplingWorkMs,
    };
    document.documentElement.setAttribute(RESULT_ATTRIBUTE, JSON.stringify(result));
    log.info(JSON.stringify(result));
  }, Math.max(0, SAMPLE_MS - performance.now()));
}
