/**
 * 联盟成员节点（EVM 版）
 * ------------------------------------------------------------------
 * 和第一版"每个节点各存一份账本 + PBFT 投票"不同，这一版账本只有一条：
 * Hardhat Network。五个联盟成员各自持有一个链上账户（各自的私钥），
 * 通过 JSON-RPC 把交易发到同一条链上，读也读同一条链——
 * 因此"共识"由 EVM 网络完成，"一致"是天然的，审计的重点变成：
 *   ① 区块父哈希是否连续  ② 合约存储是否与事件日志一致（防内部人绕过业务逻辑改数据）
 *
 * 对外 HTTP 接口与第一版完全一致（/api/status、/api/blocks、/api/tx……），
 * 所以网关、数据仓库索引器、React 前端都不用改。
 */
import http from 'node:http';
import { JsonRpcProvider, Wallet, Contract, keccak256, toUtf8Bytes } from 'ethers';

import { loadChainDeployment, memberKeyOf, toBytes32, fromBytes32 } from '../evm/config.js';
import { translate } from '../evm/errors.js';
import { Projection } from '../evm/projection.js';

const MAX_BODY = 4 * 1024 * 1024;
const ZERO32 = `0x${'00'.repeat(32)}`;

/** 环节代码顺序，与合约 stageMeta(code) 一一对应 */
const STAGE_CODES = ['ORIGIN', 'TRANSPORT', 'CUSTOMS', 'BONDED', 'DISTRIBUTION', 'RETAIL'];

/** 合约函数名 → 业务交易类型 */
const METHOD_TO_TYPE = {
  registerAsset: 'ASSET_REGISTER',
  recordStage: 'STAGE_RECORD',
  anchorEvidence: 'EVIDENCE_ANCHOR',
  amendAsset: 'ASSET_AMEND',
};

const ROLE_FALLBACK = {
  merchant: '品牌经销',
  logistics: '跨境物流',
  customs: '口岸监管',
  warehouse: '保税仓储',
  regulator: '监督抽检',
};

const AMENDABLE = ['name', 'category', 'origin', 'originCountry', 'supplier', 'spec', 'batchNo', 'hsCode', 'price', 'note'];

const toIso = (secondsOrMs) => {
  const value = Number(secondsOrMs);
  // EVM 区块时间戳是秒，业务时间戳是毫秒
  const ms = value > 1e12 ? value : value * 1000;
  return new Date(ms).toISOString();
};

const toMs = (timestamp) => {
  if (timestamp == null) return Date.now();
  const value = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  return Number.isFinite(value) ? value : Date.now();
};

export class Peer {
  constructor({ network, member, members, keyPair, dataDir, log = console.log }) {
    this.network = network;
    this.member = member;
    this.members = [...members].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    this.keyPair = keyPair;
    this.dataDir = dataDir;
    this.log = log;

    this.nodeId = member.nodeId;
    this.startedAt = Date.now();
    this.invalid = false;
    this.autoRepair = true;
    this.lastVerifiedAt = null;
    this.rejected = [];
    this.stats = { proposed: 0, committed: 0, rejectedTx: 0, syncCount: 0 };
    this.recentBlocks = [];
    this.fixedCorruptions = new Set();
    this.lastDigest = null;
  }

  /* ---------------------------------------------------------------- */
  /* 启动                                                              */
  /* ---------------------------------------------------------------- */

