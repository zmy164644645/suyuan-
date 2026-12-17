/**
 * 读模型查询层
 * ------------------------------------------------------------------
 * 网关的 /api/db/* 接口全部走这里。
 * 只允许白名单查询，不提供"任意 SQL 执行"接口——演示环境也不能开后门。
 */
import { isReady, dbQuery, dbStatus, pingDb } from './pool.js';
import { indexerRuntime, toIsoTime, resolveSource } from './indexer.js';

const STAGE_ORDER = ['ORIGIN', 'TRANSPORT', 'CUSTOMS', 'BONDED', 'DISTRIBUTION', 'RETAIL'];

const priceOf = (value) => (value === null || value === undefined ? null : Number(value));

const mapAsset = (row) => ({
  assetId: row.asset_id,
  name: row.name,
  category: row.category,
  origin: row.origin,
  originCountry: row.origin_country,
  supplier: row.supplier,
  spec: row.spec,
  batchNo: row.batch_no,
  hsCode: row.hs_code,
  price: priceOf(row.price),
  createdAt: toIsoTime(row.created_at),
  createdBy: row.created_by,
  currentStage: row.current_stage,
  currentNode: row.current_node,
  stageCount: row.stage_count,
  evidenceCount: row.evidence_count,
  amendCount: row.amend_count,
  progressPercent: row.progress_percent,
  updatedAt: toIsoTime(row.updated_at),
});

const mapStage = (row) => ({
  code: row.stage_code,
  name: row.stage_name,
  org: row.org,
  nodeId: row.node_id,
  role: row.actor_role,
  timestamp: toIsoTime(row.stage_time),
  txId: row.tx_id,
  evidenceHash: row.evidence_hash,
  location: row.location,
  blockHeight: row.block_height === null ? null : Number(row.block_height),
  payload: row.payload ?? {},
});

const mapTx = (row) => ({
  txId: row.tx_id,
  height: Number(row.height),
  seq: row.seq_in_block,
  type: row.tx_type,
  assetId: row.asset_id,
  stage: row.stage_code,
  evidenceHash: row.evidence_hash,
  actor: { nodeId: row.actor_node, org: row.actor_org, role: row.actor_role, address: row.actor_address },
  timestamp: toIsoTime(row.tx_time),
  payload: row.payload ?? {},
});

/* ------------------------------ 状态 ------------------------------ */

export async function status() {
  const base = dbStatus();
  const runtime = indexerRuntime();
  if (!base.ready) {
    return { ok: false, ...base, indexer: runtime, counts: null };
  }

  const [cursor] = await dbQuery('SELECT * FROM sync_cursor WHERE id = 1').catch(() => [null]);
  const [counts] = await dbQuery(
    `SELECT (SELECT COUNT(*) FROM chain_blocks)    AS blocks,
            (SELECT COUNT(*) FROM chain_txs)       AS txs,
            (SELECT COUNT(*) FROM assets)          AS assets,
            (SELECT COUNT(*) FROM asset_stages)    AS stages,
            (SELECT COUNT(*) FROM evidence_anchors) AS evidences,
            (SELECT COUNT(*) FROM asset_amendments) AS amendments`,
  ).catch(() => [null]);
  const ping = await pingDb();
  const source = resolveSource();

  return {
    ok: true,
    ...base,
    latencyMs: ping.latencyMs,
    counts,
    indexer: runtime,
    cursor: cursor
      ? {
          sourceNode: cursor.source_node,
          chainId: cursor.chain_id,
          indexedHeight: Number(cursor.indexed_height),
          chainHeight: Number(cursor.chain_height),
          status: cursor.status,
          lastError: cursor.last_error,
          lastSyncAt: toIsoTime(cursor.last_sync_at),
          totalSyncs: cursor.total_syncs,
          lag: Math.max(0, Number(cursor.chain_height) - Number(cursor.indexed_height)),
        }
      : null,
    source: source ? { nodeId: source.nodeId, name: source.name, url: source.baseUrl } : null,
  };
}

/* ------------------------------ 总览 ------------------------------ */

