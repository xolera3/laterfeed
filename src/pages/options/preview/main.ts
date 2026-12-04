import { mount } from 'svelte';
import { applyPreviewQuery } from './scenario';
import App from '../App.svelte';
import { PlusPreviewStore } from '../plus/preview.svelte';
import { initializeOptionsLayout } from '../layout';
import { logger } from '../../../shared/logger';
import { createPreviewDiagnostics } from './diagnostics';
import type { AnnouncementControls } from '../announcementControls';

const target = document.getElementById('app');
if (!target) throw new Error('Plus preview mount target #app not found');

const params = new URLSearchParams(window.location.search);
const surface = params.get('surface') === 'popup' ? 'popup' : 'full';
applyPreviewQuery(params);
const preview = new PlusPreviewStore();
const diagnostics = createPreviewDiagnostics(params.get('diagnostics'));
const announcementScenario = params.get('announcement');
const announcements: AnnouncementControls | undefined = announcementScenario === 'incident' || announcementScenario === 'onboarding'
  ? {
    async load() {
      return {
        id: 'preview-incident',
        title: 'Watch Later sync may fail',
        body: 'We’re investigating intermittent YouTube sync failures. Some videos may take longer to appear in your feed.',
      };
    },
    async dismiss() { /* The fixture starts fresh on each preview load. */ },
  }
  : undefined;
if (announcementScenario === 'onboarding') preview.accountNotice = 'visit-needed';
void initializeOptionsLayout(surface)
  .then(() => mount(App, { target, props: { settingsStore: preview, plusFlow: preview, diagnostics, announcements, surface } }))
  .catch(error => logger.error('Failed to initialize UI preview', error));
