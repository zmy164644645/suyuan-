/**
 * 链码注册表
 * ------------------------------------------------------------------
 * 所有节点加载同一份合约代码，保证"业务规则全网一份"。
 * 后续新增业务（如仓单质押、关税保函）在此注册即可，无需改动共识层。
 */
import * as traceability from './traceability.js';

export const CONTRACTS = {
  traceability,
};

/** 状态机执行入口：节点与校验器统一调用此函数 */
export function applyTx(state, tx) {
  return traceability.applyTx(state, tx);
}

/** 查询入口 */
export function queryAsset(state, assetId) {
  return traceability.queryAsset(state, assetId);
}

export function queryAssets(state) {
  return traceability.queryAssets(state);
}

export function queryEvidence(state, evidenceHash) {
  return traceability.queryEvidence(state, evidenceHash);
}

export { STAGES, STAGE_CODES, stageName } from './traceability.js';