export async function overview() {
  const [summary] = await dbQuery(
    `SELECT (SELECT COUNT(*) FROM chain_blocks)     AS blocks,
            (SELECT COUNT(*) FROM chain_txs)        AS txs,
            (SELECT COUNT(*) FROM assets)           AS assets,
            (SELECT COUNT(*) FROM evidence_anchors) AS evidences,
            (SELECT COUNT(*) FROM asset_amendments) AS amendments,
            (SELECT COALESCE(MAX(height), 0) FROM chain_blocks) AS height,
            (SELECT MAX(block_time) FROM chain_blocks)         AS lastBlockAt,
            (SELECT ROUND(AVG(tx_count), 2) FROM chain_blocks WHERE height > 0) AS avgTxPerBlock,
            (SELECT COUNT(DISTINCT actor_org) FROM chain_txs)  AS activeOrgs`,
  );

  const funnelRows = await dbQuery('SELECT stage_code, stage_name, asset_count FROM v_stage_funnel');
  const funnel = STAGE_ORDER.map((code) => {
    const hit = funnelRows.find((row) => row.stage_code === code);
    return {
      code,
      name: hit?.stage_name ?? code,
      count: Number(hit?.asset_count ?? 0),
    };
  });

  const orgs = await dbQuery('SELECT actor_org, actor_role, tx_count, first_tx_at, last_tx_at FROM v_org_activity ORDER BY tx_count DESC');
  const countries = await dbQuery(
    `SELECT COALESCE(NULLIF(origin_country, ''), '未标注') AS country, COUNT(*) AS assets
       FROM assets GROUP BY country ORDER BY assets DESC`,
  );
  const recentBlocks = await dbQuery(
    `SELECT height, block_hash, block_time, proposer, tx_count, vote_count
       FROM chain_blocks ORDER BY height DESC LIMIT 8`,
  );
  const docTypes = await dbQuery(
    'SELECT doc_type, COUNT(*) AS anchors FROM evidence_anchors GROUP BY doc_type ORDER BY anchors DESC',
  );

  return {
    ok: true,
    summary: {
      blocks: Number(summary?.blocks ?? 0),
      txs: Number(summary?.txs ?? 0),
      assets: Number(summary?.assets ?? 0),
      evidences: Number(summary?.evidences ?? 0),
      amendments: Number(summary?.amendments ?? 0),
      height: Number(summary?.height ?? 0),
      lastBlockAt: toIsoTime(summary?.lastBlockAt),
      avgTxPerBlock: summary?.avgTxPerBlock === null ? 0 : Number(summary?.avgTxPerBlock),
      activeOrgs: Number(summary?.activeOrgs ?? 0),
    },
    funnel,
    orgs: orgs.map((row) => ({
      org: row.actor_org,
      role: row.actor_role,
      txCount: Number(row.tx_count),
      firstTxAt: toIsoTime(row.first_tx_at),
      lastTxAt: toIsoTime(row.last_tx_at),
    })),
    countries: countries.map((row) => ({ country: row.country, assets: Number(row.assets) })),
    docTypes: docTypes.map((row) => ({ docType: row.doc_type, anchors: Number(row.anchors) })),
    recentBlocks: recentBlocks.map((row) => ({
      height: Number(row.height),
      hash: row.block_hash,
      timestamp: toIsoTime(row.block_time),
      proposer: row.proposer,
      txCount: row.tx_count,
      votes: row.vote_count,
    })),
  };
}

/* ------------------------------ 资产 ------------------------------ */

