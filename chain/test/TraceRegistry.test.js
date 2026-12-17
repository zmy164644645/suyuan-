/**
 * 合约测试：四条业务规则 + 权限边界
 * ------------------------------------------------------------------
 * 这些用例直接跑在 Hardhat Network 上（`npm test` in chain/），
 * 与链下节点无关，测的是"合约本身是否守得住规则"。
 */
const assert = require('node:assert/strict');
const { ethers } = require('hardhat');

const ZERO32 = '0x' + '00'.repeat(32);
const hash32 = (text) => ethers.keccak256(ethers.toUtf8Bytes(text));
const txHash = (text) => hash32(text);
const MS = (minute) => 1764547200000 + minute * 60_000; // 2025-12-01 00:00:00Z 起算

async function deployFixture() {
  const [admin, merchant, logistics, customs, warehouse, regulator] = await ethers.getSigners();
  const Registry = await ethers.getContractFactory('TraceRegistry', admin);
  const registry = await Registry.deploy();
  await registry.waitForDeployment();

  const members = { merchant, logistics, customs, warehouse, regulator };
  for (const [role, signer] of Object.entries(members)) {
    await registry.connect(admin).registerMember(signer.address, `peer-${role}`, `${role} 机构`, role);
  }
  await registry.connect(admin).setDemoMode(true);
  return { registry, admin, ...members };
}

async function registerAsset(registry, merchant, overrides = {}) {
  const args = [
    overrides.assetId ?? 'FTZ-TEST-0001',
    overrides.name ?? '新西兰 A2 全脂奶粉',
    overrides.category ?? '乳制品',
    overrides.origin ?? '新西兰怀卡托',
    overrides.originCountry ?? '新西兰',
    overrides.supplier ?? '恒天然',
    overrides.spec ?? '900g/罐',
    overrides.batchNo ?? 'B20260101',
    overrides.hsCode ?? '0402210000',
    overrides.price ?? '268',
    overrides.note ?? '',
    overrides.timestamp ?? MS(0),
    txHash(`register-${overrides.assetId ?? 'FTZ-TEST-0001'}`),
  ];
  return registry.connect(merchant).registerAsset(...args);
}

