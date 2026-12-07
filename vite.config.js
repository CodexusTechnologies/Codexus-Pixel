import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

export default defineConfig({
  // Relative paths let the same build run on the web, inside the desktop shell and inside mobile apps.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: 'dist', target: 'es2020', chunkSizeWarningLimit: 1200 },
  server: { host: true, port: 5173 },
});
