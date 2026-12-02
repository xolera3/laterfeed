<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { getSettingsContext } from '../stores/settings.svelte';
  import { exportDiagnostics, copyDiagnostics } from '../diagnostics';
  import { diagnosticsControls, type DiagnosticsControls } from '../diagnosticsControls';
  import { SUPPORT_LOG_LIMIT, type SupportCapture } from '../../../shared/supportDiagnostics';
  import DownloadIcon from '../icons/DownloadIcon.svelte';
  import CopyIcon from '../icons/CopyIcon.svelte';

  const store = getSettingsContext();
  const { controls = diagnosticsControls }: { controls?: DiagnosticsControls } = $props();
  let capture = $state<SupportCapture | null>(null);
  let availability = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let pending = $state(false);
  let error = $state('');
  let revision = 0;
  let disposed = false;
  let toggleButton = $state<HTMLButtonElement>();

  const isRecording = $derived(capture?.status === 'recording');
  const isSaved = $derived(capture?.status === 'stopped');
  const statusText = $derived.by(() => {
    if (availability === 'loading') return 'Checking…';
    if (availability === 'unavailable') return 'Unavailable';
    if (isRecording) return 'Recording';
    if (isSaved) return 'Saved';
    return 'Off';
  });
  const recordingHint = $derived.by(() => {
    if (isRecording) return 'Reproduce the issue on YouTube, then stop recording.';
    if (isSaved) return 'Saved locally and included in your next JSON export.';
    return 'Need deeper logs? Record while reproducing the bug, then export above.';
  });

  async function refresh() {
    const current = ++revision;
    try {
      const next = await controls.read();
      if (!disposed && current === revision) { capture = next; error = ''; availability = 'ready'; }
    } catch {
      if (!disposed && current === revision) { error = 'Recording status is unavailable. Try again.'; availability = 'unavailable'; }
    }
  }
  async function control(action: 'start' | 'stop' | 'clear') {
    if (pending || availability === 'loading') return;
    pending = true;
    error = '';
    ++revision;
    try {
      capture = await controls.control(action);
      availability = 'ready';
      if (action === 'clear') {
        await tick();
        if (document.activeElement === document.body) {
          toggleButton?.focus({ preventScroll: true });
        }
      }
    }
    catch { error = 'Recording could not be updated. Try again.'; }
    finally { pending = false; }
  }
  onMount(() => {
    const unsubscribe = controls.subscribe(() => { void refresh(); });
    void refresh();
    return () => { disposed = true; ++revision; unsubscribe(); };
  });
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Diagnostics & Export</h2>
  </div>

  <p class="section-intro">
    Download a JSON snapshot of settings, recent errors, and any saved recording. Keep a YouTube tab open to export.
  </p>

  <div class="export-actions">
    <button
      id="export-diagnostics-btn"
      type="button"
      class="btn btn-secondary"
      title="Download diagnostics as JSON"
      onclick={() => exportDiagnostics(store.showToast, controls.generate)}
    >
      <DownloadIcon class="btn-icon" />
      Download JSON
    </button>
    <button
      id="copy-diagnostics-btn"
      type="button"
      class="btn btn-secondary"
      title="Copy diagnostics JSON to clipboard"
      onclick={() => copyDiagnostics(store.showToast, controls.generate)}
    >
      <CopyIcon class="btn-icon" />
      Copy JSON
    </button>
  </div>

  <div class="recording" class:is-active={isRecording}>
    <div class="recording-heading">
      <span class="recording-title">Detailed support recording</span>
      <span
        class="recording-status"
        class:active={isRecording}
        class:saved={isSaved}
        role="status"
      >
        {#if isRecording}
          <span class="recording-dot" aria-hidden="true"></span>
        {/if}
        {statusText}
      </span>
    </div>
    <p class="recording-desc">{recordingHint}</p>
    <div class="recording-actions">
      <button
        bind:this={toggleButton}
        type="button"
        class="btn btn-secondary btn-compact"
        disabled={availability === 'loading'}
        aria-disabled={pending}
        onclick={() => control(isRecording ? 'stop' : 'start')}
      >
        {pending ? 'Updating…' : isRecording ? 'Stop recording' : 'Start recording'}
      </button>
      {#if capture}
        <button
          type="button"
          class="recording-text-btn"
          disabled={availability === 'loading'}
          aria-disabled={pending}
          onclick={() => control('clear')}
        >
          Clear recording
        </button>
      {/if}
      {#if error}
        <button
          type="button"
          class="recording-text-btn"
          disabled={pending}
          onclick={() => refresh()}
        >
          Retry status
        </button>
      {/if}
    </div>
    <details class="plus-details">
      <summary>Recording details</summary>
      <p>Keeps the latest {SUPPORT_LOG_LIMIT} entries across browser restarts. Starting replaces the previous recording; recent errors are stored separately.</p>
      {#if capture}<p>Started {new Date(capture.startedAt).toLocaleString()}{capture.status === 'stopped' ? ` · Stopped ${new Date(capture.stoppedAt).toLocaleString()}` : ''}</p>{/if}
      <p>Saved locally. Logs may include context; review JSON before sharing.</p>
      <p>Console: <code>[WL</code> for all logs · <code>[WL:Bridge]</code> for Bridge only.</p>
    </details>
    {#if error}<p class="recording-error" role="alert">{error}</p>{/if}
  </div>
</section>

<style>
  .export-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .export-actions .btn {
    flex: 1 1 140px;
    justify-content: center;
  }

  .recording {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 2px;
    padding-top: 16px;
    border-top: 1px solid var(--border-color);
    transition: border-color var(--transition-fast);
  }

  .recording.is-active {
    border-top-color: rgba(var(--accent-blue-rgb), 0.5);
  }

  .recording-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .recording-title {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-light);
    line-height: 1.3;
  }

  .recording-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .recording-status.active {
    color: var(--accent-blue-hover);
    font-weight: 600;
  }

  .recording-status.saved {
    color: var(--success-color);
  }

  .recording-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: currentColor;
    animation: recording-pulse 1.5s ease-in-out infinite;
  }

  @keyframes recording-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.35; }
  }

  @media (prefers-reduced-motion: reduce) {
    .recording-dot {
      animation: none;
    }
  }

  .recording-desc {
    margin: 0;
    font-size: var(--text-xs);
    line-height: 1.45;
    color: var(--text-muted);
    text-wrap: pretty;
  }

  .recording-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-top: 2px;
  }

  .btn-compact {
    padding: 6px 12px;
    font-size: var(--text-xs);
  }

  .recording-text-btn {
    background: transparent;
    border: none;
    padding: 6px 4px;
    font: inherit;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-muted);
    cursor: pointer;
    border-radius: var(--radius-sm);
    transition: color var(--transition-fast);
  }

  .recording-text-btn:hover:not(:disabled) {
    color: var(--text-main);
  }

  .recording-text-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .recording-text-btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 2px;
  }

  .plus-details {
    color: var(--text-muted);
    font-size: var(--text-xs);
    line-height: 1.55;
  }

  .plus-details summary {
    width: fit-content;
    padding: 2px 0;
    cursor: pointer;
  }

  .plus-details summary:hover {
    color: var(--text-main);
  }

  .plus-details summary:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 2px;
    border-radius: var(--radius-sm);
  }

  .plus-details p {
    margin: 6px 0 0;
  }

  .plus-details code {
    white-space: nowrap;
  }

  .recording-error {
    margin: 0;
    color: var(--error-color);
    font-size: var(--text-xs);
  }

  :global(:where(html.is-compact)) .export-actions .btn {
    padding: 8px 12px;
    font-size: var(--text-xs);
  }

  :global(:where(html.is-compact)) .recording {
    margin-top: 4px;
    padding-top: 14px;
  }
</style>