describe('TraceRegistry 溯源存证合约', function () {
  it('管理员可注册联盟成员，重复注册被拒绝', async function () {
    const { registry, admin, merchant } = await deployFixture();
    assert.equal(Number(await registry.memberCount()), 5);
    await assert.rejects(registry.connect(admin).registerMember(merchant.address, 'dup', 'dup', 'merchant'));
  });

  it('R1 角色权限：只有品牌经销能登记商品', async function () {
    const { registry, customs, merchant } = await deployFixture();
    await assert.rejects(
      registry.connect(customs).registerAsset(
        'FTZ-TEST-0001', '违规登记', '乳制品', '新西兰', '新西兰', '', '', '', '', '', '', MS(0), txHash('x'),
      ),
      /RoleMismatch/,
    );
    await registerAsset(registry, merchant);
    const asset = await registry.getAsset('FTZ-TEST-0001');
    assert.equal(asset.name, '新西兰 A2 全脂奶粉');
    assert.equal(Number(asset.currentStage), 0);
    assert.equal(asset.stages.length, 1);
  });

  it('R2 时序防跳步：不能从原产地直接跳到口岸申报', async function () {
    const { registry, merchant, customs } = await deployFixture();
    await registerAsset(registry, merchant);
    await assert.rejects(
      registry.connect(customs).recordStage('FTZ-TEST-0001', 2, hash32('doc'), '海口海关', '', MS(5), txHash('skip')),
      /StageOrder/,
    );
  });

  it('R2 正常流转：按六环节顺序推进，而且不能重复记录', async function () {
    const { registry, merchant, logistics, customs, warehouse } = await deployFixture();
    await registerAsset(registry, merchant);
    await registry.connect(logistics).recordStage('FTZ-TEST-0001', 1, ZERO32, '洋浦港', '', MS(10), txHash('t1'));
    await registry.connect(customs).recordStage('FTZ-TEST-0001', 2, hash32('报关单'), '海口海关', '', MS(20), txHash('t2'));
    await registry.connect(warehouse).recordStage('FTZ-TEST-0001', 3, hash32('入库单'), '保税仓', '', MS(30), txHash('t3'));
    const asset = await registry.getAsset('FTZ-TEST-0001');
    assert.equal(Number(asset.currentStage), 3);
    assert.equal(asset.stages.length, 4);
    await assert.rejects(
      registry.connect(customs).recordStage('FTZ-TEST-0001', 2, hash32('x'), '海口海关', '', MS(40), txHash('dup')),
      /StageDuplicate/,
    );
  });

  it('R1 角色权限：海关环节不能由物流方提交', async function () {
    const { registry, merchant, logistics } = await deployFixture();
    await registerAsset(registry, merchant);
    await registry.connect(logistics).recordStage('FTZ-TEST-0001', 1, ZERO32, '洋浦港', '', MS(10), txHash('t1'));
    await assert.rejects(
      registry.connect(logistics).recordStage('FTZ-TEST-0001', 2, hash32('doc'), '海口海关', '', MS(20), txHash('t2')),
      /RoleMismatch/,
    );
  });

  it('R3 单证齐备：报关环节缺单证哈希会被拒绝', async function () {
    const { registry, merchant, logistics, customs } = await deployFixture();
    await registerAsset(registry, merchant);
    await registry.connect(logistics).recordStage('FTZ-TEST-0001', 1, ZERO32, '洋浦港', '', MS(10), txHash('t1'));
    await assert.rejects(
      registry.connect(customs).recordStage('FTZ-TEST-0001', 2, ZERO32, '海口海关', '', MS(20), txHash('t2')),
      /EvidenceRequired/,
    );
  });

  it('R4 更正留痕：登记方改字段会写出旧值/新值/原因', async function () {
    const { registry, merchant } = await deployFixture();
    await registerAsset(registry, merchant);
    const receipt = await (
      await registry.connect(merchant).amendAsset(
        'FTZ-TEST-0001', ['price', 'supplier'], ['288', '恒天然集团'], '供应商更名', MS(50), txHash('amend1'),
      )
    ).wait();

    const asset = await registry.getAsset('FTZ-TEST-0001');
    assert.equal(asset.price, '288');
    assert.equal(asset.supplier, '恒天然集团');
    assert.equal(asset.amendments.length, 2);
    assert.equal(asset.amendments[0].fromValue, '268');
    assert.equal(asset.amendments[0].toValue, '288');

    const events = await registry.queryFilter(registry.filters.AssetAmended(), receipt.blockNumber);
    assert.equal(events.length, 2);
    assert.equal(events[0].args.reason, '供应商更名');
  });

  it('R4 更正留痕：没有实际变化或改了不允许的字段会被拒绝', async function () {
    const { registry, merchant } = await deployFixture();
    await registerAsset(registry, merchant);
    await assert.rejects(
      registry.connect(merchant).amendAsset('FTZ-TEST-0001', ['price'], ['268'], '无变化', MS(50), txHash('a')),
      /NoChange/,
    );
    await assert.rejects(
      registry.connect(merchant).amendAsset('FTZ-TEST-0001', ['assetId'], ['FTZ-OTHER'], '改主键', MS(50), txHash('b')),
      /FieldNotAmendable/,
    );
  });

  it('单证存证：同一哈希可被多个机构重复存证，锚点可反查', async function () {
    const { registry, merchant, customs, regulator } = await deployFixture();
    await registerAsset(registry, merchant);
    const docHash = hash32('报关单-2026-0001');
    await registry.connect(customs).anchorEvidence(
      'FTZ-TEST-0001', docHash, '报关单', 'BG-2026-0001', '海口海关', '', MS(20), txHash('e1'),
    );
    await registry.connect(regulator).anchorEvidence(
      'FTZ-TEST-0001', docHash, '报关单', 'BG-2026-0001', '海口海关', '监管抽检比对', MS(25), txHash('e2'),
    );
    const anchors = await registry.getAnchors(docHash);
    assert.equal(anchors.length, 2);
    assert.equal(anchors[1].submitter, 'regulator 机构');
  });

  it('篡改演示：demoCorrupt 关闭时不可调用，开启后可改存储但事件日志不变', async function () {
    const { registry, admin, merchant } = await deployFixture();
    await registerAsset(registry, merchant);
    await registry.connect(admin).setDemoMode(false);
    await assert.rejects(
      registry.connect(merchant).demoCorrupt('FTZ-TEST-0001', 'origin', '伪造产地'),
      /DemoDisabled/,
    );
    await registry.connect(admin).setDemoMode(true);
    await registry.connect(merchant).demoCorrupt('FTZ-TEST-0001', 'origin', '伪造产地');
    const asset = await registry.getAsset('FTZ-TEST-0001');
    assert.equal(asset.origin, '伪造产地');

    // 事件日志仍是原始值 —— 这正是"改存储改不了历史"的技术落点
    const events = await registry.queryFilter(registry.filters.AssetRegistered());
    assert.equal(events[0].args.origin, '新西兰怀卡托');

    await registry.connect(merchant).demoRestore('FTZ-TEST-0001', 'origin', events[0].args.origin);
    assert.equal((await registry.getAsset('FTZ-TEST-0001')).origin, '新西兰怀卡托');
  });
});
