import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: { include: ['pdfjs-dist'] },
  server: {
    strictPort: true,
    fs: {
      deny: [
        '**/.env*',
        '**/.git/**',
        '**/local-data/**',
        '**/*.sqlite*',
        '**/*.{pem,key,pdf,docx}',
      ],
    },
    proxy: {
      // The Chrome event stream and every subsequent POST must share the browser's origin.
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
});
