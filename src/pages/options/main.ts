import { mount } from 'svelte';
import App from './App.svelte';
import { initializeOptionsLayout } from './layout';
import { logger } from '../../shared/logger';

async function start() {
  const target = document.getElementById('app');
  if (!target) throw new Error('[WL] Options mount target #app not found');
  await initializeOptionsLayout();
  mount(App, { target });
}

void start().catch(error => logger.error('Failed to initialize options UI', error));
