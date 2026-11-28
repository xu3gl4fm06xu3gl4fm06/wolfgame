import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// 前端 Socket.IO 使用相對路徑 io()，開發模式由 proxy 轉發，生產模式同源。
// 不得在此寫死任何後端 host / IP。
export default defineConfig(({ command }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy:
      command === 'serve'
        ? {
            '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
            '/socket.io': { target: 'http://127.0.0.1:3000', ws: true, changeOrigin: false },
          }
        : undefined,
  },
}));
