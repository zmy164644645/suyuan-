/**
 * 节点入口（兼容层）
 * ------------------------------------------------------------------
 * 账本层已换成 Hardhat EVM：Solidity 合约 + 单条链，五个联盟成员各自持
 * 一个链上账户。实现见 backend/evm/peer.js，对外 HTTP 接口保持不变，
 * 因此网关、数据仓库索引器与前端都不用改。
 *
 * 第一版 PBFT 节点存档在 backend/_legacy/pbft-peer.js。
 */
export { Peer, createPeer } from '../evm/peer.js';
