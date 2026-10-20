import { mount } from 'svelte';
import PreviewShell from './PreviewShell.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Preview studio mount target #app not found');
mount(PreviewShell, { target });
