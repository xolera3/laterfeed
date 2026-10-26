import { mount } from 'svelte';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('[WL] Options mount target #app not found');

// The action popup shares its document with the full-size options tab.
if (chrome.extension.getViews({ type: 'popup' }).includes(window)) {
  document.documentElement.classList.add('is-popup');
}

mount(App, { target });
