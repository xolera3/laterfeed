import { mount } from 'svelte';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('[WL] Options mount target #app not found');

mount(App, { target });
