/**
 * 溯源存证链码（Smart Contract / Chaincode）
 * ------------------------------------------------------------------
 * 合约必须满足「确定性」：同样的输入状态 + 同样的交易 → 必然得到同样的输出状态。
 * 因此本文件内禁止出现 Date.now()、Math.random()、网络请求、文件读写、环境变量。
 * 时间一律取自交易自身携带的 timestamp。
 *
 * 四条业务规则：
 *   R1 角色权限：每个环节只能由对应联盟成员写入（海关环节只能海关写）
 *   R2 时序防跳步：六环节必须逐级完成，不能从"原产地"直接跳到"零售"
 *   R3 单证齐备：报关、保税环节必须附单证哈希，且哈希需为合法 SHA-256
 *   R4 更正留痕：登记信息可修改，但只能由登记方发起，且旧值、新值与原因全部留痕
 */

/** 六环节状态机定义：顺序即业务流转顺序，不可跳步 */
export const STAGES = [
  { code: 'ORIGIN', name: '原产地登记', role: 'merchant', roleName: '品牌经销', node: '海外产地', requireEvidence: false },
  { code: 'TRANSPORT', name: '跨境运输', role: 'logistics', roleName: '跨境物流', node: '洋浦港', requireEvidence: false },
  { code: 'CUSTOMS', name: '口岸申报查验', role: 'customs', roleName: '口岸监管', node: '海口海关', requireEvidence: true },
  { code: 'BONDED', name: '保税仓储', role: 'warehouse', roleName: '保税仓储', node: '保税仓', requireEvidence: true },
  { code: 'DISTRIBUTION', name: '分销流通', role: 'merchant', roleName: '品牌经销', node: '分销网络', requireEvidence: false },
  { code: 'RETAIL', name: '零售签收', role: 'merchant', roleName: '品牌经销', node: '终端门店', requireEvidence: false },
];

const STAGE_INDEX = new Map(STAGES.map((stage, index) => [stage.code, { ...stage, index }]));
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * 允许更正的商品字段。
 * 只开放"描述性信息"，不允许改 assetId / 时间戳 / 已有环节记录——
 * 那些一旦可变，整条溯源轨迹就失去意义。
 */
export const AMENDABLE_FIELDS = [
  'name',
  'category',
  'origin',
  'originCountry',
  'supplier',
  'spec',
  'batchNo',
  'hsCode',
  'price',
  'note',
];

const REQUIRED_FIELDS = new Set(['name', 'origin']);

export const STAGE_CODES = STAGES.map((s) => s.code);

/** 环节中文名 */
export const stageName = (code) => STAGE_INDEX.get(code)?.name ?? code;

function fail(code, error) {
  return { ok: false, code, error };
}

function ok(event) {
  return { ok: true, event };
}

/** 合约入口：所有交易在此路由 */
export function applyTx(state, tx) {
  switch (tx.type) {
    case 'ASSET_REGISTER':
      return registerAsset(state, tx);
    case 'STAGE_RECORD':
      return recordStage(state, tx);
    case 'EVIDENCE_ANCHOR':
      return anchorEvidence(state, tx);
    case 'ASSET_AMEND':
      return amendAsset(state, tx);
    default:
      return fail('E_TX_TYPE', `未知交易类型：${tx.type}`);
  }
}

/* ------------------------------------------------------------------ */
/* 1. 原产地登记：创建商品资产                                          */
/* ------------------------------------------------------------------ */
function registerAsset(state, tx) {
  const payload = tx.payload ?? {};
  const stage = STAGE_INDEX.get('ORIGIN');

  if (state.assets[tx.assetId]) return fail('E_ASSET_EXISTS', `商品编号 ${tx.assetId} 已登记，不可重复创建`);
  if (!payload.name) return fail('E_PAYLOAD', '缺少商品名称');
  if (!payload.origin) return fail('E_PAYLOAD', '缺少原产地信息');
  if (tx.actor.role !== stage.role) {
    return fail('E_FORBIDDEN', `原产地登记须由「${stage.roleName}」角色提交，当前角色为 ${tx.actor.role}`);
  }

  state.assets[tx.assetId] = {
    assetId: tx.assetId,
    name: payload.name,
    category: payload.category ?? '未分类',
    origin: payload.origin,
    originCountry: payload.originCountry ?? '',
    supplier: payload.supplier ?? '',
    spec: payload.spec ?? '',
    batchNo: payload.batchNo ?? '',
    hsCode: payload.hsCode ?? '',
    price: payload.price ?? null,
    createdAt: tx.timestamp,
    createdBy: tx.actor.org,
    currentNode: stage.node,
    currentStage: 'ORIGIN',
    stages: [
      {
        code: 'ORIGIN',
        name: stage.name,
        org: tx.actor.org,
        nodeId: tx.actor.nodeId,
        role: tx.actor.role,
        timestamp: tx.timestamp,
        txId: tx.txId,
        evidenceHash: tx.evidenceHash ?? null,
        payload,
      },
    ],
    evidences: [],
  };

  return ok({ type: 'ASSET_REGISTER', assetId: tx.assetId, stage: 'ORIGIN' });
}

