/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// Configuration Vite : sortie dans dist/ avec chemins relatifs (requis par Tauri).
export default defineConfig({
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
  },
});
