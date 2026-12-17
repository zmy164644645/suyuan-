/**
 * MySQL 连接池（可选组件）
 * ------------------------------------------------------------------
 * 设计要点：
 *   1. **可以缺席**：没装驱动、连不上、没加 --db，都不影响联盟链本身运行，
 *      只是数据库相关接口返回 503 —— 演示时不会因为 MySQL 没开就整套崩掉。
 *   2. **只读副本**：本模块不做任何业务写入判断，写库全部由 indexer 完成，
 *      数据可以从链上重新生成（删库不丢数据）。
 *   3. 时间统一按 UTC 存 DATETIME(3)，读出来再转回 ISO 字符串，
 *      保证与链上 timestamp 逐毫秒一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDbConfig, describeDbConfig } from './config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_FILE = path.join(here, 'schema.sql');

const state = {
  status: 'idle', // idle | ready | disabled | unavailable | error
  error: null,
  pool: null,
  config: null,
  describe: null,
  serverVersion: null,
  driver: null,
  connectedAt: null,
  lastErrorAt: null,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 初始化数据库：建库 → 建表 → 建连接池
 * 可重复调用；连不上时不抛异常，返回 { ok:false } 让调用方降级。
 */
export async function initDb({ overrides = {}, retries = 2, retryDelayMs = 800 } = {}) {
  if (state.status === 'ready' && state.pool) {
    return { ok: true, status: state.status, config: state.describe };
  }

  const config = loadDbConfig(overrides);
  state.config = config;
  state.describe = describeDbConfig(config);

  if (!config.enabled) {
    state.status = 'disabled';
    state.error = null;
    return { ok: false, status: state.status, reason: '配置里已关闭数据库（enabled=false 或 DB_ENABLED=0）' };
  }

  let mysql;
  try {
    mysql = await import('mysql2/promise');
  } catch {
    state.status = 'unavailable';
    state.error = '未安装 mysql2 驱动，请执行 npm install mysql2';
    return { ok: false, status: state.status, reason: state.error };
  }
  state.driver = mysql.default ?? mysql;

  // MySQL 8/9 默认 caching_sha2_password：首次连接要取服务端 RSA 公钥，
  // mysql2 新版本默认禁止（防中间人换钥）。本机回环连接没有中间人风险，放行；
  // 连远程库时保持默认拒绝，除非配置里显式打开。
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(String(config.host));

  const baseOptions = {
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    connectTimeout: 5000,
    charset: 'utf8mb4',
    allowPublicKeyRetrieval: config.allowPublicKeyRetrieval ?? loopback,
  };

  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      // 1) 先用不指定 database 的连接建库（库不存在时也能连上）
      const bootstrap = await state.driver.createConnection(baseOptions);
      try {
        const [rows] = await bootstrap.query('SELECT VERSION() AS version');
        state.serverVersion = rows?.[0]?.version ?? null;
        await bootstrap.query(
          `CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
        );
      } finally {
        await bootstrap.end().catch(() => {});
      }

      // 2) 建表（schema.sql 全部是 IF NOT EXISTS，可反复执行）
      const schema = fs.readFileSync(SCHEMA_FILE, 'utf8');
      const schemaConn = await state.driver.createConnection({ ...baseOptions, database: config.database, multipleStatements: true });
      try {
        await schemaConn.query(schema);
      } finally {
        await schemaConn.end().catch(() => {});
      }

      // 3) 建池
      state.pool = state.driver.createPool({
        ...baseOptions,
        database: config.database,
        waitForConnections: true,
        connectionLimit: config.connectionLimit,
        queueLimit: 0,
        dateStrings: true, // DATETIME 以字符串返回，避免本地时区偏移
        timezone: 'Z',
        supportBigNumbers: true,
        bigNumberStrings: false,
        multipleStatements: false,
      });
      state.pool.on('error', (error) => {
        state.error = error.message;
        state.lastErrorAt = new Date().toISOString();
      });

      const [ping] = await state.pool.query('SELECT 1 AS ok');
      if (!ping) throw new Error('连接池自检失败');

      state.status = 'ready';
      state.error = null;
      state.connectedAt = new Date().toISOString();
      return { ok: true, status: state.status, config: state.describe, serverVersion: state.serverVersion };
    } catch (error) {
      lastError = error;
      state.status = 'error';
      state.error = formatDbError(error);
      state.lastErrorAt = new Date().toISOString();
      if (attempt < retries) await sleep(retryDelayMs * (attempt + 1));
    }
  }

  return {
    ok: false,
    status: state.status,
    reason: formatDbError(lastError),
    hint: '请确认 MySQL 已启动、config/database.json 的用户名密码正确（也可用 DB_PASSWORD 环境变量覆盖）',
  };
}

/** 把驱动的英文错误翻译成一眼能懂的提示 */
export function formatDbError(error) {
  if (!error) return '未知错误';
  const code = error.code ?? '';
  if (code === 'ECONNREFUSED') return 'MySQL 未启动或端口不对（ECONNREFUSED）';
  if (code === 'ER_ACCESS_DENIED_ERROR') return '用户名或密码错误（ER_ACCESS_DENIED_ERROR）';
  if (code === 'ER_BAD_DB_ERROR') return '数据库不存在（ER_BAD_DB_ERROR）';
  if (code === 'ETIMEDOUT') return '连接超时（ETIMEDOUT）';
  if (code === 'ENOTFOUND') return '主机名解析失败（ENOTFOUND）';
  if (code === 'ER_NOT_SUPPORTED_AUTH_MODE') return '认证方式不兼容，请升级 mysql2（npm i mysql2@latest）';
  if (String(error.message ?? '').includes('PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED')) {
    return 'MySQL 8/9 的 caching_sha2_password 认证被驱动拒绝：本机回环连接已自动放行，连远程库请在 config/database.json 里加 "allowPublicKeyRetrieval": true 或改用 TLS';
  }
  return `${code ? `${code}：` : ''}${error.message}`;
}

export const isReady = () => state.status === 'ready' && Boolean(state.pool);

function requirePool() {
  if (!isReady()) {
    const error = new Error(`数据库不可用：${state.error ?? state.status}`);
    error.code = 'DB_NOT_READY';
    throw error;
  }
  return state.pool;
}

/** 查询：返回行数组 */
export async function dbQuery(sql, params = []) {
  const [rows] = await requirePool().query(sql, params);
  return rows;
}

/** 执行：返回 { affectedRows, insertId } */
export async function dbExecute(sql, params = []) {
  const [result] = await requirePool().query(sql, params);
  return result;
}

/** 事务：回调里抛错则整体回滚 */
export async function withTransaction(handler) {
  const connection = await requirePool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await handler(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

/** 健康检查 + 延迟测量 */
export async function pingDb() {
  if (!isReady()) return { ok: false, latencyMs: null };
  const startedAt = Date.now();
  try {
    await state.pool.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    state.error = formatDbError(error);
    return { ok: false, latencyMs: null };
  }
}

export function dbStatus() {
  return {
    status: state.status,
    ready: isReady(),
    error: state.error,
    lastErrorAt: state.lastErrorAt,
    connectedAt: state.connectedAt,
    serverVersion: state.serverVersion,
    config: state.describe,
  };
}

/** 清空所有索引表（用于全量重建）；不删表结构，避免视图失效 */
export async function truncateIndex() {
  if (!isReady()) return;
  await dbExecute('SET FOREIGN_KEY_CHECKS = 0');
  try {
    for (const table of ['asset_amendments', 'evidence_anchors', 'asset_stages', 'assets', 'chain_txs', 'chain_blocks']) {
      await dbExecute(`TRUNCATE TABLE \`${table}\``);
    }
    await dbExecute('UPDATE sync_cursor SET indexed_height = 0, status = ?, last_error = NULL WHERE id = 1', ['idle']);
  } finally {
    await dbExecute('SET FOREIGN_KEY_CHECKS = 1');
  }
}

export async function closeDb() {
  if (state.pool) {
    await state.pool.end().catch(() => {});
    state.pool = null;
  }
  state.status = 'idle';
}