/* ------------------------------------------------------------------ */
/* 2. 环节上链：推进状态机                                             */
/* ------------------------------------------------------------------ */
function recordStage(state, tx) {
  const asset = state.assets[tx.assetId];
  if (!asset) return fail('E_ASSET_NOT_FOUND', `商品 ${tx.assetId} 尚未登记，无法记录环节`);

  const stage = STAGE_INDEX.get(tx.stage);
  if (!stage) return fail('E_STAGE_INVALID', `未知环节：${tx.stage}`);
  if (stage.code === 'ORIGIN') return fail('E_STAGE_INVALID', '原产地环节请通过商品登记交易提交');

  // R1 角色权限
  if (tx.actor.role !== stage.role) {
    return fail('E_FORBIDDEN', `「${stage.name}」须由「${stage.roleName}」角色提交，当前角色为 ${tx.actor.role}`);
  }

  // 幂等：同一环节只能记录一次
  if (asset.stages.some((s) => s.code === stage.code)) {
    return fail('E_STAGE_DUPLICATE', `「${stage.name}」已上链，不可重复记录`);
  }

  // R2 时序防跳步：前序环节必须已完成
  const prevStage = STAGES[stage.index - 1];
  if (!asset.stages.some((s) => s.code === prevStage.code)) {
    return fail('E_STAGE_ORDER', `环节顺序错误：「${stage.name}」须在「${prevStage.name}」完成后进行`);
  }

  // R3 单证齐备
  if (stage.requireEvidence && !SHA256_HEX.test(tx.evidenceHash ?? '')) {
    return fail('E_EVIDENCE_REQUIRED', `「${stage.name}」必须附具单证哈希（SHA-256）`);
  }

  // 时间单调：不允许补录早于上一环节的记录
  const lastTime = Math.max(...asset.stages.map((s) => new Date(s.timestamp).getTime()));
  if (new Date(tx.timestamp).getTime() < lastTime) {
    return fail('E_TIME_ORDER', '环节时间早于上一环节，疑似补录倒签');
  }

  asset.stages.push({
    code: stage.code,
    name: stage.name,
    org: tx.actor.org,
    nodeId: tx.actor.nodeId,
    role: tx.actor.role,
    timestamp: tx.timestamp,
    txId: tx.txId,
    evidenceHash: tx.evidenceHash ?? null,
    payload: tx.payload ?? {},
  });
  asset.currentStage = stage.code;
  asset.currentNode = tx.payload?.location ?? stage.node;

  return ok({ type: 'STAGE_RECORD', assetId: tx.assetId, stage: stage.code });
}

/* ------------------------------------------------------------------ */
/* 3. 单证存证：只上链哈希，不上链原文                                  */
/* ------------------------------------------------------------------ */
function anchorEvidence(state, tx) {
  const asset = state.assets[tx.assetId];
  if (!asset) return fail('E_ASSET_NOT_FOUND', `商品 ${tx.assetId} 尚未登记，无法存证`);

  const payload = tx.payload ?? {};
  if (!payload.docType) return fail('E_PAYLOAD', '缺少单证类型');
  if (!SHA256_HEX.test(tx.evidenceHash ?? '')) {
    return fail('E_EVIDENCE_REQUIRED', '单证哈希格式非法，须为 64 位十六进制 SHA-256');
  }

  // 监管方只能存证、不能推进业务环节——这是"只读审计 + 抽检存证"的权限边界
  const issuer = payload.issuer ?? tx.actor.org;
  asset.evidences.push({
    docType: payload.docType,
    docNo: payload.docNo ?? '',
    evidenceHash: tx.evidenceHash,
    issuer, // 单证签发机构（由提交方据实声明）
    submitter: tx.actor.org, // 实际把哈希写上链的联盟成员
    nodeId: tx.actor.nodeId,
    timestamp: tx.timestamp,
    txId: tx.txId,
    note: payload.note ?? '',
  });

  const anchorList = state.anchors[tx.evidenceHash] ?? [];
  anchorList.push({
    assetId: tx.assetId,
    docType: payload.docType,
    docNo: payload.docNo ?? '',
    issuer,
    submitter: tx.actor.org,
    txId: tx.txId,
    timestamp: tx.timestamp,
  });
  state.anchors[tx.evidenceHash] = anchorList;

  return ok({ type: 'EVIDENCE_ANCHOR', assetId: tx.assetId, evidenceHash: tx.evidenceHash });
}

