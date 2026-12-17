/**
 * 索引器（Indexer）
 * ------------------------------------------------------------------
 * 把「链」翻译成「表」：区块 → chain_blocks，交易 → chain_txs，
 * 世界状态 → assets / asset_stages / evidence_anchors / asset_amendments。
 *
 * 三条铁律：
 *   1. 只读链，不写链。索引器出错不会影响共识与账本。
 *   2. 幂等。同一高度重复同步结果一致（upsert），可以随时全量重建。
 *   3. 增量。用 sync_cursor 记住同步到哪个高度，重启后接着干。
 *
 * 资产数据取自节点的 /api/asset/:id（合约查询结果），不在 SQL 里重写一遍
 * 状态机——业务规则只有一份，避免链上与库里各算一套导致对不上。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isReady, dbQuery, dbExecute, withTransaction, truncateIndex, formatDbError } from './pool.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NETWORK_FILE = path.join(root, 'backend/data/network.json');
const BATCH_LIMIT = 120; // 单轮最多同步多少个区块，剩下的下一轮继续

const runtime = {
  timer: null,
  running: false,
  lastRunAt: null,
  lastResult: null,
  lastError: null,
  totalBlocksIndexed: 0,
  sourceNode: null,
};

/* ------------------------------ 工具 ------------------------------ */

/** 链上 ISO 时间 → MySQL DATETIME(3)（UTC） */
const toSqlTime = (iso) => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 23).replace('T', ' ');
};

/** MySQL DATETIME(3) 字符串 → 链上同款 ISO 字符串 */
export const toIsoTime = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  return text.includes('T') ? text : `${text.replace(' ', 'T')}Z`;
};

const jsonOrNull = (value) => (value === undefined || value === null ? null : JSON.stringify(value));
const strOrNull = (value, max = 255) => {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value);
  return text.length > max ? text.slice(0, max) : text;
};

async function getJson(url, timeout = 8000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
  return response.json();
}

