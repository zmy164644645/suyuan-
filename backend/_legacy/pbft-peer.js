/**
 * 【存档】第一版自研联盟链节点（PBFT 共识）
 * ------------------------------------------------------------------
 * 已于 Hardhat 改造中退役，不再参与运行，仅作技术演进对照保留：
 *   · 每个节点各持一份链上账本（chain.json）+ 世界状态重放
 *   · 三阶段 PBFT（Propose / Prepare / Commit），n=5 时 f=1、阈值 4 票
 *   · 节点间通过 /p2p/* 广播交易、提议、投票、提交、追块
 *
 * 现役实现见 backend/evm/peer.js（同一套 HTTP 接口，底层换成 Hardhat EVM）。
 */

/**
 * 联盟链节点（Peer）
 * ------------------------------------------------------------------
 * 每个联盟成员运行一个独立进程，对外同时提供两类接口：
 *   /api/*   业务接口（提交交易、查询溯源、审计校验）—— 演示与网关调用
 *   /p2p/*   节点间接口（交易广播、区块提议、投票、提交、同步）—— 内网互通
 *
 * 共识算法：简化 PBFT（实用拜占庭容错），三阶段
 *   ① Propose  轮值主节点打包交易、签名、广播区块提案
 *   ② Prepare  其余节点独立校验区块（7 道校验），通过则签名投票回传
 *   ③ Commit   主节点集齐 ⌊2n/3⌋+1 票 → 附共识证书广播提交，各节点落账
 *
 * n=5 时：f = ⌊(n-1)/3⌋ = 1，即容忍 1 个节点作恶或宕机，需 4 票达成共识。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { sign, hashObject } from '../core/crypto.js';
import { createTx, verifyTx } from '../core/transaction.js';
import {
  genesisBlock,
  validateBlock,
  verifyChain,
  hashHeader,
  voteDigest,
  quorumOf,
  faultTolerance,
  networkHashOf,
} from '../core/chain.js';
import { createState, applyBlock, stateRootOf, replay } from '../core/state.js';
import { buildMerkle } from '../core/merkle.js';
import { applyTx, queryAsset, queryAssets, queryEvidence, STAGES } from '../../contracts/index.js';

const MAX_BODY = 4 * 1024 * 1024;

async function requestJson(url, { method = 'GET', body, timeout = 3000 } = {}) {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data, ok: response.ok };
  } catch (error) {
    return { status: 0, data: null, ok: false, error: error.message };
  }
}

export class Peer {
  constructor({ network, member, members, keyPair, dataDir, log = console.log }) {
    this.network = network;
    this.member = member;
    this.members = [...members].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    this.keyPair = keyPair;
    this.dataDir = dataDir;
    this.chainFile = path.join(dataDir, 'chain.json');
    // 可信快照：每次成功落块后刷新，用来兜底"篡改演示后直接关掉程序"导致的坏账本
    this.chainBackupFile = path.join(dataDir, 'chain.backup.json');
    this.log = log;

    this.nodeId = member.nodeId;
    this.privateKey = keyPair.privateKey;
    this.publicKey = keyPair.publicKey;
    this.address = member.address;
    this.networkHash = networkHashOf(this.members);

    this.consensusCfg = network.consensus;
    this.maxBlockTxs = this.consensusCfg.maxBlockTxs ?? 64;
    this.quorum = quorumOf(this.members.length);
    this.faultTolerance = faultTolerance(this.members.length);

    this.chain = [];
    this.state = createState();
    this.stateRoot = stateRootOf(this.state);
    this.mempool = new Map();
    this.rejected = [];
    this.txIndex = new Map();
    this.round = 0;
    this.pending = null;
    this.consensusBusy = false;
    this.votedHeight = -1;
    this.invalid = false;
    this.autoRepair = true;
    this.repairAttempts = 0;
    this.lastVerifiedAt = null;
    this.syncing = false;
    this.proposeTimer = null;
    this.stats = { proposed: 0, committed: 0, rejectedTx: 0, syncCount: 0 };
    this.startedAt = Date.now();
  }

  /* ---------------------------------------------------------------- */
  /* 启动                                                              */
  /* ---------------------------------------------------------------- */
  async start() {
    this.loadChain();
    await this.listen();
    this.startLoops();
    this.log(
      `[${this.nodeId}] ${this.member.name} 已启动 :${this.member.port} | 高度 ${this.height} | 共识阈值 ${this.quorum}/${this.members.length} | 容错 f=${this.faultTolerance}`,
    );
    return this;
  }

  get peers() {
    return this.members.filter((m) => m.nodeId !== this.nodeId);
  }

  get head() {
    return this.chain[this.chain.length - 1];
  }

  get height() {
    return this.chain.length - 1;
  }

  get leaderIndex() {
    return (this.height + this.round) % this.members.length;
  }

  get leader() {
    return this.members[this.leaderIndex];
  }

  get isLeader() {
    return this.leader.nodeId === this.nodeId;
  }

  peerUrl(member, routePath) {
    return `http://${member.host}:${member.port}${routePath}`;
  }

  /** 向联盟内其余节点广播（不等待响应，失败不影响本地流程） */
  broadcast(routePath, body) {
    for (const peer of this.peers) {
      requestJson(this.peerUrl(peer, routePath), { method: 'POST', body, timeout: 2500 }).catch(() => {});
    }
  }

  /** 读取账本文件（损坏或为空返回 null） */
  readLedger(file) {
    try {
      if (!fs.existsSync(file)) return null;
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(saved?.blocks) && saved.blocks.length ? saved.blocks : null;
    } catch {
      return null;
    }
  }

  /** 当前内存账本是否完整可信：哈希链 + 出块签名 + 共识证书 + 状态根全部通过 */
  ledgerTrusted(blocks = this.chain) {
    if (!Array.isArray(blocks) || !blocks.length) return false;
    const report = verifyChain(blocks, this.members);
    if (!report.valid) return false;
    return blocks.length === 1 || report.stateRoot === this.stateRoot;
  }

  /**
   * 从可信快照回滚。
   * 典型场景：演示"篡改"后没点"从联盟同步恢复"就关掉程序，链上数据已落盘为坏数据。
   * 返回是否回滚成功。
   */
  rollbackToSnapshot() {
    const snapshot = this.readLedger(this.chainBackupFile);
    if (!snapshot) return false;
    this.chain = snapshot;
    this.rebuildState();
    if (!this.ledgerTrusted()) return false;
    this.invalid = false;
    this.repairAttempts = 0;
    this.save({ backup: false });
    this.log(`[${this.nodeId}] 已从可信快照回滚：高度 ${this.height}，交易 ${this.state.meta.txCount} 笔`);
    return true;
  }

  /** 重建创世块（兜底：本地无可信副本、联盟内也拿不到时，保证系统仍可运行） */
  resetToGenesis(reason) {
    this.chain = [genesisBlock(this.network)];
    this.state = createState();
    this.stateRoot = stateRootOf(this.state);
    this.txIndex.clear();
    this.mempool.clear();
    this.invalid = false;
    this.repairAttempts = 0;
    this.save({ backup: false });
    this.log(`[${this.nodeId}] ${reason}，已重建创世块（高度 0）；如需演示数据请执行 npm run seed`);
  }

  loadChain() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const primary = this.readLedger(this.chainFile);

    if (primary) {
      this.chain = primary;
      this.rebuildState();
      if (this.ledgerTrusted()) {
        this.invalid = false;
        this.log(`[${this.nodeId}] 从本地账本恢复：高度 ${this.height}，交易 ${this.state.meta.txCount} 笔`);
        this.writeBackup();
        return;
      }

      // 本地账本被改坏了，先拿可信快照兜底（不会被篡改后的状态污染）
      this.log(`[${this.nodeId}] 本地账本校验未通过，尝试可信快照回滚…`);
      if (this.rollbackToSnapshot()) return;

      this.invalid = true;
      const firstError = verifyChain(this.chain, this.members).errors[0]?.error ?? '结构异常';
      this.log(`[${this.nodeId}] 本地账本校验失败（${firstError}），将向联盟请求同步`);
      return;
    }

    this.chain = [genesisBlock(this.network)];
    this.state = createState();
    this.stateRoot = stateRootOf(this.state);
    this.invalid = false;
    this.save({ backup: false });
  }

  rebuildState() {
    this.txIndex.clear();
    this.chain.forEach((block, blockIndex) => {
      block.transactions.forEach((tx, txIndex) => {
        this.txIndex.set(tx.txId, { height: block.header.height, blockHash: block.hash, index: txIndex, blockIndex });
      });
    });
    try {
      this.state = replay(this.chain);
      this.stateRoot = stateRootOf(this.state);
      this.invalid = false;
    } catch (error) {
      this.state = createState();
      this.stateRoot = stateRootOf(this.state);
      this.invalid = true;
      this.log(`[${this.nodeId}] 状态重放失败：${error.message}`);
    }
  }

  save({ backup = true } = {}) {
    const tmp = `${this.chainFile}.tmp`;
    const payload = { chainId: this.network.chainId, nodeId: this.nodeId, savedAt: new Date().toISOString(), blocks: this.chain };
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, this.chainFile);
    // 只有账本确认可信时才刷新快照，避免把篡改后的内容当成"好副本"
    if (backup && !this.invalid) this.writeBackup();
  }

  writeBackup() {
    try {
      const tmp = `${this.chainBackupFile}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ chainId: this.network.chainId, nodeId: this.nodeId, savedAt: new Date().toISOString(), trusted: true, blocks: this.chain }),
      );
      fs.renameSync(tmp, this.chainBackupFile);
    } catch (error) {
      this.log(`[${this.nodeId}] 可信快照写入失败：${error.message}`);
    }
  }

  /* ---------------------------------------------------------------- */
  /* HTTP 服务                                                         */
  /* ---------------------------------------------------------------- */
  async listen() {
    this.server = http.createServer((req, res) => this.handle(req, res));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.member.port, '127.0.0.1', resolve);
    });
  }

  startLoops() {
    this.syncTimer = setInterval(() => this.syncCycle(), this.consensusCfg.syncIntervalMs ?? 5000);
    this.syncTimer.unref?.();
  }

  json(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }

  async readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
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

  async handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host ?? '127.0.0.1'}`);
    const route = url.pathname;
    const method = req.method;

    try {
      if (method === 'GET' && route === '/api/status') return this.json(res, 200, this.status());
      if (method === 'GET' && route === '/api/blocks') return this.json(res, 200, this.listBlocks(url));
      if (method === 'GET' && route === '/api/mempool') return this.json(res, 200, { size: this.mempool.size, txs: [...this.mempool.values()] });
      if (method === 'GET' && route === '/api/assets') return this.json(res, 200, { nodeId: this.nodeId, assets: queryAssets(this.state) });
      if (method === 'GET' && route.startsWith('/api/asset/')) {
        const assetId = decodeURIComponent(route.slice('/api/asset/'.length));
        const asset = queryAsset(this.state, assetId);
        return this.json(res, asset ? 200 : 404, asset ? { nodeId: this.nodeId, asset } : { error: '商品不存在' });
      }
      if (method === 'GET' && route.startsWith('/api/evidence/')) {
        const hash = decodeURIComponent(route.slice('/api/evidence/'.length));
        const anchors = queryEvidence(this.state, hash);
        return this.json(res, 200, { nodeId: this.nodeId, hash, anchors });
      }
      if (method === 'GET' && route.startsWith('/api/tx/')) {
        const txId = route.slice('/api/tx/'.length);
        const located = this.findTx(txId);
        return this.json(res, located ? 200 : 404, located ?? { error: '交易不存在' });
      }
      if (method === 'GET' && route.startsWith('/api/block/')) {
        const height = Number(route.slice('/api/block/'.length));
        const block = this.chain[height];
        return this.json(res, block ? 200 : 404, block ? this.blockView(block) : { error: '区块不存在' });
      }
      if (method === 'GET' && route === '/api/verify') return this.json(res, 200, this.verifyIntegrity());
      if (method === 'POST' && route === '/api/tx') {
        const body = await this.readBody(req);
        return this.json(res, 200, this.submitTx(body));
      }
      if (method === 'POST' && route === '/api/tamper') {
        const body = await this.readBody(req);
        return this.json(res, 200, this.tamper(body));
      }
      if (method === 'POST' && route === '/api/restore') {
        this.autoRepair = true;
        const report = await this.fullSync();
        return this.json(res, 200, report);
      }

      /* ---------------- P2P ---------------- */
      if (method === 'POST' && route === '/p2p/tx') {
        const body = await this.readBody(req);
        return this.json(res, 200, this.receiveTx(body.tx));
      }
      if (method === 'POST' && route === '/p2p/propose') {
        const body = await this.readBody(req);
        return this.json(res, 200, this.receiveProposal(body.block, body.round));
      }
      if (method === 'POST' && route === '/p2p/commit') {
        const body = await this.readBody(req);
        return this.json(res, 200, this.receiveCommit(body.block));
      }
      if (method === 'POST' && route === '/p2p/round') {
        const body = await this.readBody(req);
        this.round = Math.max(this.round, Number(body.round) || 0);
        return this.json(res, 200, { ok: true, round: this.round });
      }
      if (method === 'GET' && route === '/p2p/blocks') {
        const from = Number(url.searchParams.get('from') ?? 1);
        const to = Number(url.searchParams.get('to') ?? 100000);
        return this.json(res, 200, { nodeId: this.nodeId, blocks: this.chain.slice(from, to + 1) });
      }
      if (method === 'GET' && route === '/p2p/ping') return this.json(res, 200, { ok: true, nodeId: this.nodeId });

      return this.json(res, 404, { error: `未定义的接口 ${method} ${route}` });
    } catch (error) {
      this.log(`[${this.nodeId}] 处理 ${method} ${route} 异常：${error?.stack ?? error}`);
      return this.json(res, 500, { error: error.message });
    }
  }

  /* ---------------------------------------------------------------- */
  /* 视图                                                              */
  /* ---------------------------------------------------------------- */
  status() {
    const recent = this.chain.slice(-20);
    const intervals = [];
    for (let i = 1; i < recent.length; i += 1) {
      intervals.push(new Date(recent[i].header.timestamp) - new Date(recent[i - 1].header.timestamp));
    }
    const avgBlockMs = intervals.length ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) : 0;

    return {
      nodeId: this.nodeId,
      name: this.member.name,
      org: this.member.org,
      role: this.member.role,
      roleName: this.member.roleName,
      color: this.member.color,
      address: this.address,
      port: this.member.port,
      uptimeMs: Date.now() - this.startedAt,
      height: this.height,
      head: this.head
        ? {
            hash: this.head.hash,
            prevHash: this.head.header.prevHash,
            timestamp: this.head.header.timestamp,
            proposer: this.head.header.proposer,
            txRoot: this.head.header.txRoot,
            stateRoot: this.head.header.stateRoot,
            txCount: this.head.header.txCount,
          }
        : null,
      stateRoot: this.stateRoot,
      headStateRoot: this.head?.header.stateRoot ?? null,
      stateConsistent: (this.head?.header.stateRoot ?? this.stateRoot) === this.stateRoot,
      txCount: this.state.meta.txCount,
      assetCount: Object.keys(this.state.assets).length,
      evidenceCount: Object.keys(this.state.anchors).length,
      invalid: this.invalid,
      autoRepair: this.autoRepair,
      lastVerifiedAt: this.lastVerifiedAt,
      consensus: {
        algorithm: this.consensusCfg.algorithm,
        round: this.round,
        leader: this.leader.nodeId,
        leaderName: this.leader.name,
        isLeader: this.isLeader,
        quorum: this.quorum,
        memberCount: this.members.length,
        faultTolerance: this.faultTolerance,
        pendingVotes: this.pending ? this.pending.votes.size : 0,
        lastBlockVotes: this.head?.certificate?.votes?.length ?? 0,
        avgBlockMs,
      },
      mempool: this.mempool.size,
      rejected: this.rejected.slice(0, 8),
      stats: this.stats,
      chainId: this.network.chainId,
    };
  }

  blockView(block) {
    const leaves = block.transactions.map((tx) => tx.txId);
    return {
      ...block,
      merkle: buildMerkle(leaves),
      voters: block.certificate?.votes?.map((v) => v.voter) ?? [],
    };
  }

  listBlocks(url) {
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 20), 200);
    const order = url.searchParams.get('order') ?? 'desc';
    const blocks = order === 'asc' ? this.chain.slice(0, limit) : this.chain.slice(-limit).reverse();
    return {
      nodeId: this.nodeId,
      height: this.height,
      blocks: blocks.map((block) => ({
        height: block.header.height,
        hash: block.hash,
        prevHash: block.header.prevHash,
        timestamp: block.header.timestamp,
        proposer: block.header.proposer,
        txCount: block.header.txCount,
        stateRoot: block.header.stateRoot,
        txRoot: block.header.txRoot,
        votes: block.certificate?.votes?.length ?? 0,
        round: block.certificate?.round ?? block.header.round ?? 0,
        transactions: block.transactions.map((tx) => ({
          txId: tx.txId,
          type: tx.type,
          assetId: tx.assetId,
          stage: tx.stage,
          actor: tx.actor,
        })),
      })),
    };
  }

  findTx(txId) {
    const located = this.txIndex.get(txId);
    if (!located) return null;
    const block = this.chain[located.blockIndex];
    return {
      nodeId: this.nodeId,
      tx: block.transactions[located.index],
      block: { height: located.height, hash: located.blockHash, timestamp: block.header.timestamp, proposer: block.header.proposer },
      merkleProof: buildMerkle(block.transactions.map((t) => t.txId)),
    };
  }

  /* ---------------------------------------------------------------- */
  /* 交易提交                                                          */
  /* ---------------------------------------------------------------- */
  submitTx({ type, assetId, stage, payload, evidenceHash, timestamp }) {
    if (!type || !assetId) return { ok: false, error: '缺少 type 或 assetId' };
    const tx = createTx({
      member: this.member,
      privateKey: this.privateKey,
      type,
      assetId,
      stage,
      payload,
      evidenceHash,
      timestamp,
    });

    const check = verifyTx(tx, this.members);
    if (!check.ok) return { ok: false, error: check.error };

    if (this.txIndex.has(tx.txId)) {
      return { ok: false, code: 'E_DUPLICATE', error: '该交易已存在于账本中（交易去重）' };
    }

    // 本地预执行：合约不通过则直接拒绝，不进入交易池（省去一次无效共识）
    const draft = structuredClone(this.state);
    const result = applyTx(draft, tx);
    if (!result.ok) {
      this.recordReject(tx, result.code, result.error);
      return { ok: false, code: result.code, error: result.error, signer: this.member.name };
    }

    this.mempool.set(tx.txId, tx);
    this.broadcast('/p2p/tx', { tx });
    this.schedulePropose();
    return {
      ok: true,
      txId: tx.txId,
      signer: { nodeId: this.nodeId, name: this.member.name, org: this.member.org, role: this.member.role },
      mempool: this.mempool.size,
      message: '交易已签名并广播，等待共识出块',
    };
  }

  receiveTx(tx) {
    if (!tx?.txId) return { ok: false, error: '交易为空' };
    if (this.txIndex.has(tx.txId) || this.mempool.has(tx.txId)) return { ok: true, duplicate: true };
    const check = verifyTx(tx, this.members);
    if (!check.ok) {
      this.recordReject(tx, 'E_TX_INVALID', check.error);
      return { ok: false, error: check.error };
    }
    const draft = structuredClone(this.state);
    const result = applyTx(draft, tx);
    if (!result.ok) {
      this.recordReject(tx, result.code, result.error);
      return { ok: false, code: result.code, error: result.error };
    }
    this.mempool.set(tx.txId, tx);
    this.schedulePropose();
    return { ok: true, mempool: this.mempool.size };
  }

  recordReject(tx, code, message) {
    this.stats.rejectedTx += 1;
    this.rejected.unshift({
      txId: tx?.txId ?? null,
      type: tx?.type ?? null,
      assetId: tx?.assetId ?? null,
      stage: tx?.stage ?? null,
      actor: tx?.actor?.org ?? null,
      code,
      error: message,
      at: new Date().toISOString(),
    });
    this.rejected = this.rejected.slice(0, 50);
  }

  /* ---------------------------------------------------------------- */
  /* 共识：Propose                                                     */
  /* ---------------------------------------------------------------- */
  schedulePropose() {
    if (this.proposeTimer) return;
    this.proposeTimer = setTimeout(() => {
      this.proposeTimer = null;
      this.propose();
    }, this.consensusCfg.proposeDelayMs ?? 300);
    this.proposeTimer.unref?.();
  }

  async propose() {
    if (!this.isLeader || this.consensusBusy) return;
    // 本地账本待修复时不参与出块，避免把坏状态继续扩散
    if (this.invalid) return;
    const candidates = [...this.mempool.values()]
      .sort((a, b) => a.txId.localeCompare(b.txId))
      .slice(0, this.maxBlockTxs);
    if (!candidates.length) return;

    this.consensusBusy = true;
    const height = this.height + 1;
    const nextState = structuredClone(this.state);
    const accepted = [];
    for (const tx of candidates) {
      try {
        applyBlock(nextState, { transactions: [tx] });
        accepted.push(tx);
      } catch (error) {
        this.mempool.delete(tx.txId);
        this.recordReject(tx, error.code ?? 'E_CONTRACT', error.message);
      }
    }
    if (!accepted.length) {
      this.consensusBusy = false;
      return;
    }

    const header = {
      chainId: this.network.chainId,
      chainName: this.network.chainName,
      height,
      prevHash: this.head.hash,
      timestamp: new Date().toISOString(),
      proposer: this.nodeId,
      txRoot: buildMerkle(accepted.map((tx) => tx.txId)).root,
      stateRoot: stateRootOf(nextState),
      txCount: accepted.length,
      round: this.round,
      networkHash: this.networkHash,
    };
    const block = {
      header,
      hash: hashHeader(header),
      signature: sign(this.privateKey, hashHeader(header)),
      certificate: null,
      transactions: accepted,
    };

    const selfVote = {
      voter: this.nodeId,
      signature: sign(this.privateKey, voteDigest(height, block.hash, this.round, this.nodeId)),
      timestamp: new Date().toISOString(),
    };
    this.pending = { block, votes: new Map([[this.nodeId, selfVote]]), startedAt: Date.now() };
    this.stats.proposed += 1;
    this.votedHeight = height;

    const responses = await Promise.all(
      this.peers.map((peer) => requestJson(this.peerUrl(peer, '/p2p/propose'), { method: 'POST', body: { block, round: this.round }, timeout: 2500 })),
    );
    responses.forEach((response, index) => {
      const voter = this.peers[index].nodeId;
      const data = response.data;
      if (!response.ok || !data?.ok) {
        this.log(`[${this.nodeId}] ${voter} 拒绝提案：${data?.reason ?? response.error ?? '无响应'}（HTTP ${response.status}）`);
        return;
      }
      if (data.vote && this.pending) this.pending.votes.set(voter, data.vote);
    });

    return this.checkQuorum();
  }

  /* ---------------------------------------------------------------- */
  /* 共识：Prepare / Commit                                            */
  /* ---------------------------------------------------------------- */
  receiveProposal(block, round) {
    if (!block?.header) return { ok: false, reason: '提案为空' };
    const height = block.header.height;

    if (height <= this.height) return { ok: true, stale: true, reason: `已确认更高区块（本地高度 ${this.height}）` };
    if (height > this.height + 1) return { ok: false, reason: `高度断层，本地 ${this.height}，提案 ${height}，需先同步` };
    if (height <= this.votedHeight) return { ok: false, reason: `本轮高度 ${height} 已投过票，拒绝重复投票` };

    const check = validateBlock(block, this.head, this.state, this.members, { requireCertificate: false });
    if (!check.ok) {
      this.log(`[${this.nodeId}] 提案校验失败：${check.error}`);
      return { ok: false, reason: `区块校验失败：${check.error}`, code: check.code };
    }

    this.round = Math.max(this.round, Number(round) || 0);
    this.votedHeight = height;
    return {
      ok: true,
      voter: this.nodeId,
      vote: {
        voter: this.nodeId,
        signature: sign(this.privateKey, voteDigest(height, block.hash, this.round, this.nodeId)),
        timestamp: new Date().toISOString(),
      },
    };
  }

  async checkQuorum() {
    const pending = this.pending;
    if (!pending) return;
    if (pending.votes.size >= this.quorum) {
      await this.commitBlock(pending.block, [...pending.votes.values()]);
      return;
    }
    if (Date.now() - pending.startedAt > (this.consensusCfg.roundTimeoutMs ?? 6000)) {
      this.log(`[${this.nodeId}] 共识超时（${pending.votes.size}/${this.quorum} 票），切换轮次 ${this.round} → ${this.round + 1}`);
      this.round += 1;
      this.pending = null;
      this.consensusBusy = false;
      this.broadcast('/p2p/round', { round: this.round });
      this.schedulePropose();
      return;
    }
    setTimeout(() => this.checkQuorum(), 400).unref?.();
  }

  async commitBlock(block, votes) {
    const signed = { ...block, certificate: { algorithm: 'PBFT', round: block.header.round, quorum: this.quorum, votes } };
    if (signed.header.height !== this.height + 1) {
      this.pending = null;
      this.consensusBusy = false;
      return;
    }
    const check = validateBlock(signed, this.head, this.state, this.members);
    if (!check.ok) {
      this.log(`[${this.nodeId}] 本地落账校验失败：${check.error}`);
      this.pending = null;
      this.consensusBusy = false;
      return;
    }
    this.appendBlock(signed, check.state);
    this.pending = null;
    this.consensusBusy = false;
    this.round = 0;
    this.stats.committed += 1;
    this.log(
      `[${this.nodeId}] ▲ 出块 #${signed.header.height} | ${signed.transactions.length} 笔交易 | 主节点 ${signed.header.proposer} | ${votes.length}/${this.members.length} 票`,
    );
    this.broadcast('/p2p/commit', { block: signed });
  }

  receiveCommit(block) {
    if (!block?.header) return { ok: false, error: '提交包为空' };
    if (block.header.height <= this.height) return { ok: true, duplicate: true };
    if (block.header.height !== this.height + 1) return { ok: false, error: '高度断层，等待同步' };
    const check = validateBlock(block, this.head, this.state, this.members);
    if (!check.ok) {
      this.log(`[${this.nodeId}] 拒绝提交块 #${block.header.height}：${check.error}`);
      return { ok: false, error: check.error };
    }
    this.appendBlock(block, check.state);
    return { ok: true };
  }

  appendBlock(block, nextState) {
    this.chain.push(block);
    this.state = nextState;
    this.stateRoot = stateRootOf(this.state);
    block.transactions.forEach((tx, index) => {
      this.mempool.delete(tx.txId);
      this.txIndex.set(tx.txId, {
        height: block.header.height,
        blockHash: block.hash,
        index,
        blockIndex: this.chain.length - 1,
      });
    });
    this.save();
  }

  /* ---------------------------------------------------------------- */
  /* 同步与自愈                                                        */
  /* ---------------------------------------------------------------- */
  async syncCycle() {
    if (this.syncing) return;
    this.syncing = true;
    try {
      this.verifyIntegrity();
      const statuses = (
        await Promise.all(this.peers.map((peer) => requestJson(this.peerUrl(peer, '/api/status'), { timeout: 1500 })))
      )
        .map((response) => (response.ok && response.data?.nodeId ? response.data : null))
        .filter(Boolean);

      // 只从"自检通过"的节点同步，避免在坏节点之间来回搬数据
      const healthy = statuses.filter((item) => !item.invalid);
      const best = healthy.reduce((acc, item) => (!acc || item.height > acc.height ? item : acc), null);

      if (this.invalid && this.autoRepair) {
        this.repairAttempts += 1;
        this.log(`[${this.nodeId}] 本地账本校验失败，尝试从联盟同步恢复（第 ${this.repairAttempts} 次）…`);
        const repaired = await this.fullSync();
        if (repaired?.restored) {
          this.repairAttempts = 0;
        } else if (this.repairAttempts >= 4) {
          // 联盟内也拿不到可信副本：先回滚快照，再退化为重建创世块，保证系统始终可用
          if (!this.rollbackToSnapshot()) this.resetToGenesis('联盟内暂无可信副本');
        }
      } else if (!this.invalid && best && best.height > this.height) {
        await this.pullBlocks(best, this.height + 1);
      }

      if (!this.invalid && this.isLeader && this.mempool.size && !this.consensusBusy && !this.pending) {
        this.schedulePropose();
      }
    } catch (error) {
      this.log(`[${this.nodeId}] 同步异常：${error.message}`);
    } finally {
      this.syncing = false;
    }
  }

  async pullBlocks(source, from) {
    const member = this.members.find((m) => m.nodeId === source.nodeId);
    if (!member) return;
    const response = await requestJson(this.peerUrl(member, `/p2p/blocks?from=${from}`), { timeout: 4000 });
    if (!response.ok || !Array.isArray(response.data?.blocks)) return;

    let state = this.state;
    let appended = 0;
    for (const block of response.data.blocks) {
      const check = validateBlock(block, this.chain[this.chain.length - 1], state, this.members);
      if (!check.ok) {
        this.log(`[${this.nodeId}] 同步块 #${block?.header?.height} 校验失败：${check.error}`);
        await this.fullSync();
        return;
      }
      this.chain.push(block);
      this.state = check.state;
      state = check.state;
      block.transactions.forEach((tx, index) => {
        this.txIndex.set(tx.txId, { height: block.header.height, blockHash: block.hash, index, blockIndex: this.chain.length - 1 });
      });
      appended += 1;
    }
    if (appended) {
      this.stateRoot = stateRootOf(this.state);
      this.stats.syncCount += appended;
      this.save();
      this.log(`[${this.nodeId}] 追块完成 +${appended}，当前高度 ${this.height}`);
    }
  }

  async fullSync() {
    const statuses = await Promise.all(this.peers.map((peer) => requestJson(this.peerUrl(peer, '/api/status'), { timeout: 1500 })));
    const candidates = statuses
      .map((response) => (response.ok && response.data?.nodeId ? response.data : null))
      .filter((item) => item && !item.invalid)
      .sort((a, b) => b.height - a.height);

    for (const candidate of candidates) {
      const member = this.members.find((m) => m.nodeId === candidate.nodeId);
      if (!member) continue;
      const response = await requestJson(this.peerUrl(member, '/p2p/blocks?from=0'), { timeout: 6000 });
      if (!response.ok || !Array.isArray(response.data?.blocks)) continue;
      const blocks = response.data.blocks;
      if (!blocks.length) continue;
      if (blocks[0].hash !== this.chain[0].hash) continue;
      const report = verifyChain(blocks, this.members);
      if (!report.valid) continue;
      this.chain = blocks;
      this.rebuildState();
      this.save();
      this.invalid = false;
      this.stats.syncCount += 1;
      this.log(`[${this.nodeId}] 全量同步完成，来源 ${candidate.nodeId}，高度 ${this.height}`);
      return { ok: true, restored: true, from: candidate.nodeId, height: this.height, stateRoot: this.stateRoot };
    }
    return { ok: true, restored: false, message: '未找到可用的可信副本' };
  }

  /* ---------------------------------------------------------------- */
  /* 完整性审计与篡改演示                                              */
  /* ---------------------------------------------------------------- */
  verifyIntegrity() {
    const report = verifyChain(this.chain, this.members);
    const stateMatches = report.valid && report.stateRoot === this.stateRoot;
    this.invalid = !report.valid || !stateMatches;
    this.lastVerifiedAt = new Date().toISOString();
    return {
      nodeId: this.nodeId,
      ...report,
      invalid: this.invalid,
      localStateRoot: this.stateRoot,
      stateMatches,
      checkedAt: this.lastVerifiedAt,
    };
  }

  /**
   * 篡改演示（仅用于教学演示"不可篡改"特性）
   *   payload  只改交易业务字段，不动任何哈希 → 由 stateRoot / 单证比对发现
   *   rehash   改字段并重算交易哈希、Merkle 根与区块哈希 → 由出块签名与后续块父哈希发现
   */
  tamper({ height, mode = 'payload' }) {
    const block = this.chain[height];
    if (!block) return { ok: false, error: `区块 #${height} 不存在` };
    if (block.header.height === 0) return { ok: false, error: '创世块不可篡改（也无篡改意义）' };
    if (!block.transactions.length) return { ok: false, error: '该区块没有交易，请选择含交易的区块' };

    const tx = block.transactions[0];
    const before = {
      blockHash: block.hash,
      stateRoot: block.header.stateRoot,
      txRoot: block.header.txRoot,
      txId: tx.txId,
      payload: JSON.parse(JSON.stringify(tx.payload ?? {})),
      evidenceHash: tx.evidenceHash,
      verify: this.verifyIntegrity(),
    };

    // 改写业务字段：把环节记录改成本地伪造内容
    tx.payload = {
      ...(tx.payload ?? {}),
      tampered: true,
      remark: '该字段已被人为改写（篡改演示）',
      location: '【伪造】来源不明仓库',
    };
    if (tx.stage) tx.stage = tx.stage;
    if (mode === 'rehash') {
      // 连哈希一起重算，模拟"高级攻击者"重写历史
      tx.txId = hashObject({
        type: tx.type,
        assetId: tx.assetId,
        stage: tx.stage ?? null,
        evidenceHash: tx.evidenceHash ?? null,
        payload: tx.payload,
        timestamp: tx.timestamp,
        nonce: tx.nonce,
        actor: tx.actor,
      });
      block.header.txRoot = buildMerkle(block.transactions.map((t) => t.txId)).root;
      block.hash = hashHeader(block.header);
    }

    // 关键：篡改后的账本只落盘、不刷新可信快照，重启时可自动回滚
    this.save({ backup: false });
    this.rebuildState();
    // 暂停自动修复，便于观察篡改现场
    this.autoRepair = false;

    return {
      ok: true,
      nodeId: this.nodeId,
      mode,
      height,
      before,
      after: {
        blockHash: block.hash,
        stateRoot: block.header.stateRoot,
        txRoot: block.header.txRoot,
        txId: tx.txId,
        payload: tx.payload,
        verify: this.verifyIntegrity(),
      },
      message: '本地账本已被改写，请对比全网校验结果',
    };
  }
}

export async function createPeer(options) {
  const peer = new Peer(options);
  await peer.start();
  return peer;
}
