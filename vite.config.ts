import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    // The CSP allows fonts and scripts only from our own origin, never as data: URLs.
    assetsInlineLimit: 0,
  },
  server: {
    // The object form keeps the browser's Host header, which the server compares with Origin.
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT || 3000}` } },
  },
});
