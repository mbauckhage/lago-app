import { defineConfig } from 'vite';
import app from './vite.config.js';
import { raceDemo } from './scripts/race-demo.js';

export default defineConfig({
  ...app,
  plugins: [...app.plugins, raceDemo()],
  // Never proxy from the fixture app to a running Lago API.
  server: { host: '127.0.0.1', port: 5185, strictPort: true }
});