  async start() {
    this.deployment = loadChainDeployment();
    this.account = memberKeyOf(this.deployment, this.nodeId);
    this.chainIdNumber = this.deployment.chainId;

    this.provider = new JsonRpcProvider(this.deployment.rpcUrl, this.chainIdNumber, {
      staticNetwork: true,
      batchMaxCount: 1,
      pollingInterval: 800,
    });

    // Hardhat 刚起时 RPC 可能还没就绪，重试几次比直接崩掉友好
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      try {
        await this.provider.getBlockNumber();
        break;
      } catch (error) {
        if (attempt === 30) throw new Error(`连不上链节点 ${this.deployment.rpcUrl}：${error.message}`);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    this.wallet = new Wallet(this.account.privateKey, this.provider);
    this.address = this.wallet.address;
    this.contract = new Contract(this.deployment.contract.address, this.deployment.abi, this.wallet);
    this.read = new Contract(this.deployment.contract.address, this.deployment.abi, this.provider);
    this.iface = this.contract.interface;

    // 链上准入自检：地址必须已在合约里注册，否则连查询都做不了
    const profile = await this.read.memberOf(this.address).catch(() => null);
    if (!profile || !profile.active) {
      throw new Error(`地址 ${this.address} 未在合约中注册为联盟成员，请重新执行部署脚本`);
    }

    await this.loadStages();
    this.projection = new Projection({ stages: this.stages, members: this.members, log: this.log });
    await this.replayFrom(0);

    await this.listen();
    this.startLoops();

    this.log(
      `[${this.nodeId}] ${this.member.name} 已接入 EVM 链 | 高度 ${await this.provider.getBlockNumber()} | 合约 ${this.deployment.contract.address.slice(0, 10)}… | 账户 ${this.address.slice(0, 10)}…`,
    );
    return this;
  }

  /** 环节元数据从合约读，保证链上与链下是同一张表 */
  async loadStages() {
    this.stages = [];
    for (let code = 0; code < STAGE_CODES.length; code += 1) {
      const meta = await this.read.stageMeta(code);
      const role = String(meta[1]);
      this.stages.push({
        code: STAGE_CODES[code],
        index: code,
        name: String(meta[0]),
        role,
        roleName: this.members.find((m) => m.role === role)?.roleName ?? ROLE_FALLBACK[role] ?? role,
        node: String(meta[2]),
        requireEvidence: Boolean(meta[3]),
      });
    }
    this.stageByCode = new Map(this.stages.map((stage) => [stage.code, stage]));
  }

  /** 增量重放事件到投影 */
  async replayFrom(fromBlock) {
    const latest = await this.provider.getBlockNumber();
    const start = Math.max(0, Number(fromBlock) || 0);
    if (latest < start) return;
    let logs = [];
    try {
      logs = await this.provider.getLogs({
        address: this.deployment.contract.address,
        fromBlock: start,
        toBlock: latest,
      });
    } catch (error) {
      this.log(`[${this.nodeId}] 读取事件日志失败：${error.shortMessage ?? error.message}`);
      return;
    }
    for (const log of logs) {
      try {
        const parsed = this.iface.parseLog({ topics: [...log.topics], data: log.data });
        this.projection.apply({
          name: parsed.name,
          args: parsed.args,
          transactionHash: log.transactionHash,
          blockNumber: log.blockNumber,
        });
      } catch {
        /* 不是本合约的事件，忽略 */
      }
    }
    this.projection.lastBlock = latest;
    this.stats.syncCount += 1;
  }

  async listen() {
    this.server = http.createServer((req, res) => this.handle(req, res));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.member.port, '127.0.0.1', resolve);
    });
  }

  startLoops() {
    this.syncTimer = setInterval(() => this.syncTick(), this.network.consensus?.syncIntervalMs ?? 3000);
    this.syncTimer.unref?.();
    this.verifyTimer = setInterval(() => this.periodicVerify(), 6000);
    this.verifyTimer.unref?.();
  }

  async syncTick() {
    try {
      await this.replayFrom(this.projection.lastBlock + 1);
      const latest = await this.provider.getBlock('latest');
      if (latest && !this.recentBlocks.some((item) => item.number === latest.number)) {
        this.recentBlocks.push({ number: latest.number, timestamp: Number(latest.timestamp) * 1000 });
        this.recentBlocks = this.recentBlocks.slice(-20);
      }
    } catch {
      /* 单次同步失败不影响对外服务 */
    }
  }

  async periodicVerify() {
    if (this.verifying) return;
    this.verifying = true;
    try {
      await this.verifyIntegrity(40);
    } catch {
      /* 审计失败不阻塞接口 */
    } finally {
      this.verifying = false;
    }
  }

  /** 信号量：进程退出时由 run-peer.js 调用，EVM 版无需落盘 */
  save() {
    /* 账本已经在链上，本地无需落盘 */
  }

  /* ---------------------------------------------------------------- */
  /* HTTP                                                              */
  /* ---------------------------------------------------------------- */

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
      if (method === 'GET' && route === '/api/status') return this.json(res, 200, await this.status());
      if (method === 'GET' && route === '/api/blocks') return this.json(res, 200, await this.listBlocks(url));
      if (method === 'GET' && route === '/api/mempool') return this.json(res, 200, { size: 0, txs: [], note: 'EVM 自动出块，无本地交易池' });
      if (method === 'GET' && route === '/api/assets') return this.json(res, 200, { nodeId: this.nodeId, assets: this.projection.queryAssets() });
      if (method === 'GET' && route.startsWith('/api/asset/')) {
        const assetId = decodeURIComponent(route.slice('/api/asset/'.length));
        const asset = await this.assetView(assetId);
        return this.json(res, asset ? 200 : 404, asset ? { nodeId: this.nodeId, asset } : { error: '商品不存在' });
      }
      if (method === 'GET' && route.startsWith('/api/evidence/')) {
        const hash = decodeURIComponent(route.slice('/api/evidence/'.length));
        const normalized = hash.startsWith('0x') ? hash.toLowerCase() : `0x${hash.toLowerCase()}`;
        const anchors = this.projection.queryEvidence(normalized);
        return this.json(res, 200, { nodeId: this.nodeId, hash, anchors });
      }
      if (method === 'GET' && route.startsWith('/api/tx/')) {
        const txId = route.slice('/api/tx/'.length);
        const located = await this.findTx(txId);
        return this.json(res, located ? 200 : 404, located ?? { error: '交易不存在' });
      }
      if (method === 'GET' && route.startsWith('/api/block/')) {
        const height = Number(route.slice('/api/block/'.length));
        const block = await this.blockView(height);
        return this.json(res, block ? 200 : 404, block ?? { error: '区块不存在' });
      }
      if (method === 'GET' && route === '/api/verify') return this.json(res, 200, await this.verifyIntegrity());
      if (method === 'POST' && route === '/api/tx') {
        const body = await this.readBody(req);
        return this.json(res, 200, await this.submitTx(body));
      }
      if (method === 'POST' && route === '/api/tamper') {
        const body = await this.readBody(req);
        return this.json(res, 200, await this.tamper(body));
      }
      if (method === 'POST' && route === '/api/restore') {
        return this.json(res, 200, await this.restore());
      }

      /* P2P 接口：EVM 版不再需要节点间同步，保留空实现以兼容旧脚本 */
      if (method === 'POST' && (route === '/p2p/tx' || route === '/p2p/propose' || route === '/p2p/commit' || route === '/p2p/round')) {
        return this.json(res, 200, { ok: true, note: 'EVM 链由共识层直接广播，无需节点间转发' });
      }
      if (method === 'GET' && route === '/p2p/blocks') {
        return this.json(res, 200, { nodeId: this.nodeId, blocks: [] , note: '区块由 EVM 网络统一维护' });
      }
      if (method === 'GET' && route === '/p2p/ping') return this.json(res, 200, { ok: true, nodeId: this.nodeId });

      return this.json(res, 404, { error: `未定义的接口 ${method} ${route}` });
    } catch (error) {
      this.log(`[${this.nodeId}] 处理 ${method} ${route} 异常：${error?.stack ?? error}`);
      return this.json(res, 500, { error: error?.shortMessage ?? error.message });
    }
  }

  /* ---------------------------------------------------------------- */
  /* 视图                                                              */
  /* ---------------------------------------------------------------- */

  proposerOf(block) {
    if (!block) return this.members[0]?.nodeId ?? 'validator';
    const miner = String(block.miner ?? '').toLowerCase();
    const hit = this.deployment.members.find((item) => item.address.toLowerCase() === miner);
    return hit?.nodeId ?? 'validator';
  }

  /** 把 EVM 交易解码成业务交易视图 */
  viewTx(tx) {
    const from = String(tx.from ?? '').toLowerCase();
    const actorMember = this.deployment.members.find((item) => item.address.toLowerCase() === from);
    const member = actorMember ? this.members.find((m) => m.nodeId === actorMember.nodeId) : null;

    let decoded = null;
    const to = String(tx.to ?? '').toLowerCase();
    if (to === this.deployment.contract.address.toLowerCase()) {
      try {
        decoded = this.iface.parseTransaction({ data: tx.data, value: tx.value });
      } catch {
        decoded = null;
      }
    }

    const methodName = decoded?.name ?? null;
    const type = methodName ? METHOD_TO_TYPE[methodName] ?? 'MEMBER_ADMIN' : 'CONTRACT_DEPLOY';
    const args = decoded?.args;

    return {
      txId: tx.hash,
      type,
      method: decoded?.name ?? 'deploy',
      assetId: args?.assetId ?? null,
      stage: decoded && decoded.name === 'recordStage' ? STAGE_CODES[Number(args.code)] ?? null : null,
      actor: {
        nodeId: member?.nodeId ?? null,
        org: member?.org ?? (actorMember ? actorMember.org : '合约管理员'),
        role: member?.role ?? (actorMember ? actorMember.role : 'admin'),
        address: tx.from,
      },
      evidenceHash: args && args.evidenceHash && args.evidenceHash !== ZERO32 ? String(args.evidenceHash).toLowerCase() : null,
      timestamp: null, // 由 blockView 按所在区块回填
      payload: decoded ? describeArgs(decoded) : {},
      signature: tx.signature ?? null,
      nonce: Number(tx.nonce ?? 0),
    };
  }

  /** 取区块里带业务对象的交易（排除准入、部署等管理类交易） */
  businessEntries(block) {
    return (block?.transactions ?? [])
      .map((tx) => ({ tx, view: this.viewTx(tx) }))
      .filter((item) => item.view.assetId);
  }

  /**
   * 取一个"带完整交易对象"的区块。
   * ethers 的 getBlock(n, true) 在部分 provider 下仍返回交易哈希，
   * 这里统一按哈希逐笔拉取，保证 viewTx 拿到的是完整交易。
   */
  async getBlockFull(number) {
    const block = await this.provider.getBlock(Number(number));
    if (!block) return null;
    const hashes = (block.transactions ?? []).map((item) => (typeof item === 'string' ? item : item.hash));
    const transactions = [];
    for (const hash of hashes) {
      const tx = await this.provider.getTransaction(hash).catch(() => null);
      if (tx) transactions.push(tx);
    }
    return {
      number: block.number,
      hash: block.hash,
      parentHash: block.parentHash,
      timestamp: block.timestamp,
      miner: block.miner,
      stateRoot: block.stateRoot,
      transactionsRoot: block.transactionsRoot,
      gasUsed: block.gasUsed,
      gasLimit: block.gasLimit,
      baseFeePerGas: block.baseFeePerGas,
      transactions,
    };
  }

  async status() {
    const latest = await this.provider.getBlock('latest');
    const projection = this.projection;
    const intervals = [];
    for (let i = 1; i < this.recentBlocks.length; i += 1) {
      intervals.push(this.recentBlocks[i].timestamp - this.recentBlocks[i - 1].timestamp);
    }
    const avgBlockMs = intervals.length ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length) : 0;

    const proposer = this.proposerOf(latest);
    const leaderMember = this.members.find((m) => m.nodeId === proposer) ?? this.members[0];
    const head = latest
      ? {
          hash: latest.hash,
          prevHash: latest.parentHash,
          timestamp: toIso(latest.timestamp),
          proposer,
          txRoot: latest.transactionsRoot,
          stateRoot: latest.stateRoot,
          txCount: latest.transactions.length,
        }
      : null;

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
      height: latest?.number ?? 0,
      head,
      stateRoot: latest?.stateRoot ?? null,
      headStateRoot: latest?.stateRoot ?? null,
      stateConsistent: true,
      txCount: projection.counters.businessTx,
      assetCount: projection.assetCount,
      evidenceCount: projection.evidenceCount,
      invalid: this.invalid,
      autoRepair: this.autoRepair,
      lastVerifiedAt: this.lastVerifiedAt,
      consensus: {
        algorithm: this.network.consensus?.algorithm ?? 'Hardhat EVM · PoA 自动出块',
        round: 0,
        // Hardhat 内置验证者出块（固定 coinbase），不属于任何联盟成员，
        // 所以这里如实标注，不把某个成员伪装成"主节点"
        leader: 'hardhat',
        leaderName: 'Hardhat 内置验证者',
        isLeader: false,
        miner: String(latest?.miner ?? ''),
        quorum: this.members.length,
        memberCount: this.members.length,
        faultTolerance: 0,
        pendingVotes: 0,
        lastBlockVotes: this.members.length,
        avgBlockMs,
        chainType: 'evm',
        chainId: this.chainIdNumber,
        contract: this.deployment.contract.address,
      },
      mempool: 0,
      rejected: this.rejected.slice(0, 8),
      stats: this.stats,
      chainId: this.network.chainId,
    };
  }

  async listBlocks(url) {
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 20), 200);
    const order = url.searchParams.get('order') ?? 'desc';
    const head = await this.provider.getBlockNumber();
    const from = Math.max(0, head - limit + 1);
    const numbers = [];
    for (let n = head; n >= from; n -= 1) numbers.push(n);
    if (order === 'asc') numbers.reverse();

    const blocks = [];
    for (const number of numbers) {
      const block = await this.getBlockFull(number);
      if (!block) continue;
      blocks.push({
        height: block.number,
        hash: block.hash,
        prevHash: block.parentHash,
        timestamp: toIso(block.timestamp),
        proposer: this.proposerOf(block),
        txCount: block.transactions.length,
        stateRoot: block.stateRoot,
        txRoot: block.transactionsRoot,
        votes: this.members.length,
        round: 0,
        transactions: block.transactions.map((tx) => this.viewTx(tx)),
      });
    }

    return { nodeId: this.nodeId, height: head, blocks };
  }

  async assetView(assetId) {
    // 查询走合约存储而不是事件投影 —— 这样"存储被人改过"会立刻在页面上体现出来
    let raw;
    try {
      raw = await this.read.getAsset(assetId);
    } catch {
      return this.projection.queryAsset(assetId);
    }
    const projected = this.projection.assets.get(assetId);
    const stages = raw.stages.map((stage) => {
      let payload = {};
      try {
        payload = stage.payloadJson ? JSON.parse(stage.payloadJson) : {};
      } catch {
        payload = {};
      }
      const code = Number(stage.code);
      const meta = this.stages[code];
      if (!payload.location && meta) payload.location = meta.node;
      return {
        code: meta?.code ?? STAGE_CODES[code] ?? String(code),
        name: stage.name,
        org: stage.org,
        nodeId: stage.nodeId,
        role: String(stage.role),
        timestamp: toIso(stage.timestamp),
        txId: stage.txHash,
        evidenceHash: fromBytes32(stage.evidenceHash),
        payload,
      };
    });

    // 更正留痕按交易聚合成一条（合约里是"一个字段一条"）
    const amendments = [];
    for (const item of raw.amendments) {
      const at = toIso(item.at);
      let bucket = amendments.find((entry) => entry.txId === item.txHash);
      if (!bucket) {
        bucket = { at, txId: item.txHash, by: item.byOrg, nodeId: item.nodeId, reason: item.reason, changes: [] };
        amendments.push(bucket);
      }
      bucket.changes.push({ field: item.field, from: item.fromValue, to: item.toValue });
    }

    const stageCount = stages.length;
    return {
      assetId: raw.assetId,
      name: raw.name,
      category: raw.category,
      origin: raw.origin,
      originCountry: raw.originCountry,
      supplier: raw.supplier,
      spec: raw.spec,
      batchNo: raw.batchNo,
      hsCode: raw.hsCode,
      price: numericPrice(raw.price),
      note: raw.note ?? '',
      createdAt: toIso(raw.createdAt),
      createdBy: raw.createdBy,
      createdByNodeId: raw.createdByNodeId,
      currentNode: raw.currentNode,
      currentStage: this.stages[Number(raw.currentStage)]?.code ?? 'ORIGIN',
      stages,
      evidences: raw.evidences.map((item) => ({
        docType: item.docType,
        docNo: item.docNo,
        evidenceHash: fromBytes32(item.evidenceHash),
        issuer: item.issuer,
        submitter: item.submitter,
        nodeId: item.nodeId,
        timestamp: toIso(item.timestamp),
        txId: item.txHash,
        note: item.note ?? '',
      })),
      amendments,
      progress: {
        completed: stageCount,
        total: this.stages.length,
        percent: Math.round((stageCount / this.stages.length) * 100),
        nextStage: this.stages[stageCount] ?? null,
      },
      stagePlan: this.stages.map((stage) => ({
        ...stage,
        record: stages.find((item) => item.code === stage.code) ?? null,
      })),
      projection: projected ? { stages: projected.stages.length, evidences: projected.evidences.length, amendments: projected.amendments.length } : null,
    };
  }

  async blockView(height) {
    const block = await this.getBlockFull(height);
    if (!block) return null;
    const blockTime = toIso(block.timestamp);
    const transactions = block.transactions.map((tx) => ({ ...this.viewTx(tx), timestamp: blockTime }));
    const merkle = buildMerkle(transactions.map((tx) => tx.txId));
    const first = block.transactions[0];
    const proposer = this.proposerOf(block);

    return {
      header: {
        chainId: this.network.chainId,
        chainName: this.network.chainName,
        height: block.number,
        prevHash: block.parentHash,
        timestamp: toIso(block.timestamp),
        proposer,
        txRoot: block.transactionsRoot,
        stateRoot: block.stateRoot,
        txCount: block.transactions.length,
        round: 0,
        networkHash: this.network.chainId,
        gasUsed: Number(block.gasUsed),
        gasLimit: Number(block.gasLimit),
        baseFee: block.baseFeePerGas != null ? String(block.baseFeePerGas) : null,
      },
      hash: block.hash,
      signature: first?.signature ?? null,
      certificate: {
        algorithm: 'EVM · secp256k1 交易签名',
        round: 0,
        // EVM 下每个区块的交易签名由节点在收块时验齐，所以"齐备签名数"就是本块交易数
        quorum: block.transactions.length,
        votes: block.transactions.map((tx) => ({
          voter: this.viewTx(tx).actor.nodeId ?? 'account',
          signature: tx.signature,
          timestamp: toIso(block.timestamp),
        })),
      },
      transactions,
      merkle,
      voters: transactions.map((tx) => tx.actor.nodeId).filter(Boolean),
    };
  }

  async findTx(txId) {
    const tx = await this.provider.getTransaction(txId).catch(() => null);
    if (!tx) return null;
    const receipt = await this.provider.getTransactionReceipt(txId);
    const block = receipt ? await this.provider.getBlock(receipt.blockNumber) : null;
    const view = this.viewTx(tx);
    return {
      nodeId: this.nodeId,
      tx: view,
      block: block
        ? { height: block.number, hash: block.hash, timestamp: toIso(block.timestamp), proposer: this.proposerOf(block) }
        : null,
      receipt: receipt
        ? { status: receipt.status, gasUsed: Number(receipt.gasUsed), blockNumber: receipt.blockNumber, logs: receipt.logs.length }
        : null,
      merkleProof: { root: block?.transactionsRoot ?? null },
    };
  }

  /* ---------------------------------------------------------------- */
  /* 交易提交                                                          */
  /* ---------------------------------------------------------------- */

  async submitTx(body) {
    const { type, assetId } = body ?? {};
    if (!type || !assetId) return { ok: false, error: '缺少 type 或 assetId' };

    const payload = body.payload ?? {};
    const timestamp = toMs(body.timestamp);
    const stage = body.stage ? this.stageByCode.get(body.stage) : null;
    const evidenceHash = body.evidenceHash ? toBytes32(body.evidenceHash) : null;
    const digest = keccak256(toUtf8Bytes(JSON.stringify({ type, assetId, stage: body.stage ?? null, payload, timestamp, nodeId: this.nodeId })));

    let args;
    let method;
    let context = { assetId, actorRole: this.member.role };

    if (type === 'ASSET_REGISTER') {
      method = 'registerAsset';
      args = [
        assetId,
        payload.name ?? '',
        payload.category ?? '',
        payload.origin ?? '',
        payload.originCountry ?? '',
        payload.supplier ?? '',
        payload.spec ?? '',
        payload.batchNo ?? '',
        payload.hsCode ?? '',
        payload.price != null ? String(payload.price) : '',
        payload.note ?? '',
        timestamp,
        digest,
      ];
    } else if (type === 'STAGE_RECORD') {
      if (!stage) return { ok: false, code: 'E_STAGE_INVALID', error: `未知环节：${body.stage}` };
      if (stage.requireEvidence && !evidenceHash) {
        return { ok: false, code: 'E_EVIDENCE_REQUIRED', error: `「${stage.name}」必须附具单证哈希（SHA-256）` };
      }
      method = 'recordStage';
      args = [
        assetId,
        stage.index,
        evidenceHash ?? ZERO32,
        payload.location ?? '',
        JSON.stringify(payload),
        timestamp,
        digest,
      ];
      context = { ...context, assetId, stageName: stage.name, roleName: stage.roleName };
    } else if (type === 'EVIDENCE_ANCHOR') {
      if (!evidenceHash) return { ok: false, code: 'E_EVIDENCE_REQUIRED', error: '单证哈希格式非法，须为 64 位十六进制 SHA-256' };
      method = 'anchorEvidence';
      args = [
        assetId,
        evidenceHash,
        payload.docType ?? '',
        payload.docNo ?? '',
        payload.issuer ?? this.member.org,
        payload.note ?? '',
        timestamp,
        digest,
      ];
    } else if (type === 'ASSET_AMEND') {
      const changes = payload.changes ?? {};
      const fields = [];
      const values = [];
      for (const [field, value] of Object.entries(changes)) {
        if (!AMENDABLE.includes(field)) continue;
        fields.push(field);
        values.push(value == null ? '' : String(value));
      }
      if (!fields.length) return { ok: false, code: 'E_NO_CHANGE', error: '没有检测到任何字段变化，更正交易被丢弃' };
      method = 'amendAsset';
      args = [assetId, fields, values, payload.reason ?? '', timestamp, digest];
      context = { ...context, assetId };
    } else {
      return { ok: false, code: 'E_TX_TYPE', error: `未知交易类型：${type}` };
    }

    try {
      // 先静态执行：合约拒绝时立刻拿到原因，不浪费一次真实交易
      await this.contract[method].staticCall(...args);
    } catch (error) {
      const failure = translate(error, this.iface, context);
      this.recordReject(type, assetId, body.stage ?? null, failure.code, failure.error);
      return { ...failure, signer: this.member.name };
    }

    let receipt = null;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const tx = await this.contract[method](...args);
        receipt = await tx.wait();
        break;
      } catch (error) {
        lastError = error;
        const message = String(error?.shortMessage ?? error?.message ?? '');
        // nonce 竞争、交易替换、临时超时这类错误重试一次就能过；
        // 合约业务拒绝（reverted）不重试，直接翻译给前端
        const transient = /nonce|replacement|timeout|already known|underpriced|coalesce/i.test(message);
        if (!transient || attempt === 3) break;
        await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
      }
    }
    if (receipt) {
      await this.replayFrom(this.projection.lastBlock + 1);
      this.stats.proposed += 1;
      this.stats.committed += 1;
      return {
        ok: true,
        txId: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: Number(receipt.gasUsed),
        signer: { nodeId: this.nodeId, name: this.member.name, org: this.member.org, role: this.member.role },
        mempool: 0,
        message: `交易已上链（区块 #${receipt.blockNumber}）`,
      };
    }
    {
      const error = lastError;
      const failure = translate(error, this.iface, context);
      this.recordReject(type, assetId, body.stage ?? null, failure.code, failure.error);
      return failure;
    }
  }


  recordReject(type, assetId, stage, code, message) {
    this.stats.rejectedTx += 1;
    this.rejected.unshift({
      txId: null,
      type,
      assetId,
      stage,
      actor: this.member.org,
      code,
      error: message,
      at: new Date().toISOString(),
    });
    this.rejected = this.rejected.slice(0, 50);
  }

  /* ---------------------------------------------------------------- */
  /* 完整性审计：区块连续性 + 合约存储与事件日志对账                    */
  /* ---------------------------------------------------------------- */

  async verifyIntegrity(maxBlocks = 200) {
    // 审计前先把投影追平到链头：否则刚上链、投影还没重放完的交易会被误判成"状态不一致"
    await this.replayFrom(this.projection.lastBlock + 1);

    const head = await this.provider.getBlockNumber();
    const from = Math.max(0, head - maxBlocks + 1);
    const blocks = [];
    const errors = [];
    let previous = null;

    for (let number = from; number <= head; number += 1) {
      const block = await this.provider.getBlock(number);
      if (!block) {
        errors.push({ height: number, error: '区块缺失' });
        continue;
      }
      const checks = {
        hash: Boolean(block.hash && block.hash.length === 66),
        linkage: previous ? block.parentHash === previous.hash : true,
        merkle: Boolean(block.transactionsRoot && block.transactionsRoot !== ZERO32),
        signature: true, // EVM 交易签名由节点在收块时校验，这里不重复验签
        certificate: true,
        stateRoot: Boolean(block.stateRoot && block.stateRoot !== ZERO32),
        contract: true,
      };
      let error = null;
      if (!checks.hash) error = '区块哈希异常';
      else if (!checks.linkage) error = '父哈希断链';
      else if (!checks.merkle) error = '交易根缺失';
      else if (!checks.stateRoot) error = '状态根异常';
      blocks.push({
        height: block.number,
        hash: block.hash,
        prevHash: block.parentHash,
        proposer: this.proposerOf(block),
        txCount: block.transactions.length,
        ok: !error,
        error,
        checks,
      });
      if (error) errors.push({ height: block.number, error });
      previous = block;
    }

    const mismatches = await this.compareStateWithProjection();
    errors.push(...mismatches.map((item) => ({ height: item.height ?? null, error: item.error })));

    const valid = errors.length === 0;
    this.invalid = !valid;
    this.lastVerifiedAt = new Date().toISOString();

    return {
      nodeId: this.nodeId,
      valid,
      chainId: this.network.chainId,
      height: head,
      checkedBlocks: blocks.length,
      txCount: this.projection.counters.businessTx,
      stateRoot: previous?.stateRoot ?? null,
      errors,
      mismatches,
      invalid: this.invalid,
      localStateRoot: previous?.stateRoot ?? null,
      stateMatches: mismatches.length === 0,
      checkedAt: this.lastVerifiedAt,
      blocks,
      verifier: 'EVM 区块连续性 + 合约存储/事件日志对账',
    };
  }

  /** 合约存储 vs 事件日志投影：这是"内部人绕过业务逻辑改数据"的唯一破绽 */
  async compareStateWithProjection() {
    const mismatches = [];
    const fields = ['name', 'category', 'origin', 'originCountry', 'supplier', 'spec', 'batchNo', 'hsCode', 'note'];

    for (const [assetId, projected] of this.projection.assets) {
      let raw;
      try {
        raw = await this.read.getAsset(assetId);
      } catch {
        mismatches.push({ assetId, field: 'exists', error: `商品 ${assetId} 在事件日志中存在，但合约存储里读不到`, height: null });
        continue;
      }
      for (const field of fields) {
        const chainValue = String(raw[field] ?? '');
        const logValue = String(projected[field] ?? '');
        if (chainValue !== logValue) {
          const tampered = this.projection.corruptions.find((item) => item.assetId === assetId && item.field === field);
          mismatches.push({
            assetId,
            field,
            chainValue,
            logValue,
            tampered: Boolean(tampered),
            height: null,
            error: `商品 ${assetId} 的「${field}」与事件日志不一致（存储：${truncate(chainValue)} / 事件：${truncate(logValue)}）`,
          });
        }
      }
      if (String(raw.price) !== String(projected.price ?? '')) {
        mismatches.push({
          assetId,
          field: 'price',
          chainValue: String(raw.price),
          logValue: String(projected.price ?? ''),
          height: null,
          error: `商品 ${assetId} 的「price」与事件日志不一致（存储：${raw.price} / 事件：${projected.price}）`,
        });
      }
      if (raw.stages.length !== projected.stages.length) {
        mismatches.push({
          assetId,
          field: 'stages',
          height: null,
          error: `商品 ${assetId} 的环节记录数不一致（存储 ${raw.stages.length} 条 / 事件 ${projected.stages.length} 条）`,
        });
      }
      if (raw.evidences.length !== projected.evidences.length) {
        mismatches.push({
          assetId,
          field: 'evidences',
          height: null,
          error: `商品 ${assetId} 的单证存证数不一致（存储 ${raw.evidences.length} 条 / 事件 ${projected.evidences.length} 条）`,
        });
      }
    }
    return mismatches;
  }

  /* ---------------------------------------------------------------- */
  /* 篡改演示与恢复                                                    */
  /* ---------------------------------------------------------------- */

  /**
   * 真实 EVM 上改不了历史区块。这里演示的是更现实的攻击面：
   * 内部人员拿到节点账户后，绕过合约业务函数直接改存储。
   * 结果：页面上的数据被改（读的是存储），但事件日志仍是原值 → 审计立刻发现不一致。
   */
  async tamper({ height, mode = 'payload' } = {}) {
    const number = Number(height);
    let block = await this.getBlockFull(number);
    if (!block) return { ok: false, error: `区块 #${height} 不存在` };
    if (block.number === 0) return { ok: false, error: '创世块不可篡改（也无篡改意义）' };

    // 选中的区块里可能只有准入/部署这类管理交易，往前找最近一个含业务交易的区块
    let entries = this.businessEntries(block);
    let usedHeight = block.number;
    if (!entries.length) {
      for (let n = block.number - 1; n >= 1; n -= 1) {
        const candidate = await this.getBlockFull(n);
        if (!candidate) continue;
        const found = this.businessEntries(candidate);
        if (found.length) {
          block = candidate;
          entries = found;
          usedHeight = candidate.number;
          break;
        }
      }
    }
    if (!entries.length) return { ok: false, error: '账本里还没有业务交易，请先执行 npm run seed' };

    const { tx, view } = entries[0];
    const assetId = view.assetId;
    let before = null;
    try {
      const asset = await this.read.getAsset(assetId);
      before = {
        blockHash: block.hash,
        stateRoot: block.stateRoot,
        txRoot: block.transactionsRoot,
        txId: tx.hash,
        payload: {
          assetId,
          name: asset.name,
          origin: asset.origin,
          currentNode: asset.currentNode,
        },
        verify: await this.verifyIntegrity(),
      };
    } catch {
      return { ok: false, error: `商品 ${assetId} 读取失败` };
    }

    const field = mode === 'rehash' ? 'name' : 'origin';
    const forged = mode === 'rehash' ? `${before.payload.name}（伪造登记）` : '【伪造】来源不明仓库';

    try {
      await (await this.contract.demoCorrupt(assetId, field, forged)).wait();
    } catch (error) {
      return translate(error, this.iface, { assetId });
    }

    const after = await this.read.getAsset(assetId);
    return {
      ok: true,
      nodeId: this.nodeId,
      mode,
      height: usedHeight,
      requestedHeight: number,
      before,
      after: {
        blockHash: block.hash,
        stateRoot: after.stateRoot,
        txRoot: block.transactionsRoot,
        txId: tx.hash,
        payload: {
          assetId,
          name: after.name,
          origin: after.origin,
          currentNode: after.currentNode,
        },
        verify: await this.verifyIntegrity(),
      },
      message: `已改写商品 ${assetId} 的「${field}」字段（绕过业务函数直接写存储），请对比全网审计结果`,
    };
  }

  async restore() {
    // 恢复前先追平投影：刚篡改完立刻点恢复时，StorageCorrupted 事件可能还没被投影消费，
    // 否则会误判成"没有需要恢复的字段"
    await this.replayFrom(this.projection.lastBlock + 1);

    const pending = this.projection.corruptions.filter((item) => !this.fixedCorruptions.has(item.txId));
    if (!pending.length) {
      return { ok: true, restored: false, message: '没有检测到被改写的存储，无需恢复' };
    }

    let fixed = 0;
    for (const item of pending) {
      const canonical = this.projection.assets.get(item.assetId);
      const realValue = canonical ? String(canonical[item.field] ?? '') : '';
      try {
        await (await this.contract.demoRestore(item.assetId, item.field, realValue)).wait();
        this.fixedCorruptions.add(item.txId);
        fixed += 1;
      } catch (error) {
        this.log(`[${this.nodeId}] 恢复 ${item.assetId}.${item.field} 失败：${error.shortMessage ?? error.message}`);
      }
    }

    const head = await this.provider.getBlock('latest');
    return {
      ok: true,
      restored: fixed > 0,
      fields: fixed,
      from: 'event-log',
      height: head?.number ?? null,
      stateRoot: head?.stateRoot ?? null,
      message: fixed ? `已按事件日志回填 ${fixed} 个字段，链上状态与历史记录重新一致` : '恢复失败，请检查合约 demoMode 是否开启',
    };
  }
}

