# 第一版自研联盟链（已退役，仅作技术演进存档）

Hardhat 改造后，账本层换成 **Hardhat Network + Solidity 合约**，下列文件不再参与运行：

| 文件 | 原职责 | 现在由谁承担 |
|---|---|---|
| `pbft-peer.js` | 单节点：本地账本 + 三阶段 PBFT + P2P 广播 | `backend/evm/peer.js`（同一套 HTTP 接口，底层走 EVM） |
| `core/chain.js` | 区块结构、哈希链校验、共识证书验证 | EVM 区块（父哈希/状态根由节点维护）+ `verifyIntegrity` |
| `core/state.js` | 世界状态重放、状态根计算 | 合约存储 + 事件投影 `backend/evm/projection.js` |
| `core/transaction.js` | 交易构造与 secp256k1 签名 | EIP-155 交易签名（ethers 自动完成） |
| `core/merkle.js` | 交易号 Merkle 树 | `backend/evm/peer.js` 内的 `buildMerkle` |
| `contracts/` | JS 链码（业务规则在节点内执行） | `chain/contracts/TraceRegistry.sol`（规则在链上强制） |

保留 `backend/core/crypto.js`：`seed` 仍用它计算单证文件的 SHA-256。
