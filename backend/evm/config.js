/**
 * 链上部署信息加载
 * ------------------------------------------------------------------
 * 后端不猜合约地址：地址、ABI、成员账户、chainId 全部来自
 * chain/deployments/local.json（由 chain/scripts/deploy.js 部署后写出）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const deploymentFile = path.join(root, 'chain/deployments/local.json');

export function deploymentPath() {
  return deploymentFile;
}

export function hasDeployment() {
  return fs.existsSync(deploymentFile);
}

export function loadChainDeployment() {
  if (!hasDeployment()) {
    const error = new Error('链上合约尚未部署：请先执行 npm run chain:deploy，或直接用 npm start（会自动启动 Hardhat 节点并部署）');
    error.code = 'E_NO_DEPLOYMENT';
    throw error;
  }
  const deployment = JSON.parse(fs.readFileSync(deploymentFile, 'utf8'));
  const artifactFile = path.join(root, deployment.contract.abi);
  if (!fs.existsSync(artifactFile)) {
    throw new Error(`找不到合约 ABI：${artifactFile}，请先执行 npm run chain:compile`);
  }
  const artifact = JSON.parse(fs.readFileSync(artifactFile, 'utf8'));
  return { ...deployment, abi: artifact.abi, root };
}

/** 取某个联盟成员的链上账户（地址 + 私钥），确保「一人一把钥匙」 */
export function memberKeyOf(deployment, nodeId) {
  const account = deployment.members.find((item) => item.nodeId === nodeId);
  if (!account) throw new Error(`部署产物里找不到 ${nodeId} 的链上账户，请重新执行部署`);
  return account;
}

/** 把 64 位十六进制摘要（SHA-256）转成 bytes32，供合约写入 */
export function toBytes32(hex) {
  if (typeof hex !== 'string') return null;
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) return null;
  return `0x${clean.toLowerCase()}`;
}

/** bytes32 → 0x 开头的十六进制字符串（空值返回 null，保持前端"未附单证"的展示） */
export function fromBytes32(value) {
  if (!value) return null;
  const hex = String(value);
  if (/^0x0{64}$/.test(hex)) return null;
  return hex.toLowerCase();
}
