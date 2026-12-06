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
      '/api': 'http://127.0.0.1:8787',
    },
  },
});
