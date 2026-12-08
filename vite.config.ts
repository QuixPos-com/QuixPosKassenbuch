import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ isPreview, mode }) => {
  const useHttps = (isPreview && mode !== 'http') || mode === 'https';

  return {
    base: './',
    plugins: [react(), ...(useHttps ? [basicSsl()] : [])],
    optimizeDeps: {
      exclude: ['@sqlite.org/sqlite-wasm'],
    },
    worker: {
      format: 'es',
    },
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      watch: {
        ignored: ['**/src-tauri/**'],
      },
    },
    preview: {
      port: 4173,
    },
  };
});
