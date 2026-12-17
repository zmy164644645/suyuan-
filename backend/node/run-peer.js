/**
 * 节点启动入口（由 start.js 以子进程方式拉起，每个成员一个进程）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Peer } from './peer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const nodeId = process.argv[2];

if (!nodeId) {
  console.error('用法：node backend/node/run-peer.js <nodeId>');
  process.exit(1);
}

const network = JSON.parse(fs.readFileSync(path.join(root, 'backend/data/network.json'), 'utf8'));
const member = network.members.find((m) => m.nodeId === nodeId);

// 账本层换成 EVM 后，节点的身份是 chain/deployments/local.json 里的链上账户，
// 旧的 secp256k1 密钥文件仅作历史存档，不再参与启动。
const keyFile = path.join(root, 'backend/data/keys', `${nodeId}.json`);
const keyPair = fs.existsSync(keyFile) ? JSON.parse(fs.readFileSync(keyFile, 'utf8')) : null;

const peer = new Peer({
  network,
  member,
  members: network.members,
  keyPair,
  dataDir: path.join(root, 'backend/data/peers', nodeId),
});

await peer.start();

process.on('SIGTERM', () => {
  peer.save();
  process.exit(0);
});
process.on('SIGINT', () => {
  peer.save();
  process.exit(0);
});
