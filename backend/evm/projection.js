/**
 * 链上事件投影（Projection）
 * ------------------------------------------------------------------
 * 只读地把合约事件日志按区块顺序重放成"业务视图"，等价于旧版节点里的世界状态。
 *
 * 关键作用有两个：
 *   1. 查询加速：不必每次请求都做十几次合约调用
 *   2. **审计基准**：事件日志只追加、不可改写，投影出来的就是"应该是什么"；
 *      合约存储是"现在是什么"。两者不一致，说明有人绕过业务逻辑动过存储。
 */
import { fromBytes32 } from './config.js';

const toIso = (ms) => new Date(Number(ms)).toISOString();
const numeric = (value) => {
  if (typeof value !== 'string') return value;
  return /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
};

export class Projection {
  constructor({ stages, members, log = () => {} }) {
    this.stages = stages;
    this.members = members;
    this.log = log;
    this.reset();
  }

  reset() {
    this.assets = new Map();
    this.anchors = new Map();
    this.corruptions = [];
    this.counters = { businessTx: 0, register: 0, stage: 0, evidence: 0, amend: 0 };
    this.txIndex = new Map();
    this.lastBlock = -1;
  }

  get assetCount() {
    return this.assets.size;
  }

  get evidenceCount() {
    return this.anchors.size;
  }

  /** 逐条应用链上事件；已处理过的交易直接跳过（增量同步靠这个幂等） */
  apply({ name, args, transactionHash, blockNumber }) {
    if (!name) return;
    if (this.txIndex.has(transactionHash) && name !== 'StorageCorrupted') return;

    if (name === 'AssetRegistered') this.onRegistered(args, transactionHash, blockNumber);
    else if (name === 'StageRecorded') this.onStage(args, transactionHash, blockNumber);
    else if (name === 'EvidenceAnchored') this.onEvidence(args, transactionHash, blockNumber);
    else if (name === 'AssetAmended') this.onAmend(args, transactionHash, blockNumber);
    else if (name === 'StorageCorrupted') {
      // 演示用的存储篡改事件不计入"业务交易数"，否则总量会被演示动作污染
      this.onCorrupted(args, transactionHash, blockNumber);
      return;
    } else return;

    this.counters.businessTx += 1;
    this.txIndex.set(transactionHash, {
      height: Number(blockNumber),
      type: name,
      assetId: String(args.assetId ?? ''),
    });
    if (Number(blockNumber) > this.lastBlock) this.lastBlock = Number(blockNumber);
  }

  onRegistered(a, txHash, blockNumber) {
    const assetId = String(a.assetId);
    if (this.assets.has(assetId)) return;
    const stage = this.stages[0];
    this.assets.set(assetId, {
      assetId,
      name: a.name,
      category: a.category,
      origin: a.origin,
      originCountry: a.originCountry,
      supplier: a.supplier,
      spec: a.spec,
      batchNo: a.batchNo,
      hsCode: a.hsCode,
      price: numeric(a.price),
      note: a.note ?? '',
      createdAt: toIso(a.timestamp),
      createdBy: a.createdBy,
      createdByNodeId: a.createdByNodeId,
      currentNode: stage?.node ?? '海外产地',
      currentStage: stage?.code ?? 'ORIGIN',
      currentStageIndex: 0,
      stages: [
        {
          code: stage?.code ?? 'ORIGIN',
          name: stage?.name ?? '原产地登记',
          org: a.createdBy,
          nodeId: a.createdByNodeId,
          role: 'merchant',
          timestamp: toIso(a.timestamp),
          txId: txHash,
          evidenceHash: null,
          payload: {},
        },
      ],
      evidences: [],
      amendments: [],
      counters: { register: 1, stage: 0, evidence: 0, amend: 0 },
    });
    this.counters.register += 1;
  }

