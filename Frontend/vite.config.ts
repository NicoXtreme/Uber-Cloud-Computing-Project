import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => {
        const n = String(i + 1).padStart(2, '0');
        return [
          `/api/svc-${n}`,
          {
            target: `http://127.0.0.1:${3000 + (i + 1)}`,
            changeOrigin: true,
            rewrite: (requestPath: string) => requestPath.replace(`/api/svc-${n}`, ''),
          },
        ];
      }),
    ),
  },
});
