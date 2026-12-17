/**
 * Merkle 树
 * ------------------------------------------------------------------
 * 作用：把区块内 N 笔交易压缩成一个 32 字节根哈希写入区块头。
 *   - 任意一笔交易变动 → 根哈希变化 → 区块哈希失效（不可篡改的数学基础）
 *   - 单笔交易存在性可用 O(log N) 的证明路径独立验证，无需拉取整块
 *
 * 构造规则：
 *   叶子节点 = SHA256(txId)
 *   父节点   = SHA256(左子 + 右子)
 *   奇数层末位自复制（Bitcoin 同款处理）
 */
import { sha256 } from './crypto.js';

/** 构造 Merkle 树，返回根哈希、各层节点与全部叶子 */
export function buildMerkle(leaves = []) {
  const leafHashes = leaves.map((leaf) => sha256(String(leaf)));
  if (leafHashes.length === 0) {
    return { root: sha256('EMPTY_TREE'), layers: [[]], leaves: [] };
  }
  const layers = [leafHashes];
  let current = leafHashes;
  while (current.length > 1) {
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i];
      const right = i + 1 < current.length ? current[i + 1] : left;
      next.push(sha256(left + right));
    }
    layers.push(next);
    current = next;
  }
  return { root: current[0], layers, leaves: leafHashes };
}

/** 生成第 index 个叶子的 Merkle 证明路径 */
export function merkleProof(leaves = [], index = 0) {
  const { root, layers } = buildMerkle(leaves);
  if (layers[0].length === 0) return { root, proof: [], index, valid: false };
  const proof = [];
  let idx = index;
  for (let level = 0; level < layers.length - 1; level += 1) {
    const layer = layers[level];
    const isRightNode = idx % 2 === 1;
    const siblingIdx = isRightNode ? idx - 1 : idx + 1;
    const sibling = siblingIdx < layer.length ? layer[siblingIdx] : layer[idx];
    proof.push({ position: isRightNode ? 'left' : 'right', hash: sibling });
    idx = Math.floor(idx / 2);
  }
  return { root, proof, index, valid: true };
}

/** 用证明路径验证某叶子是否属于该根 */
export function verifyMerkleProof(leaf, proof, root) {
  let hash = sha256(String(leaf));
  for (const step of proof) {
    hash = step.position === 'left' ? sha256(step.hash + hash) : sha256(hash + step.hash);
  }
  return hash === root;
}
