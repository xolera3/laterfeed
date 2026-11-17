import * as v from 'valibot';
import { extractRichGrid } from '../../adapters/youtube/feedExtractor';
import { isActivePage } from '../../shared/pageRouter';
import { reportFeedIssue } from './feedLogging';
import { isCacheOwnerValid, modifyResponseData, modifyFeedItemsFromContinuation, populateSyntheticFullFeedContinuation, type ModifyContext } from './feedModifier';

// Opaque leaves keep the original response/command references for native consumers.
const PageEnvelope = v.object({ pageData: v.object({ response: v.unknown() }) });
const ActionEnvelope = v.object({ actionName: v.string(), args: v.optional(v.array(v.unknown()), []) });
const RemovalCommand = v.object({
  openPopupAction: v.object({ popup: v.object({ notificationActionRenderer: v.object({
    actionButton: v.object({ buttonRenderer: v.object({ command: v.object({
      playlistEditEndpoint: v.object({ playlistId: v.string(), actions: v.array(v.object({ addedVideoId: v.string() })) }),
    }) }) }),
  }) }) }),
});

interface InterceptionOptions {
  context: () => ModifyContext;
  pageReceived: (response: unknown) => void;
  updated: () => void;
  chipChanged: (topic: boolean) => void;
  videoRemoved: (videoId: string) => void;
  navigateStart: () => void;
  navigateFinish: () => void;
  diagnostic?: (stage: string, detail?: unknown) => void;
}

/**
 * Named Kevlar contracts, captured before native consumers. No event cancellation,
 * replay or Polymer method replacement. See ADR 0005 for the ingress contract.
 */
export function installFeedInterception(options: InterceptionOptions): () => void {
  const abort = new AbortController();
  let awaitingPage = false;
  let supportedPublication = false;

  const pageFetched = (event: Event): void => {
    try {
      if (!(event instanceof CustomEvent)) return;
      const parsed = v.safeParse(PageEnvelope, event.detail);
      if (!parsed.success) return;
      options.pageReceived(parsed.output.pageData.response);
      awaitingPage = false;
      supportedPublication = false;
      const context = options.context();
      if (!isActivePage(context.currentPage)) return;
      const response = parsed.output.pageData.response;
      const grid = extractRichGrid(response);
      if (!grid) {
        if (context.bridgeData?.settings.enabled) reportFeedIssue('unsupported-home', context);
        return;
      }
      supportedPublication = true;
      options.diagnostic?.('page-before', event.detail);
      if (!context.bridgeData) {
        // A later bridge cannot retroactively delay this noncancelable event.
        reportFeedIssue('bridge-not-ready', context);
      }
      modifyResponseData(response, 'yt-page-data-fetched (capture)', context);
      options.updated();
      options.diagnostic?.('page-after', event.detail);
    } catch (error) {
      reportFeedIssue('page-interception-failed', undefined, error);
    }
  };

  const actionReceived = (event: Event): void => {
    try {
      if (!(event instanceof CustomEvent)) return;
      const parsed = v.safeParse(ActionEnvelope, event.detail);
      if (!parsed.success) return;
      const { actionName, args } = parsed.output;
      const command = args[0];
      const context = options.context();
      if (actionName === 'yt-open-popup-action') {
        const removal = v.safeParse(RemovalCommand, command);
        if (isCacheOwnerValid(context) && removal.success && removal.output.openPopupAction.popup.notificationActionRenderer.actionButton.buttonRenderer.command.playlistEditEndpoint.playlistId === context.bridgeData?.settings.playlistId) {
          const id = removal.output.openPopupAction.popup.notificationActionRenderer.actionButton.buttonRenderer.command.playlistEditEndpoint.actions[0]?.addedVideoId;
          if (id) options.videoRemoved(id);
        }
        return;
      }

      if (actionName === 'yt-append-continuation-items-action') {
        options.diagnostic?.('append-before', event.detail);
        const canConsumeContinuation = !awaitingPage && supportedPublication;
        if (populateSyntheticFullFeedContinuation(command, context, canConsumeContinuation)) {
          options.updated();
          options.diagnostic?.('synthetic-after', event.detail);
          return;
        }
      }
      if (awaitingPage || !supportedPublication || !isActivePage(context.currentPage) || !context.feedSession.hasActiveFeed()) return;

      if (actionName === 'yt-chip-cloud-chip-select-action' || actionName === 'yt-chip-cloud-chip-deselect-action') {
        const path = event.composedPath();
        if (!path.some(node => node instanceof Element && node.localName === 'yt-chip-cloud-chip-renderer')
          || !path.some(node => node instanceof Element && node.matches('ytd-browse[page-subtype="home"]'))) return;
        const topic = actionName === 'yt-chip-cloud-chip-select-action';
        context.feedSession.setNativeChipActive(topic);
        options.chipChanged(topic);
        options.diagnostic?.('chip-after', event.detail);
        return;
      }

      if (actionName === 'yt-append-continuation-items-action' || actionName === 'yt-reload-continuation-items-command') {
        modifyFeedItemsFromContinuation(command, context);
        options.updated();
        options.diagnostic?.('continuation-after', event.detail);
      }
    } catch (error) {
      reportFeedIssue('action-interception-failed', undefined, error);
    }
  };

  const listen = (type: string, callback: (event: Event) => void): void => {
    window.addEventListener(type, event => {
      try {
        callback(event);
      } catch (error) {
        reportFeedIssue('lifecycle-failed', undefined, error);
      }
    }, { capture: true, signal: abort.signal });
  };
  listen('yt-page-data-fetched', pageFetched);
  listen('yt-action', actionReceived);
  listen('yt-navigate-start', () => {
    awaitingPage = true;
    options.navigateStart();
  });
  const finishNavigation = (): void => {
    awaitingPage = false;
    options.navigateFinish();
  };
  listen('yt-navigate-finish', finishNavigation);
  // Captured navigation service/app producers: bundle 178540 and 338364.
  listen('yt-navigate-error', finishNavigation);
  listen('yt-pending-navigation-cancelled', finishNavigation);
  return () => abort.abort();
}
