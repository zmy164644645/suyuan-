/**
 * 聚合网关 / 应用服务
 * ------------------------------------------------------------------
 * 定位：面向消费者的统一入口，本身**不是**联盟成员，不持私钥、不写账本。
 * 职责：
 *   1. 静态资源托管（前端）
 *   2. 多节点状态聚合：把 5 个节点的账本高度、状态根、校验结果放在一起对比
 *   3. 请求路由：把业务操作转发给对应角色的节点签名上链
 *
 * 安全边界：网关只能"转发"，不能"代签"。越权写入必须由合约在链上拒绝。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb, dbStatus, isReady as dbReady } from '../db/pool.js';
import { loadDbConfig } from '../db/config.js';
import { startIndexer, syncOnce } from '../db/indexer.js';
import * as dbRepo from '../db/repository.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const network = JSON.parse(fs.readFileSync(path.join(root, 'backend/data/network.json'), 'utf8'));
// 前端是 Vite 构建产物（frontend/dist）；未构建时退回源码目录，便于对照调试
const frontendDist = path.join(root, 'frontend/dist');
const frontendDir = fs.existsSync(path.join(frontendDist, 'index.html')) ? frontendDist : path.join(root, 'frontend');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/* 联调期允许前端从任意来源（Live Server / Vite / 独立静态服务）访问网关。
 * 网关照旧只做转发、不持私钥，跨域不等于放开写权限——越权写入仍由合约在链上拒绝。 */
const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
};

const urlOf = (member, route) => `http://${member.host}:${member.port}${route}`;

async function call(member, route, options = {}) {
  try {
    const response = await fetch(urlOf(member, route), {
      method: options.method ?? 'GET',
      headers: options.body ? { 'content-type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeout ?? 5000),
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 0, data: null, error: error.message };
  }
}

const all = (route, options) => Promise.all(network.members.map((m) => call(m, route, options)));
const memberOf = (nodeId) => network.members.find((m) => m.nodeId === nodeId) ?? network.members[0];

async function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...CORS_HEADERS,
  });
  res.end(body);
}

/* ------------------------------------------------------------------ */
/* 网络总览                                                            */
/* ------------------------------------------------------------------ */
async function networkOverview() {
  const results = await all('/api/status');
  const nodes = results.map((r, index) => {
    const member = network.members[index];
    if (!r.ok || !r.data) {
      return { nodeId: member.nodeId, name: member.name, org: member.org, role: member.role, roleName: member.roleName, color: member.color, online: false };
    }
    return { ...r.data, online: true };
  });

  const online = nodes.filter((n) => n.online);
  const heights = online.map((n) => n.height);
  const stateRoots = [...new Set(online.map((n) => n.stateRoot))];
  const maxHeight = heights.length ? Math.max(...heights) : 0;
  const allSameHeight = new Set(heights).size <= 1;
  const consistent = stateRoots.length <= 1;
  const leader = online[0]?.consensus?.leader ?? null;

  return {
    chain: {
      chainId: network.chainId,
      chainName: network.chainName,
      height: maxHeight,
      txCount: Math.max(0, ...online.map((n) => n.txCount)),
      assetCount: Math.max(0, ...online.map((n) => n.assetCount)),
      evidenceCount: Math.max(0, ...online.map((n) => n.evidenceCount)),
      genesisTime: network.genesisTime,
    },
    consensus: {
      algorithm: network.consensus.algorithm,
      memberCount: network.members.length,
      quorum: online[0]?.consensus?.quorum ?? 0,
      faultTolerance: online[0]?.consensus?.faultTolerance ?? 0,
      leader,
      leaderName: online[0]?.consensus?.leaderName ?? null,
      round: online[0]?.consensus?.round ?? 0,
      avgBlockMs: online[0]?.consensus?.avgBlockMs ?? 0,
      // EVM 账本的附加信息：链类型、链号、合约地址（供前端"账本类型/合约地址"展示）
      chainType: online[0]?.consensus?.chainType ?? null,
      chainIdNumber: online[0]?.consensus?.chainId ?? null,
      contract: online[0]?.consensus?.contract ?? null,
    },
    nodes,
    health: {
      online: online.length,
      total: network.members.length,
      consistent,
      allSameHeight,
      stateRoots,
      invalidNodes: online.filter((n) => n.invalid).map((n) => n.nodeId),
    },
  };
}

