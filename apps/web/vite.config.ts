import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false } },
  },
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: an app update re-downloads only the app code, not three.js / React.
        manualChunks(id) {
          // Vite's dynamic-import helper is needed by the entry: keep it out of the 3D chunks.
          if (id.includes('vite/preload-helper') || id.includes('modulepreload-polyfill')) return 'vendor-react';
          if (!id.includes('node_modules')) return undefined;
          if (/[\/](three|three-stdlib|three-mesh-bvh|camera-controls|troika-[^\/]+|@monogrid)[\/]/.test(id)) return 'vendor-three';
          if (/[\/](@react-three|postprocessing|n8ao|maath)[\/]/.test(id)) return 'vendor-r3f';
          if (/[\/](react|react-dom|scheduler|react-router|react-router-dom|@tanstack|zustand|use-sync-external-store)[\/]/.test(id)) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
});
