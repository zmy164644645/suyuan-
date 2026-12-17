import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/*
 * 从 frontend/ 目录直接 `npm run dev` 时加载这份配置。
 * 必须与项目根目录的 vite.config.js 保持同一套 React 插件 + 网关代理，
 * 否则会退回 Vue 插件导致 JSX 编成 React.createElement 却没有 React 引入（白屏），
 * 并且 /api 会代理到错误的端口。
 * 网关地址优先读 GATEWAY_URL，其次 config/network.json，默认 8080。
 */
function gatewayTarget() {
  if (process.env.GATEWAY_URL) return process.env.GATEWAY_URL.replace(/\/+$/, '');
  try {
    const network = JSON.parse(readFileSync(new URL('../config/network.json', import.meta.url), 'utf8'));
    const host = network.gateway?.host ?? '127.0.0.1';
    const port = network.gateway?.port ?? 8080;
    return `http://${host}:${port}`;
  } catch {
    return 'http://127.0.0.1:8080';
  }
}

const target = gatewayTarget();

export default defineConfig({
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
});