/**
 * 世界状态（World State）
 * ------------------------------------------------------------------
 * 区块链只保证"交易日志不可篡改"，业务查询需要的是"当前状态"。
 * 因此每个节点在本地维护一份状态数据库：
 *     状态 = 从创世块开始，逐笔重放全部交易 → 合约执行结果
 *
 * 关键性质：
 *   - 重放是确定性的（合约内不读时钟、不读随机数、不读外部接口）
 *   - 因此 5 个节点对同一批交易必然得到同一个 stateRoot
 *   - stateRoot 写进区块头 → 谁偷偷改了状态库，一算就知道
 */
import { hashObject } from './crypto.js';
import { applyTx } from '../../contracts/index.js';

/** 空状态 */
export function createState() {
  return {
    assets: {}, // 商品资产表：assetId -> 资产档案与全流程轨迹
    anchors: {}, // 单证存证索引：evidenceHash -> 锚定记录[]
    meta: { txCount: 0 },
  };
}

/** 把一批交易依次喂给合约执行，任何一笔失败即整块拒绝 */
export function applyBlock(state, block) {
  for (const tx of block.transactions) {
    const result = applyTx(state, tx);
    if (!result.ok) {
      const error = new Error(result.error);
      error.code = result.code;
      error.tx = tx;
      throw error;
    }
    state.meta.txCount += 1;
  }
  return state;
}

/** 状态根：整个状态库的指纹 */
export function stateRootOf(state) {
  return hashObject(state);
}

/** 从整条链重放状态（节点启动、同步追块、篡改恢复时使用） */
export function replay(blocks) {
  let state = createState();
  for (const block of blocks) {
    if (!block.transactions || block.transactions.length === 0) continue;
    state = applyBlock(state, block);
  }
  return state;
}

/** 深拷贝状态（出块前试算用，不能污染本地已确认状态） */
export const cloneState = (state) => structuredClone(state);
