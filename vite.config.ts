import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' keeps the build relocatable: GitHub Pages sub-path, the bundled team server, or any static host.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1500, target: 'es2022' },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as any);
