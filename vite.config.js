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

// Promo totals only. Columns follow the race table: attendance, hosting, driving, no-shows.
export const promoScores = {
  5: [5, 0, 0, 0],
  12: [10, 0, 2, 0],
  13: [5, 6, 2, 0],
  18: [10, 6, 2, 0],
  20: [10, 6, 4, 0],
  30: [20, 12, 2, -4],
  40: [30, 6, 4, 0],
  50: [30, 18, 6, -4],
  60: [40, 12, 8, 0],
  70: [50, 18, 6, -4],
  75: [45, 24, 6, 0],
  80: [50, 24, 6, 0],
  90: [60, 24, 10, -4],
  100: [60, 30, 10, 0],
  110: [70, 36, 12, -8],
  120: [80, 30, 14, -4]
};

export default defineConfig(({ mode }) => ({
  define: {
    'globalThis.__LAGO_RACE_PREVIEW__': JSON.stringify(process.env.RAILWAY_ENVIRONMENT_NAME === 'test'
      ? { host: 'test.lagonostre.ch', ordinal: 46, utcHour: 16, scores: promoScores } : null)
  },
  plugins: [vue(), tailwindcss(), mode === 'race-demo' && raceDemo(), process.env.RAILWAY_ENVIRONMENT_NAME === 'test' && testAppIcons],
  optimizeDeps: { include: ['@mapbox/vector-tile','pbf'] },
  server: { proxy: mode === 'race-demo' ? {} : { '/api': 'http://127.0.0.1:3000', '/calendar': 'http://127.0.0.1:3000' } }
}));