/* ------------------------------------------------------------------ */
/* 4. 登记更正：商品档案可修改，但必须留痕                              */
/* ------------------------------------------------------------------ */
/**
 * 链上数据不能"删除"，但现实中登记信息确实会写错（规格、供应商、HS 编码）。
 * 合约允许登记方提交一笔更正交易：旧值 → 新值 → 原因 全部写进 amendments，
 * 任何人重放账本都能看到"改过什么、谁改的、什么时候改的"。
 */
function amendAsset(state, tx) {
  const asset = state.assets[tx.assetId];
  if (!asset) return fail('E_ASSET_NOT_FOUND', `商品 ${tx.assetId} 尚未登记，无法更正`);

  const origin = STAGE_INDEX.get('ORIGIN');
  if (tx.actor.role !== origin.role) {
    return fail('E_FORBIDDEN', `登记信息只能由「${origin.roleName}」更正，当前角色为 ${tx.actor.role}`);
  }
  if (asset.createdBy && asset.createdBy !== tx.actor.org) {
    return fail('E_FORBIDDEN', `该商品由「${asset.createdBy}」登记，只能由登记方本人更正`);
  }

  const payload = tx.payload ?? {};
  const changes = payload.changes ?? {};
  const entries = Object.entries(changes).filter(
    ([key, value]) => AMENDABLE_FIELDS.includes(key) && value !== undefined && value !== null && String(value) !== String(asset[key] ?? ''),
  );

  if (!entries.length) return fail('E_NO_CHANGE', '没有检测到任何字段变化，更正交易被丢弃');

  for (const [key] of entries) {
    if (!REQUIRED_FIELDS.has(key)) continue;
    if (!String(changes[key]).trim()) return fail('E_PAYLOAD', `字段「${key}」不能为空`);
  }

  // 只在首次更正时才挂上 amendments 字段：
  // 历史区块重放不能多出任何字段，否则整条旧链的状态根会全部失配。
  if (!asset.amendments) asset.amendments = [];

  const diff = entries.map(([key, value]) => ({
    field: key,
    from: asset[key] ?? '',
    to: key === 'price' && value !== '' ? Number(value) : value,
  }));

  asset.amendments.push({
    at: tx.timestamp,
    txId: tx.txId,
    by: tx.actor.org,
    nodeId: tx.actor.nodeId,
    reason: payload.reason ?? '',
    changes: diff,
  });

  for (const item of diff) asset[item.field] = item.to;

  return ok({ type: 'ASSET_AMEND', assetId: tx.assetId, fields: diff.map((item) => item.field) });
}

/* ------------------------------------------------------------------ */
/* 查询（只读，不产生状态变更）                                        */
/* ------------------------------------------------------------------ */
export function queryAsset(state, assetId) {
  const asset = state.assets[assetId];
  if (!asset) return null;
  return {
    ...asset,
    progress: {
      completed: asset.stages.length,
      total: STAGES.length,
      percent: Math.round((asset.stages.length / STAGES.length) * 100),
      nextStage: STAGES[asset.stages.length] ?? null,
    },
    stagePlan: STAGES.map((stage) => ({
      ...stage,
      record: asset.stages.find((s) => s.code === stage.code) ?? null,
    })),
  };
}

export function queryAssets(state) {
  return Object.values(state.assets)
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
      total: STAGES.length,
      evidenceCount: asset.evidences.length,
      amendCount: asset.amendments?.length ?? 0,
    }))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export function queryEvidence(state, evidenceHash) {
  return state.anchors[evidenceHash] ?? [];
}
