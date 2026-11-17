import { mount } from 'svelte';
import App from './App.svelte';
import { initializeOptionsLayout } from './layout';
import { logger } from '../../shared/logger';
import { initSupportLogging } from '../../shared/supportLogging';

initSupportLogging('options');

async function start() {
  const target = document.getElementById('app');
  if (!target) throw new Error('[WL] Options mount target #app not found');
  await initializeOptionsLayout();
  const surface = document.documentElement.classList.contains('is-popup') ? 'popup' : 'full';
  mount(App, { target, props: { surface } });
}

void start().catch(error => logger.error('Failed to initialize options UI', error));
