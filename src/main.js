import { createApp } from 'vue';
import './install.js';
import App from './App.vue';
import './style.css';

createApp(App).mount('#app');

document.addEventListener('click', event => {
  if (!event.isTrusted || event.pointerType !== 'touch') return;
  const button = event.target.closest('button, [role="button"], input[type="button"], input[type="submit"]');
  if (button && !button.closest(':disabled, [aria-disabled="true"]')) navigator.vibrate?.(8);
}, { capture: true });
