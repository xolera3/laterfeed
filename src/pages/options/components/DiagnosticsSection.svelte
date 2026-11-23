<script lang="ts">
  import { onMount } from 'svelte';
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
    try { capture = await controls.control(action); availability = 'ready'; }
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

  <div class="setting-item vertical-mobile">
    <div class="setting-info">
      <span class="setting-title">Support Diagnostics</span>
      <span class="description">Download a snapshot of settings, recent errors, and any saved support recording. Keep a YouTube tab open to export.</span>
    </div>
    <div class="setting-control setting-actions">
      <button id="export-diagnostics-btn" class="btn btn-secondary" title="Download diagnostics as JSON" onclick={() => exportDiagnostics(store.showToast, controls.generate)}>
        <DownloadIcon class="btn-icon" />
        Download JSON
      </button>
      <button id="copy-diagnostics-btn" class="btn btn-secondary" title="Copy diagnostics JSON to clipboard" onclick={() => copyDiagnostics(store.showToast, controls.generate)}>
        <CopyIcon class="btn-icon" />
        Copy JSON
      </button>
    </div>
  </div>
  <div class="recording">
    <div class="recording-heading">
      <span class="setting-title">Detailed support recording</span>
      <span class:active={capture?.status === 'recording'} class="recording-status" role="status">
        {availability === 'loading' ? 'Checking…' : availability === 'unavailable' ? 'Unavailable' : capture?.status === 'recording' ? 'Recording' : 'Stopped'}
      </span>
    </div>
    <p class="description">Start, reproduce the issue, then stop and download JSON.</p>
    <div class="recording-actions">
      <button class="btn btn-secondary" disabled={availability === 'loading'} aria-disabled={pending} onclick={() => control(capture?.status === 'recording' ? 'stop' : 'start')}>
        {pending ? 'Updating…' : capture?.status === 'recording' ? 'Stop recording' : 'Start recording'}
      </button>
      <button class="btn btn-secondary" disabled={availability === 'loading' || !capture} aria-disabled={pending} onclick={() => control('clear')}>Clear recording</button>
      {#if error}<button class="btn btn-secondary" disabled={pending} onclick={() => refresh()}>Retry status</button>{/if}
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
  .recording { padding-top: 14px; border-top: 1px solid var(--border-color); }
  .recording-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .recording-heading .setting-title { font-size: var(--text-md); font-weight: 500; }
  .description { font-size: var(--text-sm); line-height: 1.4; color: var(--text-muted); text-wrap: pretty; }
  .recording-status { font-size: var(--text-xs); color: var(--text-muted); }
  .recording-status.active { color: var(--accent-blue); font-weight: 600; }
  .recording-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
  .recording-actions .btn { flex: 1 1 auto; }
  .recording p { margin: 8px 0; }
  .plus-details { color: var(--text-muted); font-size: var(--text-xs); line-height: 1.6; }
  .plus-details summary { width: fit-content; padding: 4px 0; cursor: pointer; }
  .plus-details summary:hover { color: var(--text-main); }
  .plus-details p { margin: 8px 0; }
  .plus-details code { white-space: nowrap; }
  .recording-error { color: var(--error-color); font-size: 12px; }
  code { white-space: nowrap; }
</style>
