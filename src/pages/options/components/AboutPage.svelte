<script lang="ts">
  import { commands } from '../../../../manifest.json';
  import { logger } from '../../../shared/logger';
  import {
    GITHUB_DISCUSSIONS_URL,
    GITHUB_RELEASES_URL,
    SUPPORT_EMAIL,
  } from '../constants';
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import CheckIcon from '../icons/CheckIcon.svelte';
  import CopyIcon from '../icons/CopyIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import DiagnosticsSection from './DiagnosticsSection.svelte';
  import type { DiagnosticsControls } from '../diagnosticsControls';
  import { detectPlatform } from '../platform';

  interface Props {
    onBack: () => void;
    diagnostics?: DiagnosticsControls;
  }

  const { onBack, diagnostics }: Props = $props();
  const isFirefox = detectPlatform() === 'firefox';
  const isMac = navigator.userAgent.includes('Macintosh');
  const extensionApi = typeof chrome === 'undefined' ? undefined : chrome;
  const extensionVersion = extensionApi?.runtime?.getManifest?.()?.version?.trim() || null;
  const tabs = extensionApi?.tabs;
  const commandsApi: (typeof chrome.commands & { openShortcutSettings?: () => Promise<void> }) | undefined =
    extensionApi?.commands;
  const openBrowserShortcuts = isFirefox
    ? commandsApi?.openShortcutSettings?.bind(commandsApi)
    : tabs?.create && (() => tabs.create({ url: 'chrome://extensions/shortcuts' }));
  const shortcutHelpUrl = isFirefox
    ? 'https://support.mozilla.org/en-US/kb/manage-extension-shortcuts-firefox'
    : 'https://developer.chrome.com/docs/extensions/reference/api/commands#scope';
  let shortcutSettingsFailed = $state(false);
  let copyState = $state<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const copyLabel = $derived(copyState === 'copied' ? 'Copied' : 'Copy email');

  $effect(() => {
    if (copyState !== 'copied') return;
    const timer = setTimeout(() => { copyState = 'idle'; }, 2000);
    return () => clearTimeout(timer);
  });

  async function copyEmail() {
    if (copyState === 'copying') return;
    copyState = 'copying';
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      copyState = 'copied';
    } catch (error) {
      logger.warn('Could not copy the support email', error);
      copyState = 'failed';
    }
  }

  function formatShortcut(keys: { default: string; mac: string }): string {
    return isMac ? keys.mac.replace('Alt+', 'Option+') : keys.default;
  }

  async function manageShortcuts(event: MouseEvent) {
    if (!openBrowserShortcuts || shortcutSettingsFailed || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      await openBrowserShortcuts();
    } catch (error) {
      logger.warn('Failed to open browser shortcut settings', error);
      shortcutSettingsFailed = true;
    }
  }
</script>

