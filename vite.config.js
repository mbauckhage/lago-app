import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { raceDemo } from './scripts/race-demo.js';

const testAppIcons = {
  name: 'lago-test-app-icons',
  transformIndexHtml(html) {
    return html
      .replace('/lago-favicon.png', '/lago-test-favicon.png')
      .replace('/lago-apple-touch.png', '/lago-test-apple-touch.png')
      .replace('/manifest.webmanifest', '/manifest-test.webmanifest')
      .replace('name="apple-mobile-web-app-title" content="Lago"', 'name="apple-mobile-web-app-title" content="Lago Test"')
      .replace('<title>Lago</title>', '<title>Lago Test</title>');
  }
};

export default defineConfig(({ mode }) => ({
  plugins: [vue(), tailwindcss(), mode === 'race-demo' && raceDemo(), process.env.RAILWAY_ENVIRONMENT_NAME === 'test' && testAppIcons],
  optimizeDeps: { include: ['@mapbox/vector-tile','pbf'] },
  server: { proxy: mode === 'race-demo' ? {} : { '/api': 'http://127.0.0.1:3000', '/calendar': 'http://127.0.0.1:3000' } }
}));
