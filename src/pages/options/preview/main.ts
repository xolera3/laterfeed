import { mount } from 'svelte';
import { applyPreviewQuery } from './scenario';
import App from '../App.svelte';
import { PlusPreviewStore } from '../plus/preview.svelte';
import { initializeOptionsLayout } from '../layout';
import { logger } from '../../../shared/logger';

const target = document.getElementById('app');
if (!target) throw new Error('Plus preview mount target #app not found');

const params = new URLSearchParams(window.location.search);
const surface = params.get('surface') === 'popup' ? 'popup' : 'full';
applyPreviewQuery(params);
const preview = new PlusPreviewStore();
void initializeOptionsLayout(surface)
  .then(() => mount(App, { target, props: { settingsStore: preview, plusFlow: preview, surface } }))
  .catch(error => logger.error('Failed to initialize UI preview', error));
