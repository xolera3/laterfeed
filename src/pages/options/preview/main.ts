import { mount } from 'svelte';
import App from '../App.svelte';
import { PlusPreviewStore } from '../plus/preview.svelte';
import { initializeOptionsLayout } from '../layout';
import { logger } from '../../../shared/logger';

const target = document.getElementById('app');
if (!target) throw new Error('Plus preview mount target #app not found');

const preview = new PlusPreviewStore();
const params = new URLSearchParams(window.location.search);
const surface = params.get('surface') === 'popup' ? 'popup' : 'full';
target.dataset.plusIcon = params.get('icon') === 'diamond' ? 'diamond' : 'sparkles';
const edit = params.get('edit');
target.dataset.playlistEdit = edit === 'corner' || edit === 'inline' ? edit : 'combined';
void initializeOptionsLayout(surface)
  .then(() => mount(App, { target, props: { settingsStore: preview, plusPreview: preview, surface } }))
  .catch(error => logger.error('Failed to initialize UI preview', error));
