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
      .replace('/manifest.webmanifest', '/manifest-test.webmanifest');
  }
};

export default defineConfig(({ mode }) => ({
  define: {
    'globalThis.__LAGO_RACE_PREVIEW__': JSON.stringify(process.env.RAILWAY_ENVIRONMENT_NAME === 'test'
      ? { host: 'test.lagonostre.ch', ordinal: 46, utcHour: 16 } : null)
  },
  plugins: [vue(), tailwindcss(), mode === 'race-demo' && raceDemo(), process.env.RAILWAY_ENVIRONMENT_NAME === 'test' && testAppIcons],
  optimizeDeps: { include: ['@mapbox/vector-tile','pbf'] },
  server: { proxy: mode === 'race-demo' ? {} : { '/api': 'http://127.0.0.1:3000', '/calendar': 'http://127.0.0.1:3000' } }
}));
