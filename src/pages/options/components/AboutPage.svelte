<script lang="ts">
  import {
    GITHUB_BUG_URL,
    GITHUB_FEATURE_URL,
    GITHUB_RELEASES_URL,
  } from '../constants';
  import ArrowLeftIcon from '../icons/ArrowLeftIcon.svelte';
  import ListIcon from '../icons/ListIcon.svelte';
  import VideoCardIcon from '../icons/VideoCardIcon.svelte';
  import BugIcon from '../icons/BugIcon.svelte';
  import LightbulbIcon from '../icons/LightbulbIcon.svelte';
  import GithubIcon from '../icons/GithubIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
  import AlertCircleIcon from '../icons/AlertCircleIcon.svelte';
  import DiagnosticsSection from './DiagnosticsSection.svelte';

  interface Props {
    onBack: () => void;
  }

  const { onBack }: Props = $props();
</script>

<div class="subview-header">
  <button
    type="button"
    class="back-nav-btn"
    onclick={onBack}
    title="Back to Settings"
  >
    <ArrowLeftIcon size={14} class="back-icon" />
    <span>Settings</span>
  </button>
  <div class="subview-title-block">
    <h2 class="subview-title">Help & FAQ</h2>
    <p class="subview-subtitle">Common questions, playlist sorting rules, and support resources.</p>
  </div>
</div>

<!-- Frequently Asked Questions -->
<section class="settings-group">
  <div class="group-header">
    <h2>Frequently Asked Questions</h2>
  </div>
  <div class="faq-list">
    <div class="faq-item">
      <ListIcon class="faq-icon" size={16} />
      <div class="faq-content">
        <span class="faq-question">How are videos ordered in the feed?</span>
        <p class="faq-answer">
          Videos appear in the exact sort order currently configured on your YouTube Watch Later playlist page (e.g. <em>Date added</em>). To change the feed order, adjust sorting directly in YouTube.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <VideoCardIcon class="faq-icon" size={16} />
      <div class="faq-content">
        <span class="faq-question">Why don't animated previews play when hovering?</span>
        <p class="faq-answer">
          Animated hover playback is restricted on custom feed items due to YouTube player limitations. Clicking any video opens and plays it normally.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <span class="faq-marker" aria-hidden="true">[i]</span>
      <div class="faq-content">
        <span class="faq-question">How does watched video filtering work?</span>
        <p class="faq-answer">
          Under <em>Feed Filters</em> in Settings, you can choose to dim or hide videos that have watch progress recorded in your YouTube account.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <span class="faq-marker" aria-hidden="true">[i]</span>
      <div class="faq-content">
        <span class="faq-question">When do newly added playlist videos appear?</span>
        <p class="faq-answer">
          The background worker syncs changes periodically. If you recently added videos and want them immediately, trigger a <em>Quick Sync</em> from the Background Sync section.
        </p>
      </div>
    </div>

    <div class="faq-item">
      <AlertCircleIcon class="faq-icon" size={16} />
      <div class="faq-content">
        <span class="faq-question">Why does sync show "Partial sync (YouTube limited)"?</span>
        <p class="faq-answer">
          YouTube changes prevented loading your full playlist. Existing videos remain safely preserved, and full sync will resume automatically once a fix is released.
        </p>
      </div>
    </div>
  </div>
</section>

<!-- Resources & Support -->
<section class="settings-group">
  <div class="group-header">
    <h2>Resources & Support</h2>
  </div>
  <div class="about-links">
    <a
      href={GITHUB_BUG_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="about-link"
      title="Report a bug on GitHub"
    >
      <BugIcon class="about-link-icon" size={16} />
      <span>Report a Bug</span>
      <ExternalLinkIcon class="about-link-external" size={12} />
    </a>

    <a
      href={GITHUB_FEATURE_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="about-link"
      title="Suggest a feature on GitHub"
    >
      <LightbulbIcon class="about-link-icon" size={16} />
      <span>Suggest a Feature</span>
      <ExternalLinkIcon class="about-link-external" size={12} />
    </a>

    <a
      href={GITHUB_RELEASES_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="about-link"
      title="View release notes on GitHub"
    >
      <GithubIcon class="about-link-icon" size={16} />
      <span>Release Notes on GitHub</span>
      <ExternalLinkIcon class="about-link-external" size={12} />
    </a>
  </div>
</section>

<!-- Diagnostics & Export -->
<DiagnosticsSection />

<style>
.subview-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.back-nav-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: none;
  padding: 4px 0;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  align-self: flex-start;
  transition: color var(--transition-fast);
  font-family: inherit;
}

.back-nav-btn:hover {
  color: var(--text-main);
}

.back-nav-btn:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}

.back-nav-btn :global(.back-icon) {
  flex-shrink: 0;
  transition: transform var(--transition-smooth);
}

.back-nav-btn:hover :global(.back-icon) {
  transform: translateX(-2px);
}

.subview-title-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.subview-title {
  font-size: var(--text-xl);
  font-weight: 600;
  color: var(--text-main);
  letter-spacing: -0.15px;
  line-height: 1.3;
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
  align-items: flex-start;
  gap: 12px;
}

.faq-item :global(.faq-icon) {
  width: 16px;
  height: 16px;
  color: var(--text-muted);
  flex-shrink: 0;
  margin-top: 2px;
}

.faq-marker {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-muted);
  flex-shrink: 0;
  line-height: 1;
  margin-top: 3px;
  user-select: none;
}

.faq-content {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
}

.faq-question {
  font-size: var(--text-md);
  font-weight: 500;
  color: var(--text-main);
  line-height: 1.35;
}

.faq-answer {
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.45;
  text-wrap: pretty;
}

.faq-answer em {
  font-style: normal;
  color: var(--text-light);
}

.about-links {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.about-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text-light);
  text-decoration: none;
  font-size: var(--text-sm);
  font-weight: 500;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  transition: color var(--transition-fast), background-color var(--transition-fast);
  align-self: flex-start;
}

.about-link:hover {
  color: var(--text-main);
  background-color: var(--card-hover-bg);
}

.about-link:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
  color: var(--text-main);
}

.about-link :global(.about-link-icon) {
  flex-shrink: 0;
  color: currentColor;
}

.about-link :global(.about-link-external) {
  flex-shrink: 0;
  color: var(--text-muted);
  opacity: 0.7;
}

@media (max-width: 600px) {
  .subview-title {
    font-size: var(--text-lg);
    letter-spacing: -0.1px;
  }

  .subview-subtitle {
    font-size: var(--text-xs);
  }
}
</style>
