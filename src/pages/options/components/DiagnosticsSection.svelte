<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { exportDiagnostics, copyDiagnostics } from '../diagnostics';
  import DownloadIcon from '../icons/DownloadIcon.svelte';
  import CopyIcon from '../icons/CopyIcon.svelte';

  const { store }: { store: SettingsStore } = $props();
</script>

<section class="settings-group">
  <div class="group-header">
    <h2>Diagnostics & Export</h2>
  </div>

  <div class="setting-item vertical-mobile">
    <div class="setting-info">
      <span class="setting-title">Support Diagnostics</span>
      <span class="description">Download or copy a JSON file with logs, settings, and active experiments to help debug issues</span>
    </div>
    <div class="setting-control diagnostics-actions">
      <button id="export-diagnostics-btn" class="btn btn-secondary" title="Download diagnostics as JSON" onclick={() => exportDiagnostics(store.showToast)}>
        <DownloadIcon class="btn-icon" />
        Download JSON
      </button>
      <button id="copy-diagnostics-btn" class="btn btn-secondary" title="Copy diagnostics JSON to clipboard" onclick={() => copyDiagnostics(store.showToast)}>
        <CopyIcon class="btn-icon" />
        Copy JSON
      </button>
    </div>
  </div>
</section>
