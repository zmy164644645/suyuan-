/**
 * 交易（Transaction）
 * ------------------------------------------------------------------
 * 设计要点：
 *   1. txId = 交易内容的哈希，内容任何一位变化 txId 必变（防篡改、天然去重）
 *   2. 交易由联盟成员的节点私钥签名，网关/前端无法伪造身份（准入控制）
 *   3. 交易里只放业务字段与**单证哈希**，不放单证原文（链上存证 ≠ 链上存文件）
 */
import { hashObject, sign, verify, randomHex } from './crypto.js';

export const TX_TYPES = {
  ASSET_REGISTER: 'ASSET_REGISTER', // 原产地登记，创建商品资产
  STAGE_RECORD: 'STAGE_RECORD', // 记录一个流转环节
  EVIDENCE_ANCHOR: 'EVIDENCE_ANCHOR', // 单证哈希存证
  ASSET_AMEND: 'ASSET_AMEND', // 登记信息更正（留痕）
};

export const TX_TYPE_NAME = {
  ASSET_REGISTER: '商品登记',
  STAGE_RECORD: '环节上链',
  EVIDENCE_ANCHOR: '单证存证',
  ASSET_AMEND: '登记更正',
};

/** 交易摘要：只覆盖业务语义字段，不含签名本身 */
export function txIdOf(tx) {
  return hashObject({
    type: tx.type,
    assetId: tx.assetId,
    stage: tx.stage ?? null,
    evidenceHash: tx.evidenceHash ?? null,
    payload: tx.payload ?? {},
    timestamp: tx.timestamp,
    nonce: tx.nonce ?? null,
    actor: {
      nodeId: tx.actor?.nodeId ?? null,
      org: tx.actor?.org ?? null,
      role: tx.actor?.role ?? null,
      address: tx.actor?.address ?? null,
    },
  });
}

/**
 * 由节点构造并签名一笔交易。
 * 注意：actor 信息取自节点自身的联盟成员档案，不接受外部传入——
 * 这是"只有联盟成员能写入账本"的技术落点。
 */
export function createTx({ member, privateKey, type, assetId, stage, payload, evidenceHash, timestamp }) {
  const tx = {
    type,
    assetId,
    stage: stage ?? null,
    evidenceHash: evidenceHash ?? null,
    payload: payload ?? {},
    timestamp: timestamp ?? new Date().toISOString(),
    nonce: randomHex(4),
    actor: {
      nodeId: member.nodeId,
      org: member.org,
      role: member.role,
      address: member.address,
    },
  };
  tx.txId = txIdOf(tx);
  tx.signature = sign(privateKey, tx.txId);
  return tx;
}

/** 校验交易：结构完整性 + 身份准入 + 签名有效 + txId 未被篡改 */
export function verifyTx(tx, members) {
  if (!tx || !tx.type || !tx.assetId) return { ok: false, error: '交易结构不完整' };
  const member = members.find((m) => m.nodeId === tx.actor?.nodeId);
  if (!member) return { ok: false, error: `提交方 ${tx.actor?.nodeId} 不是联盟成员` };
  if (member.org !== tx.actor.org || member.role !== tx.actor.role) {
    return { ok: false, error: '交易声明的组织角色与联盟档案不一致' };
  }
  if (txIdOf(tx) !== tx.txId) return { ok: false, error: '交易摘要不一致（内容被修改）' };
  if (!verify(member.publicKey, tx.txId, tx.signature)) return { ok: false, error: '交易签名无效' };
  return { ok: true };
}