/** 并发受限的 map，避免一次性打爆节点 */
async function mapLimit(items, limit, handler) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await handler(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function readNetwork() {
  try {
    return JSON.parse(fs.readFileSync(NETWORK_FILE, 'utf8'));
  } catch {
    return null;
  }
}

export function resolveSource(preferredNode) {
  const network = readNetwork();
  if (!network?.members?.length) return null;
  const nodeId = preferredNode ?? runtime.sourceNode ?? process.env.DB_SOURCE_NODE;
  const member = network.members.find((m) => m.nodeId === nodeId) ?? network.members[0];
  return {
    ...member,
    baseUrl: `http://${member.host ?? '127.0.0.1'}:${member.port}`,
    chainId: network.chainId,
  };
}

/* ------------------------------ SQL ------------------------------- */

function upsertSql(table, columns, skip = []) {
  const list = columns.join(', ');
  const values = columns.map(() => '?').join(', ');
  const updates = columns.filter((column) => !skip.includes(column)).map((column) => `${column} = new.${column}`).join(', ');
  return `INSERT INTO \`${table}\` (${list}) VALUES (${values}) AS new ON DUPLICATE KEY UPDATE ${updates}`;
}

const BLOCK_COLUMNS = [
  'height',
  'block_hash',
  'prev_hash',
  'chain_id',
  'block_time',
  'proposer',
  'tx_count',
  'tx_root',
  'state_root',
  'network_hash',
  'header_round',
  'vote_count',
];

const TX_COLUMNS = [
  'tx_id',
  'height',
  'seq_in_block',
  'tx_type',
  'asset_id',
  'stage_code',
  'evidence_hash',
  'actor_node',
  'actor_org',
  'actor_role',
  'actor_address',
  'tx_time',
  'payload',
  'signature',
];

const ASSET_COLUMNS = [
  'asset_id',
  'name',
  'category',
  'origin',
  'origin_country',
  'supplier',
  'spec',
  'batch_no',
  'hs_code',
  'price',
  'created_at',
  'created_by',
  'current_stage',
  'current_node',
  'stage_count',
  'evidence_count',
  'amend_count',
  'progress_percent',
];

const STAGE_COLUMNS = [
  'asset_id',
  'stage_code',
  'stage_name',
  'org',
  'node_id',
  'actor_role',
  'stage_time',
  'tx_id',
  'evidence_hash',
  'location',
  'payload',
];

const EVIDENCE_COLUMNS = [
  'evidence_hash',
  'asset_id',
  'doc_type',
  'doc_no',
  'issuer',
  'submitter',
  'node_id',
  'anchored_at',
  'tx_id',
  'note',
];

const AMEND_COLUMNS = ['asset_id', 'tx_id', 'field_name', 'old_value', 'new_value', 'reason', 'amended_by', 'node_id', 'amended_at'];

const SQL = {
  block: upsertSql('chain_blocks', BLOCK_COLUMNS),
  tx: upsertSql('chain_txs', TX_COLUMNS),
  asset: upsertSql('assets', ASSET_COLUMNS),
  stage: upsertSql('asset_stages', STAGE_COLUMNS, ['asset_id']),
  evidence: upsertSql('evidence_anchors', EVIDENCE_COLUMNS, ['evidence_hash', 'tx_id']),
  amend: upsertSql('asset_amendments', AMEND_COLUMNS, ['asset_id', 'tx_id', 'field_name']),
  cursor: `INSERT INTO sync_cursor (id, source_node, chain_id, indexed_height, chain_height, status, last_error, last_sync_at, total_syncs)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1) AS new
           ON DUPLICATE KEY UPDATE
             source_node = new.source_node,
             chain_id = new.chain_id,
             indexed_height = GREATEST(sync_cursor.indexed_height, new.indexed_height),
             chain_height = new.chain_height,
             status = new.status,
             last_error = new.last_error,
             last_sync_at = new.last_sync_at,
             total_syncs = sync_cursor.total_syncs + 1`,
};

/* --------------------------- 写库操作 ----------------------------- */

async function writeBlocks(blocks) {
  await withTransaction(async (connection) => {
    for (const block of blocks) {
      const header = block.header ?? {};
      await connection.query(SQL.block, [
        header.height,
        block.hash,
        header.prevHash,
        header.chainId,
        toSqlTime(header.timestamp),
        header.proposer,
        header.txCount ?? 0,
        header.txRoot,
        header.stateRoot,
        header.networkHash ?? null,
        header.round ?? 0,
        block.certificate?.votes?.length ?? 0,
      ]);

      // 只索引业务交易：部署、成员准入这类管理交易没有业务对象，
      // 硬塞进 chain_txs 会让 asset_id 出现 NULL（EVM 账本里这类交易是常态）
      const transactions = (block.transactions ?? []).filter((item) => item?.assetId);
      for (let index = 0; index < transactions.length; index += 1) {
        const tx = transactions[index];
        await connection.query(SQL.tx, [
          tx.txId,
          header.height,
          index,
          tx.type,
          tx.assetId,
          tx.stage ?? null,
          tx.evidenceHash ?? null,
          tx.actor?.nodeId ?? '',
          tx.actor?.org ?? '',
          tx.actor?.role ?? '',
          tx.actor?.address ?? null,
          toSqlTime(tx.timestamp),
          jsonOrNull(tx.payload),
          tx.signature ?? null,
        ]);
      }
    }
  });
}

async function writeAsset(asset) {
  const progress = asset.progress ?? {};
  await dbExecute(SQL.asset, [
    asset.assetId,
    asset.name,
    strOrNull(asset.category, 64),
    strOrNull(asset.origin),
    strOrNull(asset.originCountry, 64),
    strOrNull(asset.supplier, 128),
    strOrNull(asset.spec, 128),
    strOrNull(asset.batchNo, 64),
    strOrNull(asset.hsCode, 32),
    asset.price === null || asset.price === undefined || asset.price === '' ? null : Number(asset.price),
    toSqlTime(asset.createdAt),
    asset.createdBy ?? '—',
    asset.currentStage ?? 'ORIGIN',
    strOrNull(asset.currentNode, 64),
    asset.stages?.length ?? 0,
    asset.evidences?.length ?? 0,
    asset.amendments?.length ?? 0,
    progress.percent ?? Math.round(((asset.stages?.length ?? 0) / 6) * 100),
  ]);

  for (const stage of asset.stages ?? []) {
    await dbExecute(SQL.stage, [
      asset.assetId,
      stage.code,
      stage.name,
      stage.org,
      stage.nodeId,
      stage.role ?? null,
      toSqlTime(stage.timestamp),
      stage.txId,
      stage.evidenceHash ?? null,
      strOrNull(stage.payload?.location, 128),
      jsonOrNull(stage.payload),
    ]);
  }

  for (const evidence of asset.evidences ?? []) {
    await dbExecute(SQL.evidence, [
      evidence.evidenceHash,
      asset.assetId,
      evidence.docType,
      strOrNull(evidence.docNo, 64),
      strOrNull(evidence.issuer, 64),
      strOrNull(evidence.submitter, 64),
      evidence.nodeId ?? null,
      toSqlTime(evidence.timestamp),
      evidence.txId,
      strOrNull(evidence.note),
    ]);
  }

  for (const amendment of asset.amendments ?? []) {
    for (const change of amendment.changes ?? []) {
      await dbExecute(SQL.amend, [
        asset.assetId,
        amendment.txId,
        change.field,
        strOrNull(change.from),
        strOrNull(change.to),
        strOrNull(amendment.reason),
        strOrNull(amendment.by, 64),
        amendment.nodeId ?? null,
        toSqlTime(amendment.at),
      ]);
    }
  }
}

/** 从节点拉全量资产状态写入库（资产数量级很小，直接全刷最省心） */
async function refreshAssets(source) {
  const list = await getJson(`${source.baseUrl}/api/assets?`, 10000).catch(() => null);
  const summaries = list?.assets ?? [];
  if (!summaries.length) return 0;

  let written = 0;
  await mapLimit(summaries, 4, async (summary) => {
    try {
      const detail = await getJson(`${source.baseUrl}/api/asset/${encodeURIComponent(summary.assetId)}`);
      if (detail?.asset) {
        await writeAsset(detail.asset);
        written += 1;
      }
    } catch {
      /* 单个资产失败不影响整轮同步 */
    }
  });
  return written;
}

/** 回填环节 / 存证所在的区块高度（从交易表 JOIN 出来，避免再多一轮请求） */
async function backfillHeights() {
  await dbExecute(
    `UPDATE asset_stages s
       JOIN chain_txs t ON t.tx_id = s.tx_id
        SET s.block_height = t.height
      WHERE s.block_height IS NULL OR s.block_height <> t.height`,
  );
  await dbExecute(
    `UPDATE evidence_anchors e
       JOIN chain_txs t ON t.tx_id = e.tx_id
        SET e.block_height = t.height
      WHERE e.block_height IS NULL OR e.block_height <> t.height`,
  );
}

async function readCursor(source) {
  const rows = await dbQuery('SELECT * FROM sync_cursor WHERE id = 1');
  if (rows.length) return rows[0];
  await dbExecute(SQL.cursor, [source.nodeId, source.chainId, 0, 0, 'idle', null, toSqlTime(new Date().toISOString())]);
  return { indexed_height: 0, chain_height: 0 };
}

/* --------------------------- 同步主流程 --------------------------- */

/**
 * 同步一轮
 * @param {{ full?: boolean }} options full=true 会先清空索引表再从头同步
 */
export async function syncOnce({ full = false } = {}) {
  if (!isReady()) {
    return { ok: false, skipped: true, reason: '数据库未就绪' };
  }
  if (runtime.running) {
    return { ok: false, skipped: true, reason: '上一轮同步尚未结束' };
  }

  runtime.running = true;
  const startedAt = Date.now();
  const source = resolveSource();
  if (!source) {
    runtime.running = false;
    return { ok: false, error: '找不到 backend/data/network.json，请先启动联盟链' };
  }
  runtime.sourceNode = source.nodeId;

  try {
    const status = await getJson(`${source.baseUrl}/api/status`, 6000);
    const chainHeight = Number(status?.height ?? 0);
    const cursor = await readCursor(source);

    // 账本被 --reset 重建后，旧游标会高于链高度；此时自动转为全量重建，
    // 否则增量永远从"未来"开始，库里会一直停留在旧链的数据上。
    let effectiveFull = full;
    if (!effectiveFull && Number(cursor.indexed_height ?? 0) > chainHeight) {
      console.log('[db] 游标高度高于链高度（账本已重置），自动全量重建索引');
      effectiveFull = true;
    }
    if (effectiveFull) {
      await truncateIndex();
      await dbExecute('UPDATE sync_cursor SET chain_height = ?, status = ? WHERE id = 1', [chainHeight, 'syncing']);
    }

    const from = effectiveFull ? 0 : Number(cursor.indexed_height ?? 0) + 1;

    const heights = [];
    for (let height = Math.max(0, from); height <= chainHeight && heights.length < BATCH_LIMIT; height += 1) {
      heights.push(height);
    }

    let indexedBlocks = 0;
    if (heights.length) {
      const blocks = await mapLimit(heights, 4, async (height) => {
        const detail = await getJson(`${source.baseUrl}/api/block/${height}`);
        return detail;
      });
      await writeBlocks(blocks.filter((block) => block?.header));
      indexedBlocks = blocks.length;
    }

    // 有新块才刷新资产快照，避免每 3 秒无谓地打节点
    const assetsWritten = indexedBlocks || effectiveFull ? await refreshAssets(source) : 0;

    // 回填必须放在资产写入之后：环节与存证行是在 refreshAssets 里插入的
    if (indexedBlocks || effectiveFull) await backfillHeights();

    const indexedHeight = heights.length ? heights[heights.length - 1] : Number(cursor.indexed_height ?? 0);
    await dbExecute(SQL.cursor, [
      source.nodeId,
      source.chainId ?? status?.chainId ?? null,
      indexedHeight,
      chainHeight,
      indexedHeight >= chainHeight ? 'idle' : 'syncing',
      null,
      toSqlTime(new Date().toISOString()),
    ]);

    runtime.lastRunAt = new Date().toISOString();
    runtime.lastError = null;
    runtime.totalBlocksIndexed += indexedBlocks;
    runtime.lastResult = {
      ok: true,
      sourceNode: source.nodeId,
      chainHeight,
      indexedHeight,
      newBlocks: indexedBlocks,
      assets: assetsWritten,
      costMs: Date.now() - startedAt,
    };
    return runtime.lastResult;
  } catch (error) {
    const message = formatDbError(error);
    runtime.lastError = message;
    runtime.lastResult = { ok: false, error: message };
    await dbExecute(SQL.cursor, [source.nodeId, source.chainId ?? null, 0, 0, 'error', message.slice(0, 255), toSqlTime(new Date().toISOString())]).catch(
      () => {},
    );
    return runtime.lastResult;
  } finally {
    runtime.running = false;
  }
}

/** 启动后台轮询；intervalMs 来自 config */
export function startIndexer({ intervalMs = 3000, onLog = console.log } = {}) {
  stopIndexer();
  if (!isReady()) return null;
  runtime.timer = setInterval(() => {
    syncOnce().catch(() => {});
  }, Math.max(1000, intervalMs));
  runtime.timer.unref?.();
  syncOnce()
    .then((result) => {
      if (result?.ok && !result.skipped) onLog(`[db] 索引同步：高度 ${result.indexedHeight}/${result.chainHeight}，新增区块 ${result.newBlocks}`);
    })
    .catch(() => {});
  onLog(`[db] 索引器已启动，每 ${Math.max(1000, intervalMs)}ms 增量同步一次（源节点 ${runtime.sourceNode ?? 'peer0'}）`);
  return runtime.timer;
}

export function stopIndexer() {
  if (runtime.timer) clearInterval(runtime.timer);
  runtime.timer = null;
}

export function indexerRuntime() {
  return {
    running: runtime.running,
    intervalActive: Boolean(runtime.timer),
    lastRunAt: runtime.lastRunAt,
    lastError: runtime.lastError,
    lastResult: runtime.lastResult,
    totalBlocksIndexed: runtime.totalBlocksIndexed,
    sourceNode: runtime.sourceNode,
  };
}