  onStage(a, txHash, blockNumber) {
    const asset = this.assets.get(String(a.assetId));
    if (!asset) return;
    const code = Number(a.code);
    const stage = this.stages[code];
    if (!stage) return;
    let payload = {};
    try {
      payload = a.payloadJson ? JSON.parse(a.payloadJson) : {};
    } catch {
      payload = {};
    }
    if (a.location) payload.location = a.location;
    asset.stages.push({
      code: stage.code,
      name: stage.name,
      org: a.org,
      nodeId: a.nodeId,
      role: String(a.role),
      timestamp: toIso(a.timestamp),
      txId: txHash,
      evidenceHash: fromBytes32(a.evidenceHash),
      payload,
    });
    asset.currentStage = stage.code;
    asset.currentStageIndex = code;
    asset.currentNode = a.location || stage.node;
    asset.counters.stage += 1;
    this.counters.stage += 1;
  }

  onEvidence(a, txHash) {
    const asset = this.assets.get(String(a.assetId));
    if (!asset) return;
    const evidenceHash = fromBytes32(a.evidenceHash);
    asset.evidences.push({
      docType: a.docType,
      docNo: a.docNo,
      evidenceHash,
      issuer: a.issuer,
      submitter: a.submitter,
      nodeId: a.nodeId,
      timestamp: toIso(a.timestamp),
      txId: txHash,
      note: a.note ?? '',
    });
    asset.counters.evidence += 1;
    this.counters.evidence += 1;

    const list = this.anchors.get(evidenceHash) ?? [];
    list.push({
      assetId: String(a.assetId),
      docType: a.docType,
      docNo: a.docNo,
      issuer: a.issuer,
      submitter: a.submitter,
      txId: txHash,
      timestamp: toIso(a.timestamp),
    });
    this.anchors.set(evidenceHash, list);
  }

  onAmend(a, txHash) {
    const asset = this.assets.get(String(a.assetId));
    if (!asset) return;
    const field = String(a.field);
    const from = a.fromValue;
    const to = a.toValue;
    let bucket = asset.amendments.find((item) => item.txId === txHash);
    if (!bucket) {
      bucket = {
        at: toIso(a.timestamp),
        txId: txHash,
        by: a.byOrg,
        nodeId: a.nodeId,
        reason: a.reason ?? '',
        changes: [],
      };
      asset.amendments.push(bucket);
    }
    bucket.changes.push({ field, from: numeric(from), to: numeric(to) });
    asset[field] = field === 'price' ? numeric(to) : to;
    asset.counters.amend += 1;
    this.counters.amend += 1;
  }

  onCorrupted(a, txHash) {
    this.corruptions.push({
      assetId: String(a.assetId),
      field: String(a.field),
      forgedValue: a.forgedValue,
      txId: txHash,
    });
  }

  /** 单件商品 + 进度 + 环节计划（与旧版 queryAsset 输出完全一致） */
  queryAsset(assetId) {
    const asset = this.assets.get(assetId);
    if (!asset) return null;
    const stages = this.stages;
    return {
      ...asset,
      progress: {
        completed: asset.stages.length,
        total: stages.length,
        percent: Math.round((asset.stages.length / stages.length) * 100),
        nextStage: stages[asset.stages.length] ?? null,
      },
      stagePlan: stages.map((stage) => ({
        ...stage,
        record: asset.stages.find((item) => item.code === stage.code) ?? null,
      })),
    };
  }

  queryAssets() {
    return [...this.assets.values()]
      .map((asset) => ({
        assetId: asset.assetId,
        name: asset.name,
        category: asset.category,
        origin: asset.origin,
        originCountry: asset.originCountry,
        batchNo: asset.batchNo,
        createdAt: asset.createdAt,
        currentStage: asset.currentStage,
        currentNode: asset.currentNode,
        completed: asset.stages.length,
        total: this.stages.length,
        evidenceCount: asset.evidences.length,
        amendCount: asset.amendments.length,
      }))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  queryEvidence(evidenceHash) {
    return this.anchors.get(evidenceHash) ?? [];
  }
}