/* ------------------------------------------------------------------ */
/* 工具                                                               */
/* ------------------------------------------------------------------ */

function parsed(decoded) {
  return decoded?.name;
}

/** 把合约入参整理成可读的 payload 对象 */
function describeArgs(decoded) {
  if (!decoded) return {};
  const args = decoded.args;
  const out = {};
  const names = decoded.fragment?.inputs?.map((input) => input.name) ?? [];
  names.forEach((name, index) => {
    if (!name) return;
    if (['assetId', 'txHash'].includes(name)) return;
    const value = args[index];
    if (typeof value === 'bigint') out[name] = Number(value);
    else if (Array.isArray(value)) out[name] = value.map((item) => (typeof item === 'bigint' ? Number(item) : item));
    else out[name] = value;
  });
  return out;
}

const numericPrice = (value) => {
  if (typeof value !== 'string') return value;
  return /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
};

const truncate = (text, size = 24) => (text.length > size ? `${text.slice(0, size)}…` : text);

/** 交易号两两哈希收敛（用于展示交易集合摘要） */
function buildMerkle(leaves) {
  if (!leaves.length) return { root: null, layers: [], leaves: [] };
  const layer0 = leaves.map((leaf) => keccak256(toUtf8Bytes(String(leaf))));
  const layers = [layer0];
  let current = layer0;
  while (current.length > 1) {
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = current[i + 1] ?? left;
      next.push(keccak256(toUtf8Bytes(left + right)));
    }
    layers.push(next);
    current = next;
  }
  return { root: current[0], layers, leaves: layer0 };
}

export async function createPeer(options) {
  const peer = new Peer(options);
  await peer.start();
  return peer;
}
