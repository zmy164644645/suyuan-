/**
 * 区块与链校验
 * ------------------------------------------------------------------
 * 区块头字段（不可篡改的核心）：
 *   chainId      链标识，防止跨链重放
 *   height       高度，必须严格 +1
 *   prevHash     父块哈希，形成单向链表 → 改历史必须重算后续所有块
 *   txRoot       Merkle 根，锁定区块内全部交易
 *   stateRoot    世界状态根，锁定合约执行结果
 *   proposer     出块节点（轮值主节点）
 *   networkHash  联盟成员集合指纹，成员变动即链分叉（准入控制）
 *
 * 一个块要通过 7 道校验才能被接收：
 *   高度连续 → 父哈希匹配 → 区块哈希自洽 → Merkle 根匹配 →
 *   出块人属于联盟且签名有效 → 共识证书票数达标 → 世界状态根一致
 */
import { hashObject, verify } from './crypto.js';
import { buildMerkle } from './merkle.js';
import { createState, stateRootOf } from './state.js';
import { verifyTx } from './transaction.js';
import { applyTx } from '../../contracts/index.js';

export const GENESIS_PREV = '0'.repeat(64);

/** 拜占庭容错阈值：n 个节点最多容忍 f = ⌊(n-1)/3⌋ 个作恶，达成共识需 ⌊2n/3⌋+1 票 */
export const faultTolerance = (n) => Math.floor((n - 1) / 3);
export const quorumOf = (n) => Math.floor((2 * n) / 3) + 1;

/** 共识投票的签名原文 */
export const voteDigest = (height, blockHash, round, voter) =>
  hashObject({ height, blockHash, round, voter });

/** 联盟成员集合指纹 */
export const networkHashOf = (members) =>
  hashObject(
    members
      .map((m) => ({ nodeId: m.nodeId, org: m.org, role: m.role, address: m.address }))
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId)),
  );

/** 区块哈希 = 区块头的哈希 */
export const hashHeader = (header) => hashObject(header);

/** 创世块：全网唯一，内容由联盟配置确定性生成 */
export function genesisBlock(network) {
  const header = {
    chainId: network.chainId,
    chainName: network.chainName,
    height: 0,
    prevHash: GENESIS_PREV,
    timestamp: new Date(network.genesisTime).toISOString(),
    proposer: 'GENESIS',
    txRoot: buildMerkle([]).root,
    stateRoot: stateRootOf(createState()),
    txCount: 0,
    round: 0,
    networkHash: networkHashOf(network.members),
    members: network.members.map((m) => ({ nodeId: m.nodeId, org: m.org, role: m.role, address: m.address })),
  };
  return { header, hash: hashHeader(header), signature: null, certificate: null, transactions: [] };
}

/**
 * 校验单个区块
 * @returns {{ok:boolean, code?:string, error?:string, state?:object}}
 */
