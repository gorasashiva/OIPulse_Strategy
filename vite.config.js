import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    open: true,
    proxy: {
      '/api': `http://localhost:${process.env.PORT || 8787}`,
      '/ws': { target: `ws://localhost:${process.env.PORT || 8787}`, ws: true },
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1000 },
});
