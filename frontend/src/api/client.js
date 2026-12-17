/**
 * 网关接口封装
 * ------------------------------------------------------------------
 * 前后端"互通"的三种姿势，这里全部自动适配，不用改代码：
 *   1. 网关托管前端（frontend/dist）：同源相对路径
 *   2. 前端单独起 Vite（npm run dev:front，5173 带 /api 代理）：同源相对路径
 *   3. 前端只做静态托管：自动跨域请求 http://127.0.0.1:8080
 *
 * 探测方式：依次请求候选地址的 /api/health，第一个通的就锁定下来并缓存。
 * 也可在页面里提前声明 window.__API_BASE__，或在 URL 上加 ?api=http://ip:port
 */

const DEFAULT_API_PORT = 8080;
const PROBE_TIMEOUT_MS = 1500;

const trimSlash = (value) => String(value ?? '').replace(/\/+$/, '');

function explicitBase() {
  if (typeof window === 'undefined') return '';
  const fromWindow = trimSlash(window.__API_BASE__);
  if (fromWindow) return fromWindow;
  return trimSlash(new URLSearchParams(window.location.search).get('api'));
}

function candidateBases() {
  if (typeof window === 'undefined') return [''];
  const list = [];
  const explicit = explicitBase();
  if (explicit) list.push(explicit);

  // 同源：由网关托管，或 Vite dev 起了代理
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') list.push('');

  // 跨域兜底：默认网关端口
  const host = window.location.hostname || '127.0.0.1';
  if (host) list.push(`http://${host}:${DEFAULT_API_PORT}`);
  if (host !== '127.0.0.1') list.push(`http://127.0.0.1:${DEFAULT_API_PORT}`);

  return [...new Set(list)];
}

async function probeBase(base) {
  try {
    const response = await fetch(`${base}/api/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    return data?.ok === true;
  } catch {
    return false;
  }
}

let resolved = null;
let resolving = null;

/** 返回已确认可用的 API 前缀（'' 表示同源）。首次调用会探测一次，结果缓存。 */
export async function resolveApiBase() {
  if (resolved !== null) return resolved;
  if (resolving) return resolving;

  resolving = (async () => {
    const candidates = candidateBases();
    for (const base of candidates) {
      if (await probeBase(base)) {
        resolved = base;
        if (typeof window !== 'undefined') {
          window.__API_BASE_RESOLVED__ = base;
          window.dispatchEvent(new CustomEvent('api:ready', { detail: { base } }));
        }
        return base;
      }
    }
    // 全部失败时保留同源地址，让报错指向真正的问题
    resolved = candidates.find((base) => base === '') ?? candidates[0] ?? '';
    if (typeof window !== 'undefined') window.__API_BASE_RESOLVED__ = resolved;
    return resolved;
  })();

  return resolving;
}

/** 网关地址的可读形式，供状态栏显示 */
export async function apiBaseLabel() {
  const base = await resolveApiBase();
  if (base) return base.replace(/^https?:\/\//, '');
  if (typeof window === 'undefined') return `127.0.0.1:${DEFAULT_API_PORT}`;
  return window.location.host || `127.0.0.1:${DEFAULT_API_PORT}`;
}

async function request(path, options = {}) {
  const base = await resolveApiBase();
  let response;
  try {
    response = await fetch(`${base}${path}`, { cache: 'no-store', ...options });
  } catch (error) {
    const hint = base ? `网关 ${base} 无响应` : '网关无响应';
    throw new Error(`${hint}：${error.message}。请确认后端已启动（npm start）。`);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(data?.error ?? `请求失败 HTTP ${response.status}`);
  }
  return data;
}

const qs = (params) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

export const api = {
  base: () => resolveApiBase(),
  baseLabel: () => apiBaseLabel(),
  health: () => request('/api/health'),

  network: () => request('/api/network'),
  assets: () => request('/api/assets'),
  asset: (assetId) => request(`/api/asset/${encodeURIComponent(assetId)}`),
  evidence: (hash) => request(`/api/evidence/${hash}`),
  blocks: (params = {}) => request(`/api/blocks?${qs(params)}`),
  block: (height, nodeId) => request(`/api/block/${height}?${qs({ nodeId })}`),
  audit: () => request('/api/audit'),
  members: () => request('/api/members'),
  tx: (payload) =>
    request('/api/tx', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  tamper: (payload) =>
    request('/api/tamper', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  restore: (payload) =>
    request('/api/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  raw: async (url) => {
    const base = await resolveApiBase();
    const response = await fetch(`${base}${url}`);
    if (!response.ok) throw new Error(`资源读取失败 HTTP ${response.status}`);
    return response.arrayBuffer();
  },

  /* ---------- 数据仓库（MySQL 读模型） ---------- */
  dbStatus: () => request('/api/db/status'),
  dbOverview: () => request('/api/db/overview'),
  dbAssets: (params = {}) => request(`/api/db/assets?${qs(params)}`),
  dbAsset: (assetId) => request(`/api/db/asset/${encodeURIComponent(assetId)}`),
  dbBlocks: (params = {}) => request(`/api/db/blocks?${qs(params)}`),
  dbQueries: () => request('/api/db/queries'),
  dbQuery: (name, params = {}) => request(`/api/db/query?${qs({ name, ...params })}`),
  dbSync: () => request('/api/db/sync', { method: 'POST' }),
  dbRebuild: () => request('/api/db/rebuild', { method: 'POST' }),
};

/** 浏览器端计算 SHA-256（与链上 Node crypto 结果一致） */
export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
