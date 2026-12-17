/**
 * 单元测试：不启动链，验证密码学工具、事件投影与错误码映射
 * 运行：node --test test/unit.test.js
 *
 * 合约本身的行为由 chain/test/TraceRegistry.test.js 覆盖（在 Hardhat 里跑）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { sha256, canonical, hashObject, generateKeyPair, sign, verify, addressOf } from '../backend/core/crypto.js';
import { Projection } from '../backend/evm/projection.js';
import { translate, errorNameOf } from '../backend/evm/errors.js';
import { toBytes32, fromBytes32 } from '../backend/evm/config.js';

const ZERO32 = `0x${'00'.repeat(32)}`;
const h32 = (text) => `0x${sha256(text)}`;

const STAGES = [
  { code: 'ORIGIN', index: 0, name: '原产地登记', role: 'merchant', roleName: '品牌经销', node: '海外产地', requireEvidence: false },
  { code: 'TRANSPORT', index: 1, name: '跨境运输', role: 'logistics', roleName: '跨境物流', node: '洋浦港', requireEvidence: false },
  { code: 'CUSTOMS', index: 2, name: '口岸申报查验', role: 'customs', roleName: '口岸监管', node: '海口海关', requireEvidence: true },
  { code: 'BONDED', index: 3, name: '保税仓储', role: 'warehouse', roleName: '保税仓储', node: '保税仓', requireEvidence: true },
  { code: 'DISTRIBUTION', index: 4, name: '分销流通', role: 'merchant', roleName: '品牌经销', node: '分销网络', requireEvidence: false },
  { code: 'RETAIL', index: 5, name: '零售签收', role: 'merchant', roleName: '品牌经销', node: '终端门店', requireEvidence: false },
];

const members = [
  { nodeId: 'peer0', role: 'customs', roleName: '口岸监管' },
  { nodeId: 'peer3', role: 'merchant', roleName: '品牌经销' },
];

function freshProjection() {
  return new Projection({ stages: STAGES, members });
}

const registered = (overrides = {}) => ({
  name: 'AssetRegistered',
  args: {
    assetId: 'FTZ-TEST-0001',
    name: '新西兰 A2 全脂奶粉',
    category: '乳制品',
    origin: '新西兰 · 怀卡托',
    originCountry: '新西兰 (NZ)',
    supplier: 'Waikato Dairy',
    spec: '800g/罐',
    batchNo: 'NZ-WK-2026-1180',
    hsCode: '0402.21.00',
    price: '219',
    note: '',
    createdBy: '海南优选跨境商品有限公司',
    createdByNodeId: 'peer3',
    timestamp: 1764547200000n,
    txHash: h32('register'),
    ...overrides,
  },
  transactionHash: h32('register'),
  blockNumber: 8n,
});

/* ---------------------------------------------------------------- 密码学 */
test('SHA-256：同一输入稳定输出 64 位十六进制', () => {
  const digest = sha256('自贸港');
  assert.equal(digest.length, 64);
  assert.equal(digest, sha256('自贸港'));
  assert.notEqual(digest, sha256('自贸区'));
});

test('哈希对象：字段顺序不影响结果（canonical 序列化）', () => {
  const a = hashObject({ name: 'x', price: 1 });
  const b = hashObject({ price: 1, name: 'x' });
  assert.equal(a, b);
  assert.equal(canonical({ b: 2, a: 1 }), canonical({ a: 1, b: 2 }));
});

test('secp256k1：签名可验证，改内容即失效', () => {
  const pair = generateKeyPair();
  const digest = hashObject({ assetId: 'FTZ-TEST-0001', type: 'ASSET_REGISTER' });
  const signature = sign(pair.privateKey, digest);
  assert.equal(verify(pair.publicKey, digest, signature), true);
  assert.equal(verify(pair.publicKey, hashObject({ assetId: 'X' }), signature), false);
  assert.equal(addressOf(pair.publicKey).length, 42);
});

/* ---------------------------------------------------------------- 字节转换 */
test('bytes32 与十六进制摘要互转：非法输入返回 null / 空值', () => {
  const hex = 'a'.repeat(64);
  assert.equal(toBytes32(hex), `0x${hex}`);
  assert.equal(toBytes32(`0x${hex}`), `0x${hex}`);
  assert.equal(toBytes32('abc'), null);
  assert.equal(toBytes32(null), null);
  assert.equal(fromBytes32(`0x${hex}`), `0x${hex}`);
  assert.equal(fromBytes32(ZERO32), null);
});