export function validateBlock(block, prevBlock, stateBefore, members, options = {}) {
  const { requireCertificate = true } = options;
  const h = block?.header;
  const fail = (code, error) => ({ ok: false, code, error });

  if (!h || !Array.isArray(block.transactions)) return fail('E_STRUCTURE', '区块结构不完整');
  if (h.height !== prevBlock.header.height + 1) return fail('E_HEIGHT', `高度不连续：期望 ${prevBlock.header.height + 1}，实际 ${h.height}`);
  if (h.prevHash !== prevBlock.hash) return fail('E_PREV_HASH', '父区块哈希不匹配（链被截断或重组）');
  if (h.chainId !== prevBlock.header.chainId) return fail('E_CHAIN_ID', '链标识不匹配，拒绝跨链区块');
  if (hashHeader(h) !== block.hash) return fail('E_BLOCK_HASH', '区块哈希校验失败：区块头内容已变更');

  const txRoot = buildMerkle(block.transactions.map((tx) => tx.txId ?? '')).root;
  if (txRoot !== h.txRoot) return fail('E_TX_ROOT', 'Merkle 根不匹配：区块内交易集合被修改');
  if (h.txCount !== block.transactions.length) return fail('E_TX_COUNT', '交易数量与区块头声明不一致');

  const proposer = members.find((m) => m.nodeId === h.proposer);
  if (!proposer) return fail('E_PROPOSER', `出块节点 ${h.proposer} 不是联盟成员`);
  if (!verify(proposer.publicKey, block.hash, block.signature)) {
    return fail('E_PROPOSER_SIG', `出块签名无效：${h.proposer}`);
  }

  if (requireCertificate) {
    const cert = block.certificate;
    const quorum = quorumOf(members.length);
    if (!cert || !Array.isArray(cert.votes)) return fail('E_NO_CERT', '缺少共识证书，不能确认该区块已达成共识');
    const voters = new Set();
    for (const vote of cert.votes) {
      const member = members.find((m) => m.nodeId === vote.voter);
      if (!member) return fail('E_VOTER', `投票节点 ${vote.voter} 不是联盟成员`);
      if (!verify(member.publicKey, voteDigest(h.height, block.hash, cert.round, vote.voter), vote.signature)) {
        return fail('E_VOTE_SIG', `共识投票签名无效：${vote.voter}`);
      }
      voters.add(vote.voter);
    }
    if (voters.size < quorum) return fail('E_QUORUM', `共识票数不足：${voters.size}/${quorum}，不予确认`);
  }

  const state = structuredClone(stateBefore);
  for (const tx of block.transactions) {
    const txCheck = verifyTx(tx, members);
    if (!txCheck.ok) return fail('E_TX_SIG', `交易 ${String(tx.txId).slice(0, 12)}… 校验失败：${txCheck.error}`);
    const result = applyTx(state, tx);
    if (!result.ok) return fail('E_CONTRACT', `合约执行失败 ${String(tx.txId).slice(0, 12)}…：${result.error}`);
    state.meta.txCount += 1;
  }
  if (stateRootOf(state) !== h.stateRoot) {
    return fail('E_STATE_ROOT', '世界状态根不一致：交易内容与声明状态不符');
  }

  return { ok: true, state };
}

/**
 * 全链完整性审计：从创世块逐块重算，输出每一块的检查结论。
 * 这是"不可篡改"的可视化证据——改任何一块，该块及之后全部标红。
 */
export function verifyChain(blocks, members) {
  const errors = [];
  const report = [];
  let state = createState();
  let valid = true;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const checks = {
      hash: hashHeader(block.header) === block.hash,
      linkage: i === 0 ? block.header.prevHash === GENESIS_PREV : block.header.prevHash === blocks[i - 1].hash,
      merkle: buildMerkle(block.transactions.map((t) => t.txId ?? '')).root === block.header.txRoot,
      signature:
        i === 0
          ? true
          : verify(
              members.find((m) => m.nodeId === block.header.proposer)?.publicKey ?? '',
              block.hash,
              block.signature,
            ),
      certificate:
        i === 0
          ? true
          : (() => {
              const cert = block.certificate;
              if (!cert?.votes) return false;
              const quorum = quorumOf(members.length);
              const seen = new Set();
              for (const v of cert.votes) {
                const member = members.find((m) => m.nodeId === v.voter);
                if (!member) continue;
                if (!verify(member.publicKey, voteDigest(block.header.height, block.hash, cert.round, v.voter), v.signature)) continue;
                seen.add(v.voter);
              }
              return seen.size >= quorum;
            })(),
      stateRoot: true,
      contract: true,
    };

    let error = null;
    if (!checks.hash) error = '区块哈希与区块头不符';
    else if (!checks.linkage) error = '父哈希断链';
    else if (!checks.merkle) error = 'Merkle 根不符';
    else if (!checks.signature) error = '出块签名无效';
    else if (!checks.certificate) error = '共识证书无效或票数不足';
    else if (i > 0) {
      const prev = blocks[i - 1];
      const blockCheck = validateBlock(block, prev, state, members);
      if (!blockCheck.ok) {
        error = blockCheck.error;
        checks.stateRoot = blockCheck.code !== 'E_STATE_ROOT';
        checks.contract = blockCheck.code !== 'E_CONTRACT';
      } else {
        state = blockCheck.state;
      }
    }

    if (error) {
      valid = false;
      errors.push({ height: block.header.height, error });
    }
    report.push({
      height: block.header.height,
      hash: block.hash,
      prevHash: block.header.prevHash,
      proposer: block.header.proposer,
      txCount: block.transactions.length,
      ok: !error,
      error,
      checks,
    });
  }

  return {
    valid,
    chainId: blocks[0]?.header.chainId ?? null,
    height: blocks.length - 1,
    checkedBlocks: blocks.length,
    txCount: blocks.reduce((sum, b) => sum + b.transactions.length, 0),
    stateRoot: stateRootOf(blocks.length ? state : createState()),
    errors,
    blocks: report,
  };
}
