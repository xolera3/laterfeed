<script lang="ts">
  import {
    GITHUB_BUG_URL,
    GITHUB_FEATURE_URL,
    GITHUB_RELEASES_URL,
  } from '../constants';
  import VideoCardIcon from '../icons/VideoCardIcon.svelte';
  import ListIcon from '../icons/ListIcon.svelte';
  import BugIcon from '../icons/BugIcon.svelte';
  import GithubIcon from '../icons/GithubIcon.svelte';
  import ExternalLinkIcon from '../icons/ExternalLinkIcon.svelte';
</script>

<!-- How It Works -->
<section class="settings-group">
  <div class="group-header"><h2>How It Works</h2></div>
  <p class="about-prose">
    Watch Later Feed replaces YouTube's algorithmic homepage recommendations
    with videos from your own Watch Later playlist. It works by intercepting
    YouTube's internal data responses before they render — so you see your
    queue, not the algorithm's picks.
  </p>
  <p class="about-prose">
    A background sync periodically fetches your playlist and caches it locally.
    When you open YouTube, the cached videos are injected directly into the feed
    — no page reload needed.
  </p>
</section>

<!-- Good to Know -->
<section class="settings-group">
  <div class="group-header"><h2>Good to Know</h2></div>
  <div class="about-items">
    <div class="about-item">
      <VideoCardIcon class="about-item-icon" />
      <div>
        <strong>Thumbnail Hover Previews</strong>
        <p>Animated hover playback is disabled on injected cards due to YouTube API restrictions.</p>
      </div>
    </div>
    <div class="about-item">
      <ListIcon class="about-item-icon" />
      <div>
        <strong>Playlist Sorting</strong>
        <p>Videos are fetched using the sort order currently active on your YouTube Watch Later playlist.</p>
      </div>
    </div>
  </div>
</section>

<!-- Feedback -->
<section class="settings-group">
  <div class="group-header"><h2>Feedback</h2></div>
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
      <span class="about-link-emoji" aria-hidden="true">💡</span>
      <span>Suggest a Feature</span>
      <ExternalLinkIcon class="about-link-external" size={12} />
    </a>
  </div>
</section>

<!-- What's New -->
<section class="settings-group">
  <div class="group-header"><h2>What's New</h2></div>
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
</section>

<style>
.about-prose {
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.55;
  text-wrap: pretty;
  margin-top: -2px;
}

.about-prose + .about-prose {
  margin-top: -4px;
}

.about-items {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.about-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.about-item :global(.about-item-icon) {
  width: 16px;
  height: 16px;
  color: var(--text-muted);
  flex-shrink: 0;
  margin-top: 2px;
}

.about-item strong {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--text-main);
  display: block;
  margin-bottom: 2px;
}

.about-item p {
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.4;
  text-wrap: pretty;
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

.about-link-emoji {
  font-size: 15px;
  line-height: 1;
  flex-shrink: 0;
}
</style>
