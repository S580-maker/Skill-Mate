import { createRequire } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);
const { listReactPages } = require('./scripts/react-pages.cjs') as { listReactPages: () => string[] };
const root = import.meta.dirname;
// Express serves the API and runtime config; set API_ORIGIN when it runs elsewhere.
const express = process.env.API_ORIGIN || 'http://localhost:3000';

// Only pages with a /src/ module entry build here; scripts/build.cjs owns the rest.
// In dev, Vite serves every page and proxies server routes to Express (npm run dev).
export default defineConfig({
  root,
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: 'dist/.vite-out',
    emptyOutDir: true,
    assetsDir: 'react-assets',
    rollupOptions: {
      input: Object.fromEntries(listReactPages().map(page => [page.replace(/\.html$/, ''), path.join(root, page)])),
    },
  },
  server: {
    proxy: {
      '/api': express,
      '/supabase-config.js': express,
      '/admin.html': express,
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    passWithNoTests: true,
  },
});