export async function listAssets({ q = '', stage = '', limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (q) {
    where.push('(asset_id LIKE ? OR name LIKE ? OR origin LIKE ? OR batch_no LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (stage) {
    where.push('current_stage = ?');
    params.push(stage);
  }
  params.push(Math.min(Number(limit) || 100, 500));

  const rows = await dbQuery(
    `SELECT * FROM assets ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC LIMIT ?`,
    params,
  );
  return { ok: true, total: rows.length, assets: rows.map(mapAsset) };
}

export async function assetTrace(assetId) {
  const [asset] = await dbQuery('SELECT * FROM assets WHERE asset_id = ?', [assetId]);
  if (!asset) return { ok: false, error: `商品 ${assetId} 不在索引库中` };

  const stages = await dbQuery(
    'SELECT * FROM asset_stages WHERE asset_id = ? ORDER BY stage_time ASC, id ASC',
    [assetId],
  );
  const evidences = await dbQuery(
    'SELECT * FROM evidence_anchors WHERE asset_id = ? ORDER BY anchored_at ASC, id ASC',
    [assetId],
  );
  const amendments = await dbQuery(
    'SELECT * FROM asset_amendments WHERE asset_id = ? ORDER BY amended_at ASC, id ASC',
    [assetId],
  );
  const txs = await dbQuery(
    'SELECT * FROM chain_txs WHERE asset_id = ? ORDER BY height ASC, seq_in_block ASC',
    [assetId],
  );

  return {
    ok: true,
    asset: mapAsset(asset),
    stages: stages.map(mapStage),
    evidences: evidences.map((row) => ({
      evidenceHash: row.evidence_hash,
      docType: row.doc_type,
      docNo: row.doc_no,
      issuer: row.issuer,
      submitter: row.submitter,
      nodeId: row.node_id,
      timestamp: toIsoTime(row.anchored_at),
      txId: row.tx_id,
      note: row.note,
      blockHeight: row.block_height === null ? null : Number(row.block_height),
    })),
    amendments: amendments.map((row) => ({
      field: row.field_name,
      from: row.old_value,
      to: row.new_value,
      reason: row.reason,
      by: row.amended_by,
      nodeId: row.node_id,
      timestamp: toIsoTime(row.amended_at),
      txId: row.tx_id,
    })),
    txs: txs.map(mapTx),
  };
}

/* ------------------------------ 区块 ------------------------------ */

export async function listBlocks({ limit = 20, offset = 0 } = {}) {
  const rows = await dbQuery(
    `SELECT height, block_hash, prev_hash, block_time, proposer, tx_count, tx_root, state_root, vote_count, header_round
       FROM chain_blocks ORDER BY height DESC LIMIT ? OFFSET ?`,
    [Math.min(Number(limit) || 20, 200), Number(offset) || 0],
  );
  const [total] = await dbQuery('SELECT COUNT(*) AS total FROM chain_blocks');
  return {
    ok: true,
    total: Number(total?.total ?? 0),
    blocks: rows.map((row) => ({
      height: Number(row.height),
      hash: row.block_hash,
      prevHash: row.prev_hash,
      timestamp: toIsoTime(row.block_time),
      proposer: row.proposer,
      txCount: row.tx_count,
      txRoot: row.tx_root,
      stateRoot: row.state_root,
      votes: row.vote_count,
      round: row.header_round,
    })),
  };
}

export async function blockDetail(height) {
  const [block] = await dbQuery('SELECT * FROM chain_blocks WHERE height = ?', [height]);
  if (!block) return { ok: false, error: `区块 ${height} 不在索引库中` };
  const txs = await dbQuery('SELECT * FROM chain_txs WHERE height = ? ORDER BY seq_in_block ASC', [height]);
  return {
    ok: true,
    block: {
      height: Number(block.height),
      hash: block.block_hash,
      prevHash: block.prev_hash,
      chainId: block.chain_id,
      timestamp: toIsoTime(block.block_time),
      proposer: block.proposer,
      txCount: block.tx_count,
      txRoot: block.tx_root,
      stateRoot: block.state_root,
      networkHash: block.network_hash,
      round: block.header_round,
      votes: block.vote_count,
      indexedAt: toIsoTime(block.indexed_at),
    },
    transactions: txs.map(mapTx),
  };
}

/* ------------------------------ 存证 ------------------------------ */

export async function evidenceLookup(hash) {
  const rows = await dbQuery('SELECT * FROM evidence_anchors WHERE evidence_hash = ? ORDER BY anchored_at ASC', [hash]);
  return {
    ok: true,
    hash,
    anchored: rows.length > 0,
    count: rows.length,
    anchors: rows.map((row) => ({
      assetId: row.asset_id,
      docType: row.doc_type,
      docNo: row.doc_no,
      issuer: row.issuer,
      submitter: row.submitter,
      nodeId: row.node_id,
      timestamp: toIsoTime(row.anchored_at),
      txId: row.tx_id,
      note: row.note,
      blockHeight: row.block_height === null ? null : Number(row.block_height),
    })),
  };
}

/* --------------------------- 演示查询 ----------------------------- */

const NAMED_QUERIES = {
  stage_funnel: {
    title: '六环节到达率',
    description: '每个环节有多少商品到达——一眼看出卡在哪一步',
    sql: `SELECT stage_code, stage_name, asset_count
            FROM v_stage_funnel
           ORDER BY FIELD(stage_code, 'ORIGIN','TRANSPORT','CUSTOMS','BONDED','DISTRIBUTION','RETAIL')`,
  },
  org_activity: {
    title: '联盟成员上链活跃度',
    description: '按组织统计提交的交易笔数，验证"多方共同记账"',
    sql: `SELECT actor_org, actor_role, tx_count, first_tx_at, last_tx_at
            FROM v_org_activity
           ORDER BY tx_count DESC`,
  },
  country_dist: {
    title: '原产国分布',
    description: '商品档案按原产国聚合，跨境业务的地域结构',
    sql: `SELECT COALESCE(NULLIF(origin_country, ''), '未标注') AS country,
                  COUNT(*) AS assets,
                  ROUND(AVG(price), 2) AS avg_price
             FROM assets
            GROUP BY country
            ORDER BY assets DESC`,
  },
  doc_types: {
    title: '单证类型分布',
    description: '链上存证的单证有哪几类、各多少份',
    sql: `SELECT doc_type, COUNT(*) AS anchors, COUNT(DISTINCT asset_id) AS related_assets
            FROM evidence_anchors
           GROUP BY doc_type
           ORDER BY anchors DESC`,
  },
  stale_assets: {
    title: '流转停滞的商品',
    description: '最后一个环节距今超过一天的批次，业务上需要跟进',
    sql: `SELECT a.asset_id, a.name, a.current_stage,
                  MAX(s.stage_time) AS last_stage_at,
                  TIMESTAMPDIFF(HOUR, MAX(s.stage_time), UTC_TIMESTAMP()) AS idle_hours
             FROM assets a
             JOIN asset_stages s ON s.asset_id = a.asset_id
            GROUP BY a.asset_id, a.name, a.current_stage
           HAVING idle_hours >= 24
            ORDER BY idle_hours DESC`,
  },
  amendment_audit: {
    title: '更正留痕审计',
    description: '谁把哪个字段从什么改成了什么，全部可追溯',
    sql: `SELECT a.asset_id, m.field_name, m.old_value, m.new_value,
                  m.reason, m.amended_by, m.amended_at, m.tx_id
             FROM asset_amendments m
             JOIN assets a ON a.asset_id = m.asset_id
            ORDER BY m.amended_at DESC`,
  },
  block_rhythm: {
    title: '出块节奏',
    description: '每块的交易数与共识票数，观察 PBFT 的 4/5 阈值',
    sql: `SELECT height, block_time, proposer, tx_count, vote_count,
                  ROUND(TIMESTAMPDIFF(MICROSECOND, LAG(block_time) OVER (ORDER BY height), block_time) / 1000) AS gap_ms
             FROM chain_blocks
            ORDER BY height DESC
            LIMIT 20`,
  },
};

export function namedQueries() {
  return Object.entries(NAMED_QUERIES).map(([name, item]) => ({
    name,
    title: item.title,
    description: item.description,
  }));
}

export async function runNamedQuery(name, { limit = 100 } = {}) {
  const query = NAMED_QUERIES[name];
  if (!query) return { ok: false, error: `未定义的查询：${name}` };

  const startedAt = Date.now();
  // 只允许单条 SELECT，且必须命中白名单，避免把接口变成 SQL 执行器
  const sql = query.sql.trim().replace(/;$/, '');
  if (!/^SELECT\b/i.test(sql) || sql.includes(';')) {
    return { ok: false, error: '仅允许执行白名单内的只读查询' };
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const rows = await dbQuery(`SELECT * FROM (${sql}) AS demo_result LIMIT ?`, [safeLimit]);
  return {
    ok: true,
    name,
    title: query.title,
    description: query.description,
    sql,
    limit: safeLimit,
    rows: rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]),
      ),
    ),
    costMs: Date.now() - startedAt,
  };
}

export { isReady };
