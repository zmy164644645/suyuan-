/**
 * 端到端测试：针对已启动的 Hardhat 联盟链验证真实业务链路
 * 前置：npm start（会自动拉起 Hardhat 节点并部署合约）+ npm run seed
 * 运行：node --test test/e2e.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../backend/core/crypto.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.GATEWAY ?? 'http://127.0.0.1:8080';
const SKIP = '联盟链未启动：请先执行 npm start 与 npm run seed';

let online = false;
try {
  const response = await fetch(`${API}/api/network`, { signal: AbortSignal.timeout(2000) });
  online = response.ok;
} catch {
  online = false;
}

const t = (name, fn) => test(name, { skip: online ? false : SKIP }, fn);
const get = (route) => fetch(API + route).then((r) => r.json());
const postTo = (url, body) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const post = (route, body) => postTo(API + route, body);

const fileHash = (assetId, file) =>
  sha256(fs.readFileSync(path.join(root, 'samples', assetId, file)));

t('网络总览：5 个成员接入同一条 EVM 链且状态根一致', async () => {
  const network = await get('/api/network');
  assert.equal(network.nodes.length, 5);
  assert.equal(network.health.online, 5);
  assert.equal(network.health.consistent, true);
  assert.equal(network.consensus.chainType, 'evm');
  assert.equal(network.consensus.memberCount, 5);
  assert.ok(network.consensus.contract?.startsWith('0x'));
  assert.ok(network.chain.height >= 1);
});

t('商品溯源：三件商品都在链上，环节与单证数量正确', async () => {
  const list = await get('/api/assets');
  assert.ok(list.assets.length >= 3);

  const my = await get('/api/asset/FTZ-MY-2026-0001');
  assert.equal(my.asset.stages.length, 6);
  assert.equal(my.asset.progress.percent, 100);
  assert.equal(my.asset.stagePlan.length, 6);
  assert.ok(my.asset.evidences.length >= 4);

  const fr = await get('/api/asset/FTZ-FR-2026-0003');
  assert.equal(fr.asset.currentStage, 'CUSTOMS');
});

t('链上准入：海关账户不能提交原产地登记', async () => {
  const result = await post('/api/tx', {
    type: 'ASSET_REGISTER',
    assetId: `FTZ-E2E-${Date.now()}`,
    payload: { name: '越权测试', origin: '某地' },
    nodeId: 'peer0',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'E_FORBIDDEN');
});

t('时序防跳步：原产地之后不能直接零售签收', async () => {
  const result = await post('/api/tx', {
    type: 'STAGE_RECORD',
    assetId: 'FTZ-FR-2026-0003',
    stage: 'RETAIL',
    payload: { location: '门店' },
    nodeId: 'peer3',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'E_STAGE_ORDER');
});

t('单证齐备：报关环节缺单证哈希会被合约拒绝', async () => {
  const result = await post('/api/tx', {
    type: 'STAGE_RECORD',
    assetId: 'FTZ-FR-2026-0003',
    stage: 'CUSTOMS',
    payload: { location: '海口海关' },
    nodeId: 'peer0',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'E_EVIDENCE_REQUIRED');
});

t('单证核验：samples 里的真实文件哈希能在链上查到锚点', async () => {
  const hash = fileHash('FTZ-NZ-2026-0002', '原产地证书.txt');
  const anchors = await get(`/api/evidence/${hash}`);
  assert.ok(anchors.anchors.length >= 1);
  assert.equal(anchors.anchors[0].assetId, 'FTZ-NZ-2026-0002');
});

t('区块浏览器：区块头含真实 EVM 状态根与交易', async () => {
  const list = await get('/api/blocks?limit=5');
  const withTx = list.blocks.find((block) => block.txCount > 0);
  assert.ok(withTx, '最近 5 个区块里应有含交易的区块');
  assert.ok(withTx.stateRoot.startsWith('0x'));
  assert.ok(withTx.transactions.every((tx) => tx.txId.startsWith('0x')));

  const detail = await get(`/api/block/${withTx.height}`);
  assert.equal(detail.header.height, withTx.height);
  assert.ok(detail.merkle.layers.length >= 1);
  assert.ok(detail.transactions.length >= 1);
});

t('全节点审计：5 个成员全部通过，且状态根一致', async () => {
  const audit = await get('/api/audit');
  assert.equal(audit.summary.online, 5);
  assert.equal(audit.summary.valid, 5);
  assert.equal(audit.summary.unified, true);
  assert.equal(audit.nodes[0].stateMatches, true);
});

t('篡改演示：改写合约存储后审计立刻发现，按事件日志可恢复', async () => {
  // 前置清理：本用例会改写合约存储，若上一轮中断可能残留篡改状态，先按事件日志回填一次
  await postTo('http://127.0.0.1:7001/api/restore', {}).catch(() => null);

  const blocks = await get('/api/blocks?limit=80');
  const target = blocks.blocks.find((block) => block.txCount > 0 && block.height > 1);
  assert.ok(target, '需要一个含业务交易的区块做演示');

  const result = await postTo('http://127.0.0.1:7001/api/tamper', { height: target.height, mode: 'payload' });

  assert.equal(result.ok, true, result.error);
  assert.equal(result.before.verify.valid, true, '前置状态应为审计通过，若失败请先 POST /api/restore');
  assert.equal(result.after.verify.valid, false);
  assert.ok(result.after.payload.origin.startsWith('【伪造】'));

  const restored = await postTo('http://127.0.0.1:7001/api/restore', {});
  assert.equal(restored.restored, true);

  const audit = await get('/api/audit');
  assert.equal(audit.summary.valid, 5);
});