<div class="subview-header">
  <div class="subview-title-row">
    <button
      type="button"
      class="back-nav-btn"
      onclick={onBack}
      aria-label="Back to Settings"
      title="Back to Settings"
    >
      <ArrowLeftIcon size={16} class="back-icon" />
    </button>
    <h2 class="subview-title">Help & FAQ</h2>
    {#if extensionVersion}
      <span class="subview-version" title="Installed version">v{extensionVersion}</span>
    {/if}
  </div>
  <p class="subview-subtitle">Playlist sorting, sync, and support.</p>
</div>

<!-- Frequently Asked Questions -->
<section class="settings-group">
  <div class="group-header faq-group-header">
    <h2>Frequently Asked Questions</h2>
  </div>

  <div class="faq-list">
    <div class="faq-item">
      <span class="faq-question">How are videos ordered in the feed?</span>
      <div class="faq-thread">
        <p class="faq-answer">
          Videos appear in the exact sort order currently configured on your YouTube Watch Later playlist page (e.g. <em>Date added</em>). To change the feed order, adjust sorting in YouTube, then run <em>Full Sync</em>.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <span class="faq-question">Why don't animated previews play when hovering?</span>
      <div class="faq-thread">
        <p class="faq-answer">
          Animated hover playback is restricted on custom feed items due to YouTube player limitations. Clicking any video opens and plays it normally.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <span class="faq-question">When do newly added playlist videos appear?</span>
      <div class="faq-thread">
        <p class="faq-answer">
          The background worker syncs changes periodically. If you recently added videos and want them immediately, trigger a <em>Quick Sync</em> from the Background Sync section.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <span class="faq-question">What keyboard shortcuts can I use?</span>
      <div class="faq-thread">
        <p class="faq-answer shortcut-answer">
          By default, <kbd>{formatShortcut(commands['toggle-mode'].suggested_key)}</kbd> toggles Full Feed (Plus) and
          <kbd>{formatShortcut(commands['quick-sync'].suggested_key)}</kbd> runs Quick Sync.
          If another extension uses the same keys, the shortcut may be unassigned.
          <a class="faq-link" href={shortcutHelpUrl} target="_blank" rel="noopener noreferrer" onclick={manageShortcuts}>
            {shortcutSettingsFailed ? 'See shortcut settings instructions' : 'Manage shortcuts'}
          </a>
        </p>
        {#if shortcutSettingsFailed}
          <p class="faq-answer" role="status">Could not open browser shortcut settings.</p>
        {/if}
      </div>
    </div>
  </div>
</section>

<!-- Resources & Support -->
<section class="settings-group">
  <div class="group-header">
    <h2>Resources & Support</h2>
  </div>

  <div class="support-resources">
    <div>
      <a
        href={GITHUB_DISCUSSIONS_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="resource-link"
      >
        <span>GitHub Discussions</span>
        <ExternalLinkIcon class="resource-link-external" size={12} />
      </a>
      <p class="support-hint">Ask questions or suggest ideas.</p>
    </div>

    <div>
      <div class="support-address">
        <a class="resource-link support-email" href="mailto:{SUPPORT_EMAIL}">{SUPPORT_EMAIL}</a>
        <button
          type="button"
          class="support-copy"
          class:is-copied={copyState === 'copied'}
          aria-label={copyLabel}
          title={copyLabel}
          aria-disabled={copyState === 'copying'}
          onclick={copyEmail}
        >
          {#if copyState === 'copied'}
            <CheckIcon size={14} />
          {:else}
            <CopyIcon size={14} />
          {/if}
          <span class="visually-hidden" aria-live="polite">{copyLabel}</span>
        </button>
      </div>
      <p class="support-hint">Report a bug or get help with Plus.</p>
      {#if copyState === 'failed'}
        <p class="support-copy-error" role="status">Could not copy. Select and copy the address above.</p>
      {/if}
    </div>

    <a
      href={GITHUB_RELEASES_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="resource-link"
      title="View release notes on GitHub"
    >
      <span>What’s New</span>
      <ExternalLinkIcon class="resource-link-external" size={12} />
    </a>
  </div>
</section>

<!-- Diagnostics & Export -->
<DiagnosticsSection controls={diagnostics} />

<style>
.subview-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.subview-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.back-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  padding: 0;
  color: var(--text-muted);
  cursor: pointer;
  transition: color var(--transition-fast), background-color var(--transition-fast);
}

.back-nav-btn:hover {
  color: var(--text-main);
  background-color: var(--card-hover-bg);
}

.back-nav-btn:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
}

.back-nav-btn :global(.back-icon) {
  flex-shrink: 0;
  transition: transform var(--transition-smooth);
}

.back-nav-btn:hover :global(.back-icon) {
  transform: translateX(-2px);
}

.subview-title {
  font-size: var(--text-xl);
  font-weight: 600;
  color: var(--text-main);
  letter-spacing: -0.15px;
  line-height: 1.3;
}

.subview-version {
  margin-left: auto;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  user-select: text;
}

.subview-subtitle {
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.4;
}

.faq-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.faq-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.faq-question {
  font-size: var(--text-md);
  font-weight: 500;
  color: var(--text-main);
  line-height: 1.35;
}

.faq-thread {
  border-left: 2px solid var(--border-color);
  padding-left: 12px;
  margin-left: 2px;
  transition: border-color var(--transition-fast);
}

.faq-item:hover .faq-thread {
  border-left-color: var(--border-hover);
}

.faq-answer {
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.5;
  text-wrap: pretty;
}

.shortcut-answer {
  text-wrap: wrap;
}

.faq-answer em,
.faq-answer kbd {
  font: inherit;
  font-style: normal;
  color: var(--text-light);
  font-weight: 500;
}

.faq-answer kbd {
  white-space: nowrap;
}

.faq-link {
  color: var(--text-light);
  white-space: nowrap;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.faq-link:hover {
  color: var(--text-main);
}

.faq-link:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
}

.support-resources {
  display: grid;
  justify-items: start;
  gap: 12px;
}

.support-hint {
  margin-top: 2px;
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.4;
}

.support-address {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
}

.support-email {
  user-select: text;
  overflow-wrap: anywhere;
}

.support-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}

.support-copy:hover {
  background-color: var(--card-hover-bg);
  color: var(--text-main);
}

.support-copy.is-copied {
  color: var(--success-color);
}

.support-copy:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
}

.support-copy-error {
  margin-top: 2px;
  font-size: var(--text-xs);
  color: var(--error-color);
  line-height: 1.4;
}

.resource-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-light);
  text-decoration: none;
  text-underline-offset: 2px;
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 1.3;
  transition: color var(--transition-fast);
}

.resource-link:hover {
  color: var(--text-main);
  text-decoration: underline;
}

.resource-link:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
  color: var(--text-main);
}

.resource-link :global(.resource-link-external) {
  flex-shrink: 0;
  color: var(--text-muted);
  opacity: 0.75;
}

:global(:where(html.is-compact)) .subview-header {
  padding-bottom: 8px;
}

:global(:where(html.is-compact)) .subview-title {
  font-size: var(--text-lg);
  letter-spacing: -0.1px;
}

:global(:where(html.is-compact)) .subview-subtitle {
  font-size: var(--text-xs);
}

:global(:where(html.is-compact)) .faq-group-header {
  display: none;
}

:global(:where(html.is-compact)) .faq-list {
  gap: 14px;
}

:global(:where(html.is-compact)) .faq-question {
  font-size: 13.5px;
}

:global(:where(html.is-compact)) .faq-thread {
  padding-left: 10px;
  margin-left: 1px;
}

:global(:where(html.is-compact)) .support-hint,
:global(:where(html.is-compact)) .resource-link {
  font-size: var(--text-xs);
}

:global(:where(html.is-compact)) .faq-answer {
  font-size: var(--text-xs);
  line-height: 1.45;
}
</style>
