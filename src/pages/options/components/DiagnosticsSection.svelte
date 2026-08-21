<script lang="ts">
  import type { SettingsStore } from '../stores/settings.svelte';
  import { exportDiagnostics, copyDiagnostics } from '../diagnostics';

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
        <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>
        Download JSON
      </button>
      <button id="copy-diagnostics-btn" class="btn btn-secondary" title="Copy diagnostics JSON to clipboard" onclick={() => copyDiagnostics(store.showToast)}>
        <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
        Copy JSON
      </button>
    </div>
  </div>
</section>
