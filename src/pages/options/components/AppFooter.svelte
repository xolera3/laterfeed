<script lang="ts">
  import {
    GITHUB_REPO_URL,
    GITHUB_ISSUES_URL,
  } from '../constants';
  import { getStoreInfo, type StoreInfo } from '../platform';
  import GithubIcon from '../icons/GithubIcon.svelte';
  import BugIcon from '../icons/BugIcon.svelte';
  import StoreRatingIcon from '../icons/StoreRatingIcon.svelte';

  interface Props {
    version?: string;
    storeInfo?: StoreInfo;
  }

  const { version: _version, storeInfo: propStoreInfo }: Props = $props();

  /*
  // Safely support both Firefox 'browser' and Chromium 'chrome' runtimes
  const extApi = (typeof chrome !== 'undefined' ? chrome : null)
    ?? ((globalThis as unknown as { browser?: typeof chrome }).browser ?? null);

  const manifestVersion = $derived(
    _version ?? (extApi?.runtime?.getManifest?.()?.version
      ? `v${extApi.runtime.getManifest().version}`
      : '')
  );
  */

  const resolvedStore = $derived(propStoreInfo ?? getStoreInfo());
</script>

<footer class="app-footer">
  <div class="footer-links">
    <a
      href={GITHUB_REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="footer-link"
      title="View source code on GitHub"
    >
      <GithubIcon class="footer-icon" size={16} />
      <span>GitHub</span>
    </a>

    <span class="footer-separator" aria-hidden="true">•</span>

    <a
      href={GITHUB_ISSUES_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="footer-link"
      title="Report an issue or bug on GitHub"
    >
      <BugIcon class="footer-icon" size={16} />
      <span>Report Issue</span>
    </a>

    <span class="footer-separator" aria-hidden="true">•</span>

    <a
      href={resolvedStore.url}
      target="_blank"
      rel="noopener noreferrer"
      class="footer-link store-link"
      title="Rate on {resolvedStore.name}"
    >
      <StoreRatingIcon platform={resolvedStore.platform} class="footer-icon" size={17} />
      <span>Rate us</span>
    </a>
  </div>

  <!--
  <div class="footer-meta">
    <span class="footer-product-name">LaterFeed – Watch Later Feed for YouTube™</span>
    {#if manifestVersion}
      <span
        id="footer-version"
        class="footer-version"
        title="LaterFeed – Watch Later Feed for YouTube™ {manifestVersion}"
      >
        {manifestVersion}
      </span>
    {/if}
  </div>
  -->
</footer>

<style>
.app-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px 0 4px 0;
  width: 100%;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  border-top: 1px solid color-mix(in srgb, var(--border-color) 50%, transparent);
  margin-top: -8px;
}

.footer-links {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.footer-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 32px;
  color: var(--text-light);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
  padding: 6px 10px;
  border-radius: var(--radius-md);
  transition: color var(--transition-fast), background-color var(--transition-fast), transform var(--transition-fast);
}

.footer-link:hover {
  color: var(--text-main);
  background-color: var(--card-hover-bg);
}

.footer-link:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
  color: var(--text-main);
}

.footer-link :global(.footer-icon) {
  flex-shrink: 0;
  color: currentColor;
  transition: transform var(--transition-fast);
}

.footer-link:hover :global(.footer-icon) {
  transform: scale(1.08);
}

.footer-separator {
  color: var(--border-hover);
  font-size: 12px;
  user-select: none;
  opacity: 0.8;
}

/*
.footer-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-muted);
}

.footer-product-name {
  font-weight: 500;
  opacity: 0.85;
}

.footer-version {
  font-weight: 500;
  opacity: 0.75;
  letter-spacing: 0.2px;
  font-variant-numeric: tabular-nums;
  user-select: none;
  transition: color var(--transition-fast), opacity var(--transition-fast);
}

.footer-version:hover {
  color: var(--text-light);
  opacity: 1;
}
*/

:global(:where(html.is-compact)) .app-footer {
  padding: 10px 0 2px 0;
  margin-top: -14px;
  /* Compensate for reduced vertical gap in mobile layout */
  gap: 6px;
}

:global(:where(html.is-compact)) .footer-links {
  gap: 4px 10px;
}

:global(:where(html.is-compact)) .footer-link {
  font-size: var(--text-xs);
  min-height: 30px;
  padding: 4px 8px;
  gap: 6px;
}
</style>
