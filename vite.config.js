/**
 * Vite 配置：构建/开发 frontend/ 目录下的 React 应用
 * ---------------------------------------------------------------
 * - 开发：npm run dev:front（5173），/api 与 /samples 反代到网关（默认 8080）
 * - 构建：npm run build:front，产物在 frontend/dist，由网关直接托管
 * 网关地址优先从 config/network.json 读取，也可用 GATEWAY_URL 覆盖。
 */

import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function gatewayTarget() {
  if (process.env.GATEWAY_URL) return process.env.GATEWAY_URL.replace(/\/+$/, '');
  try {
    const network = JSON.parse(readFileSync(new URL('./config/network.json', import.meta.url), 'utf8'));
    const host = network.gateway?.host ?? '127.0.0.1';
    const port = network.gateway?.port ?? 8080;
    return `http://${host}:${port}`;
  } catch {
    return 'http://127.0.0.1:8080';
  }
}

const target = gatewayTarget();

export default defineConfig({
  root: 'frontend',
  publicDir: false,
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.DEV_PORT) || 5173,
    strictPort: true,
    proxy: {
      '/api': { target, changeOrigin: false },
      '/samples': { target, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
