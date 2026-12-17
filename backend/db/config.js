/**
 * 数据库配置
 * ------------------------------------------------------------------
 * 优先级：环境变量 > config/database.json > 内置默认值
 *
 * 用环境变量覆盖密码，可以避免把口令写进仓库：
 *   set DB_PASSWORD=你的密码 && npm start
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const DB_CONFIG_CANDIDATES = [
  path.join(root, 'config/database.json'),
  path.join(root, 'backend/config/database.json'),
  path.join(root, 'database.json'),
];

export const DB_DEFAULTS = {
  enabled: true,
  host: '127.0.0.1',
  port: 3306,
  user: 'root',
  password: '',
  database: 'ftz_trace',
  connectionLimit: 8,
  syncIntervalMs: 3000,
  sourceNode: 'peer0',
  preferDbReads: true,
  // null = 自动：本机回环连接放行 caching_sha2_password 的公钥获取，远程库保持拒绝
  allowPublicKeyRetrieval: null,
};

const truthy = (value) => String(value ?? '').toLowerCase() === 'true' || String(value ?? '') === '1';
const numberOr = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function loadDbConfig(overrides = {}) {
  const file = DB_CONFIG_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  let fromFile = {};
  if (file) {
    try {
      fromFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      console.warn(`[db] 配置文件解析失败，改用默认配置：${file}（${error.message}）`);
    }
  }

  const env = {
    ...(process.env.DB_ENABLED !== undefined ? { enabled: truthy(process.env.DB_ENABLED) } : {}),
    ...(process.env.DB_HOST ? { host: process.env.DB_HOST } : {}),
    ...(process.env.DB_PORT ? { port: numberOr(process.env.DB_PORT, 3306) } : {}),
    ...(process.env.DB_USER ? { user: process.env.DB_USER } : {}),
    ...(process.env.DB_PASSWORD !== undefined ? { password: process.env.DB_PASSWORD } : {}),
    ...(process.env.DB_NAME ? { database: process.env.DB_NAME } : {}),
    ...(process.env.DB_POOL ? { connectionLimit: numberOr(process.env.DB_POOL, 8) } : {}),
    ...(process.env.DB_SYNC_MS ? { syncIntervalMs: numberOr(process.env.DB_SYNC_MS, 3000) } : {}),
    ...(process.env.DB_SOURCE_NODE ? { sourceNode: process.env.DB_SOURCE_NODE } : {}),
    ...(process.env.DB_PREFER_READS !== undefined ? { preferDbReads: truthy(process.env.DB_PREFER_READS) } : {}),
  };

  const merged = { ...DB_DEFAULTS, ...fromFile, ...env, ...overrides };
  merged.database = String(merged.database).replace(/[^A-Za-z0-9_]/g, '_');
  return { ...merged, configFile: file ?? null };
}

/** 供 README / 状态接口展示，永远不返回密码本身 */
export function describeDbConfig(config) {
  return {
    enabled: config.enabled,
    host: config.host,
    port: config.port,
    user: config.user,
    database: config.database,
    connectionLimit: config.connectionLimit,
    syncIntervalMs: config.syncIntervalMs,
    sourceNode: config.sourceNode,
    preferDbReads: config.preferDbReads,
    configFile: config.configFile ? path.relative(root, config.configFile) : null,
    hasPassword: Boolean(config.password),
  };
}

export { root as projectRoot };