/* ------------------------------------------------------------------ */
/* 溯源查询：聚合商品轨迹 + 区块定位 + Merkle 证明                      */
/* ------------------------------------------------------------------ */
async function txIndexOf(member) {
  const response = await call(member, '/api/blocks?order=asc&limit=500', { timeout: 8000 });
  const map = new Map();
  if (!response.ok || !response.data?.blocks) return map;
  response.data.blocks.forEach((block) => {
    (block.transactions ?? []).forEach((tx) => {
      map.set(tx.txId, { height: block.height, blockHash: block.hash, timestamp: block.timestamp, proposer: block.proposer });
    });
  });
  return map;
}

async function traceAsset(assetId) {
  const results = await all(`/api/asset/${encodeURIComponent(assetId)}`);
  const hit = results.find((r) => r.ok && r.data?.asset);
  if (!hit) return { ok: false, error: `商品 ${assetId} 未上链` };

  const sourceMember = memberOf(hit.data.nodeId);
  const index = await txIndexOf(sourceMember);
  const asset = hit.data.asset;

  const stages = asset.stages.map((stage) => ({
    ...stage,
    block: index.get(stage.txId) ?? null,
    verified: index.has(stage.txId),
  }));

  const evidences = asset.evidences.map((eviden) => ({
    ...eviden,
    block: index.get(eviden.txId) ?? null,
  }));

  // stagePlan 里的 record 必须指向**带区块信息的新对象**，否则前端拿不到落块高度
  const stageByCode = new Map(stages.map((stage) => [stage.code, stage]));
  const stagePlan = (asset.stagePlan ?? []).map((plan) => ({
    ...plan,
    record: stageByCode.get(plan.code) ?? null,
  }));

  const nodeChecks = results.map((r, i) => ({
    nodeId: network.members[i].nodeId,
    name: network.members[i].name,
    online: r.ok,
    hasAsset: Boolean(r.ok && r.data?.asset),
    stageCount: r.ok && r.data?.asset ? r.data.asset.stages.length : 0,
    stateRoot: r.ok && r.data?.asset ? r.data.asset.currentStage : null,
  }));

  return {
    ok: true,
    nodeId: hit.data.nodeId,
    asset: { ...asset, stages, evidences, stagePlan },
    nodeChecks,
    consistency: new Set(nodeChecks.filter((n) => n.online).map((n) => n.stageCount)).size <= 1,
    queryAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* 存证核验：全节点比对单证哈希                                         */
/* ------------------------------------------------------------------ */
async function verifyEvidence(hash) {
  const results = await all(`/api/evidence/${hash}`);
  const anchors = [];
  const nodeResults = [];
  results.forEach((r, i) => {
    const member = network.members[i];
    const list = r.ok ? r.data?.anchors ?? [] : [];
    nodeResults.push({ nodeId: member.nodeId, name: member.name, online: r.ok, found: list.length > 0, count: list.length });
    list.forEach((a) => anchors.push({ ...a, nodeId: member.nodeId, org: member.org }));
  });

  // 按 txId 去重（多个节点会返回同一笔存证交易）
  const unique = [...new Map(anchors.map((a) => [a.txId, a])).values()];

  let assetInfo = null;
  if (unique.length) {
    const trace = await traceAsset(unique[0].assetId);
    if (trace.ok) {
      assetInfo = {
        assetId: trace.asset.assetId,
        name: trace.asset.name,
        origin: trace.asset.origin,
        currentStage: trace.asset.currentStage,
      };
    }
  }

  return {
    ok: true,
    hash,
    anchored: unique.length > 0,
    anchorCount: unique.length,
    anchors: unique,
    nodeResults,
    agreement: nodeResults.filter((n) => n.found).length,
    totalNodes: nodeResults.length,
    assetInfo,
  };
}

/* ------------------------------------------------------------------ */
/* 全节点审计                                                          */
/* ------------------------------------------------------------------ */
async function auditAll() {
  const results = await all('/api/verify', { timeout: 15000 });
  const nodes = results.map((r, i) => {
    const member = network.members[i];
    if (!r.ok || !r.data) {
      return { nodeId: member.nodeId, name: member.name, online: false, valid: false, error: r.error ?? '节点不可达' };
    }
    return {
      nodeId: member.nodeId,
      name: member.name,
      org: member.org,
      online: true,
      valid: r.data.valid,
      height: r.data.height,
      checkedBlocks: r.data.checkedBlocks,
      txCount: r.data.txCount,
      stateRoot: r.data.stateRoot,
      stateMatches: r.data.stateMatches,
      errors: r.data.errors ?? [],
      blocks: r.data.blocks ?? [],
      checkedAt: r.data.checkedAt,
    };
  });
  const online = nodes.filter((n) => n.online);
  return {
    ok: true,
    nodes,
    summary: {
      total: nodes.length,
      online: online.length,
      valid: online.filter((n) => n.valid).length,
      invalidNodes: online.filter((n) => !n.valid).map((n) => n.name),
      heights: [...new Set(online.map((n) => n.height))],
      stateRoots: [...new Set(online.map((n) => n.stateRoot))],
      unified: new Set(online.map((n) => n.stateRoot)).size === 1,
    },
  };
}

/* ------------------------------------------------------------------ */
/* HTTP 服务                                                          */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* 数据仓库（MySQL 读模型）                                            */
/* ------------------------------------------------------------------ */
/**
 * 这一组接口是「链上数据的 SQL 视图」：读的是 MySQL 索引库，不碰共识。
 * 数据库挂掉时统一返回 503，前端据此降级，联盟链本身照常工作。
 */
async function handleDb(req, res, route, url) {
  if (!dbReady()) {
    const status = dbStatus();
    return json(res, 503, {
      ok: false,
      error: '数据库未就绪',
      detail: status.error,
      hint: '确认 MySQL 已启动并检查 config/database.json；未启用时系统仍可只依赖链运行',
      db: status,
    });
  }

  try {
    if (route === '/api/db/status') return json(res, 200, await dbRepo.status());
    if (route === '/api/db/overview') return json(res, 200, await dbRepo.overview());
    if (route === '/api/db/assets') {
      return json(
        res,
        200,
        await dbRepo.listAssets({
          q: url.searchParams.get('q') ?? '',
          stage: url.searchParams.get('stage') ?? '',
          limit: url.searchParams.get('limit') ?? 100,
        }),
      );
    }
    if (route.startsWith('/api/db/asset/')) {
      const assetId = decodeURIComponent(route.slice('/api/db/asset/'.length));
      const result = await dbRepo.assetTrace(assetId);
      return json(res, result.ok ? 200 : 404, result);
    }
    if (route.startsWith('/api/db/evidence/')) {
      const hash = decodeURIComponent(route.slice('/api/db/evidence/'.length));
      return json(res, 200, await dbRepo.evidenceLookup(hash));
    }
    if (route === '/api/db/blocks') {
      return json(
        res,
        200,
        await dbRepo.listBlocks({ limit: url.searchParams.get('limit') ?? 20, offset: url.searchParams.get('offset') ?? 0 }),
      );
    }
    if (route.startsWith('/api/db/block/')) {
      const height = Number(route.slice('/api/db/block/'.length));
      const result = await dbRepo.blockDetail(height);
      return json(res, result.ok ? 200 : 404, result);
    }
    if (route === '/api/db/queries') return json(res, 200, { ok: true, queries: dbRepo.namedQueries() });
    if (route === '/api/db/query') {
      const name = url.searchParams.get('name');
      return json(res, 200, await dbRepo.runNamedQuery(name, { limit: url.searchParams.get('limit') ?? 100 }));
    }
    if (route === '/api/db/sync' && req.method === 'POST') return json(res, 200, await syncOnce());
    if (route === '/api/db/rebuild' && req.method === 'POST') return json(res, 200, await syncOnce({ full: true }));
    return json(res, 404, { ok: false, error: `未定义的数据库接口 ${route}` });
  } catch (error) {
    return json(res, 500, { ok: false, error: error.message });
  }
}

function serveStatic(res, pathname, baseDir = frontendDir) {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    /* 非法编码按原样处理 */
  }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.join(baseDir, rel);
  if (!filePath.startsWith(baseDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(content);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? '127.0.0.1'}`);
  const route = url.pathname;

  try {
    // 跨域预检：前端跑在别的端口（如 5173）时，浏览器会先发 OPTIONS
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      return res.end();
    }

    if (route.startsWith('/api/')) {
      // 联通自检：前端启动时用它探测"哪个地址能连上网关"，不依赖任何链上状态
      if (route === '/api/health') {
        return json(res, 200, {
          ok: true,
          service: 'ftz-trace-gateway',
          chainId: network.chainId,
          chainName: network.chainName,
          members: network.members.length,
          gatewayPort: network.gateway?.port ?? 8080,
          dbReady: dbReady(),
          time: new Date().toISOString(),
        });
      }
      if (route.startsWith('/api/db/')) return handleDb(req, res, route, url);
      if (route === '/api/network') return json(res, 200, await networkOverview());
      if (route === '/api/assets') {
        const overview = await networkOverview();
        const best = overview.nodes.filter((n) => n.online).sort((a, b) => b.height - a.height)[0];
        const member = memberOf(best?.nodeId);
        const response = await call(member, '/api/assets');
        return json(res, 200, response.data ?? { assets: [] });
      }
      if (route.startsWith('/api/asset/')) {
        const assetId = decodeURIComponent(route.slice('/api/asset/'.length));
        return json(res, 200, await traceAsset(assetId));
      }
      if (route.startsWith('/api/evidence/')) {
        const hash = decodeURIComponent(route.slice('/api/evidence/'.length));
        return json(res, 200, await verifyEvidence(hash));
      }
      if (route === '/api/blocks') {
        const nodeId = url.searchParams.get('nodeId');
        const member = memberOf(nodeId && nodeId !== 'all' ? nodeId : null);
        const limit = url.searchParams.get('limit') ?? '30';
        const order = url.searchParams.get('order') ?? 'desc';
        const response = await call(member, `/api/blocks?limit=${limit}&order=${order}`, { timeout: 8000 });
        return json(res, 200, { ...(response.data ?? {}), servedBy: member.nodeId, servedByName: member.name });
      }
      if (route.startsWith('/api/block/')) {
        const height = route.slice('/api/block/'.length);
        const nodeId = url.searchParams.get('nodeId');
        const member = memberOf(nodeId);
        const response = await call(member, `/api/block/${height}`, { timeout: 8000 });
        return json(res, response.ok ? 200 : 404, { ...(response.data ?? {}), servedBy: member.nodeId });
      }
      if (route === '/api/audit') return json(res, 200, await auditAll());
      if (route === '/api/tx' && req.method === 'POST') {
        const body = await readBody(req);
        const member = memberOf(body.nodeId);
        const response = await call(member, '/api/tx', { method: 'POST', body, timeout: 8000 });
        return json(res, 200, { ...(response.data ?? { ok: false, error: response.error ?? '节点无响应' }), nodeId: member.nodeId, nodeName: member.name });
      }
      if (route === '/api/tamper' && req.method === 'POST') {
        const body = await readBody(req);
        const member = memberOf(body.nodeId);
        const response = await call(member, '/api/tamper', { method: 'POST', body, timeout: 8000 });
        return json(res, 200, { ...(response.data ?? { ok: false }), nodeName: member.name });
      }
      if (route === '/api/restore' && req.method === 'POST') {
        const body = await readBody(req);
        const member = memberOf(body.nodeId);
        const response = await call(member, '/api/restore', { method: 'POST', body, timeout: 20000 });
        return json(res, 200, { ...(response.data ?? { ok: false }), nodeName: member.name });
      }
      if (route === '/api/members') return json(res, 200, { members: network.members, network });
      return json(res, 404, { error: `未定义的接口 ${route}` });
    }
    // 样本单证：供"存证核验"页一键载入（浏览器端重新计算哈希）
    if (route.startsWith('/samples/')) {
      return serveStatic(res, route.slice('/samples'.length), path.join(root, 'samples'));
    }
    return serveStatic(res, route);
  } catch (error) {
    return json(res, 500, { error: error.message });
  }
});

/* ------------------------------------------------------------------ */
/* 启动：链先跑起来，数据库是可选增强                                   */
/* ------------------------------------------------------------------ */
async function bootDatabase() {
  const config = loadDbConfig();
  if (process.argv.includes('--no-db') || process.env.DB_ENABLED === '0' || !config.enabled) {
    console.log('[gateway] 数据库未启用（--no-db / DB_ENABLED=0 / config 里 enabled=false），仅依赖链运行');
    return;
  }

  console.log(`[gateway] 正在连接 MySQL ${config.host}:${config.port}/${config.database} …`);
  const result = await initDb();
  if (!result.ok) {
    console.warn(`[gateway] 数据库不可用：${result.reason ?? '未知原因'}`);
    if (result.hint) console.warn(`[gateway] ${result.hint}`);
    console.warn('[gateway] 联盟链功能不受影响，/api/db/* 将返回 503');
    return;
  }

  console.log(`[gateway] MySQL 就绪（v${result.serverVersion}），索引库 ${config.database}`);
  startIndexer({ intervalMs: config.syncIntervalMs, onLog: (message) => console.log(message) });
}

const port = network.gateway?.port ?? 8080;
const host = network.gateway?.host ?? '127.0.0.1';
server.listen(port, host, () => {
  console.log(`[gateway] 应用网关已启动 http://${host}:${port}`);
  console.log(`[gateway] 前端可直接访问该地址；也可 npm run dev:front 单独起前端联调（已开放跨域）`);
  console.log(`[gateway] 联盟成员 ${network.members.length} 个：${network.members.map((m) => m.name).join(' / ')}`);
  bootDatabase().catch((error) => console.warn(`[gateway] 数据库初始化异常：${error.message}`));
});

