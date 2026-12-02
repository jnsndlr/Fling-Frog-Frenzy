import { defineConfig } from 'vite';

// Relative base so the build runs from any folder or subpath (and offline from disk via a static server).
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1200 },
  server: { port: 5173 },
});