/* ---------------------------------------------------------------- 事件投影 */
test('投影：登记事件生成与旧接口一致的资产视图', () => {
  const projection = freshProjection();
  projection.apply(registered());

  const asset = projection.queryAsset('FTZ-TEST-0001');
  assert.equal(asset.name, '新西兰 A2 全脂奶粉');
  assert.equal(asset.price, 219);
  assert.equal(asset.currentStage, 'ORIGIN');
  assert.equal(asset.stages.length, 1);
  assert.equal(asset.stages[0].role, 'merchant');
  assert.equal(asset.progress.completed, 1);
  assert.equal(asset.progress.total, 6);
  assert.equal(asset.progress.percent, 17);
  assert.equal(asset.progress.nextStage.code, 'TRANSPORT');
  assert.equal(asset.stagePlan.length, 6);
  assert.equal(asset.stagePlan[1].record, null);
  assert.equal(projection.counters.businessTx, 1);
});

test('投影：环节、单证、更正三类事件依次累加', () => {
  const projection = freshProjection();
  projection.apply(registered());
  projection.apply({
    name: 'StageRecorded',
    args: {
      assetId: 'FTZ-TEST-0001',
      code: 1n,
      org: '洋浦港国际物流有限公司',
      nodeId: 'peer1',
      role: 'logistics',
      timestamp: 1764550800000n,
      evidenceHash: h32('提单'),
      location: '陶朗加港 → 洋浦港（在途）',
      payloadJson: JSON.stringify({ vessel: 'MAERSK ESSEN' }),
      txHash: h32('stage1'),
    },
    transactionHash: h32('stage1'),
    blockNumber: 9n,
  });
  projection.apply({
    name: 'EvidenceAnchored',
    args: {
      assetId: 'FTZ-TEST-0001',
      evidenceHash: h32('提单'),
      docType: '海运提单',
      docNo: 'BL2026NZ0312',
      issuer: '马士基航运',
      submitter: '洋浦港国际物流有限公司',
      nodeId: 'peer1',
      timestamp: 1764550860000n,
      note: '',
      txHash: h32('anchor1'),
    },
    transactionHash: h32('anchor1'),
    blockNumber: 10n,
  });
  projection.apply({
    name: 'AssetAmended',
    args: {
      assetId: 'FTZ-TEST-0001',
      field: 'price',
      fromValue: '219',
      toValue: '228',
      reason: '供应商调价',
      byOrg: '海南优选跨境商品有限公司',
      nodeId: 'peer3',
      timestamp: 1764551000000n,
      txHash: h32('amend1'),
    },
    transactionHash: h32('amend1'),
    blockNumber: 11n,
  });

  const asset = projection.queryAsset('FTZ-TEST-0001');
  assert.equal(asset.stages.length, 2);
  assert.equal(asset.currentStage, 'TRANSPORT');
  assert.equal(asset.currentNode, '陶朗加港 → 洋浦港（在途）');
  assert.equal(asset.evidences.length, 1);
  assert.equal(asset.evidences[0].docType, '海运提单');
  assert.equal(asset.amendments.length, 1);
  assert.equal(asset.amendments[0].changes[0].from, 219);
  assert.equal(asset.amendments[0].changes[0].to, 228);
  assert.equal(asset.price, 228);
  assert.equal(projection.evidenceCount, 1);
  assert.equal(projection.queryEvidence(h32('提单')).length, 1);
});

test('投影：篡改事件单独记录，不计入业务交易数', () => {
  const projection = freshProjection();
  projection.apply(registered());
  const before = projection.counters.businessTx;
  projection.apply({
    name: 'StorageCorrupted',
    args: { assetId: 'FTZ-TEST-0001', field: 'origin', forgedValue: '【伪造】来源不明仓库' },
    transactionHash: h32('corrupt'),
    blockNumber: 12n,
  });
  assert.equal(projection.counters.businessTx, before);
  assert.equal(projection.corruptions.length, 1);
  assert.equal(projection.corruptions[0].field, 'origin');
});

test('投影：重复交易幂等，不会重复计数', () => {
  const projection = freshProjection();
  projection.apply(registered());
  projection.apply(registered());
  assert.equal(projection.counters.businessTx, 1);
  assert.equal(projection.queryAsset('FTZ-TEST-0001').stages.length, 1);
});

/* ---------------------------------------------------------------- 错误码 */
test('错误映射：合约自定义错误翻译回业务码与中文提示', () => {
  assert.equal(errorNameOf({ revert: { name: 'RoleMismatch' } }), 'RoleMismatch');

  const forbidden = translate({ revert: { name: 'RoleMismatch' } }, null, {});
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.code, 'E_FORBIDDEN');

  const stage = translate({ revert: { name: 'StageDuplicate' } }, null, { stageName: '口岸申报查验' });
  assert.equal(stage.code, 'E_STAGE_DUPLICATE');
  assert.match(stage.error, /口岸申报查验/);

  const unknown = translate(new Error('connection reset'), null, {});
  assert.equal(unknown.code, 'E_CONTRACT');
});
