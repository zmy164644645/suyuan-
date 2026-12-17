#!/usr/bin/env node
/**
 * 演示数据灌注
 * ------------------------------------------------------------------
 * 构造三批跨境商品的真实业务链路：
 *   ① 马来西亚冷冻榴莲果肉   —— 走完六环节（已零售签收）
 *   ② 新西兰 A2 全脂奶粉     —— 到保税仓储（在库待分销）
 *   ③ 法国波尔多干红葡萄酒   —— 到口岸报关（已放行待入仓）
 *
 * 每笔单证都以**真实文件的 SHA-256** 上链存证，
 * 前端「存证核验」页直接把 samples/ 里的文件拖进去即可比对通过。
 *
 * 运行前提：联盟链已启动（node backend/start.js）
 * 用法：    node backend/seed/seed.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../core/crypto.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API = process.env.GATEWAY ?? 'http://127.0.0.1:8080';
const SAMPLES = path.join(root, 'samples');

async function api(route, body) {
  const response = await fetch(API + route, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  return response.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function height() {
  const network = await api('/api/network');
  return network.chain?.height ?? 0;
}

async function waitHeight(target, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await height()) >= target) return true;
    await sleep(150);
  }
  return false;
}

function fileHash(assetId, file) {
  const filePath = path.join(SAMPLES, assetId, file);
  if (!fs.existsSync(filePath)) throw new Error(`单证文件缺失：${filePath}`);
  return sha256(fs.readFileSync(filePath));
}

let ok = 0;
let failed = 0;

async function send(label, nodeId, tx) {
  const before = await height();
  const result = await api('/api/tx', { nodeId, ...tx });
  if (!result.ok) {
    failed += 1;
    console.log(`  ✗ ${label}  →  ${result.code ?? ''} ${result.error}`);
    return false;
  }
  const reached = await waitHeight(before + 1);
  if (!reached) {
    failed += 1;
    console.log(`  ✗ ${label}  →  共识超时（交易已广播但未出块）`);
    return false;
  }
  ok += 1;
  console.log(`  ✓ ${label.padEnd(30, ' ')} 区块 #${before + 1}  ${String(result.txId).slice(0, 12)}…`);
  return true;
}

/* ------------------------------------------------------------------ */
/* 单证签发机构（与"存证提交方"区分开：签发方才是文件的权威来源）      */
/* ------------------------------------------------------------------ */
const DOC_ISSUER = {
  原产地证书: (assetId) =>
    assetId.includes('-MY-') ? '马来西亚国际贸易及工业部' : assetId.includes('-NZ-') ? '新西兰海关' : '波尔多工商会',
  海运提单: (assetId) =>
    assetId.includes('-MY-') ? '中远海运集装箱运输有限公司' : assetId.includes('-NZ-') ? '马士基航运 Maersk Line' : '达飞海运 CMA CGM',
  进口货物报关单: () => '海口海关（洋浦港区）',
  入境货物检验检疫证明: () => '海口海关动植物检疫处',
  保税仓库入库单: () => '海南保税仓储服务中心',
};

const issuerOf = (docType, assetId) => DOC_ISSUER[docType]?.(assetId) ?? '未注明签发机构';

/* ------------------------------------------------------------------ */
/* 三批跨境商品                                                        */
/* ------------------------------------------------------------------ */
const PRODUCTS = [
  {
    assetId: 'FTZ-MY-2026-0001',
    title: '马来西亚冷冻猫山王榴莲果肉',
    register: {
      nodeId: 'peer3',
      at: '2026-11-05T02:10:00.000Z',
      payload: {
        name: '冷冻猫山王榴莲果肉',
        category: '冷冻生鲜',
        origin: '马来西亚 · 彭亨州劳勿县',
        originCountry: '马来西亚 (MY)',
        supplier: 'Durian Hill Plantation Sdn. Bhd.',
        spec: '400g/盒 · 12盒/箱',
        batchNo: 'MY-PH-2026-0912',
        hsCode: '0810.60.00',
        price: 268,
      },
    },
    steps: [
      { kind: 'anchor', nodeId: 'peer3', at: '2026-11-05T02:14:00.000Z', file: '原产地证书.txt', docType: '原产地证书', docNo: 'CO-MY-2026-4471' },
      {
        kind: 'stage', nodeId: 'peer1', stage: 'TRANSPORT', at: '2026-11-06T09:30:00.000Z',
        file: '海运提单.txt', docType: '海运提单', docNo: 'BL2026MY0087',
        payload: {
          location: '巴生港 → 洋浦港（在途）',
          vessel: 'COSCO XING WANG / 042E',
          container: 'CSLU2288741 · CSLU2288742',
          temperature: '-18℃ 全程冷链',
          eta: '2026-11-11',
        },
      },
      {
        kind: 'stage', nodeId: 'peer0', stage: 'CUSTOMS', at: '2026-11-12T01:45:00.000Z',
        file: '进口报关单.txt', docType: '进口货物报关单', docNo: 'JK2026-0091',
        payload: {
          location: '海口海关 · 洋浦港区',
          declNo: 'JK2026-0091',
          channel: '机检 + 人工开箱',
          result: '单货相符，予以放行',
          duty: '关税 0%（中国—东盟协定税率）· 增值税 9%',
        },
      },
      { kind: 'anchor', nodeId: 'peer0', at: '2026-11-12T01:52:00.000Z', file: '检验检疫证明.txt', docType: '入境货物检验检疫证明', docNo: 'JY2026-1182' },
      {
        kind: 'stage', nodeId: 'peer2', stage: 'BONDED', at: '2026-11-12T07:20:00.000Z',
        file: '保税入库单.txt', docType: '保税仓库入库单', docNo: 'BS2026-0233',
        payload: {
          location: '洋浦保税港区 B2-07 保税库',
          warehouseNo: 'B2-07',
          temperature: '-18℃',
          stock: '1,200 箱',
          keeper: '李××',
        },
      },
      {
        kind: 'stage', nodeId: 'peer3', stage: 'DISTRIBUTION', at: '2026-11-15T03:00:00.000Z',
        payload: {
          location: '海口 / 三亚 分销网络',
          channel: '跨境电商 1210 保税备货模式',
          quantity: '600 箱',
          consignee: '三亚吉阳跨境商品体验店',
        },
      },
      {
        kind: 'stage', nodeId: 'peer3', stage: 'RETAIL', at: '2026-11-18T10:12:00.000Z',
        payload: {
          location: '三亚吉阳跨境商品体验店',
          orderNo: 'SO202611180017',
          channel: '线上下单 · 门店自提',
          buyer: '张××（已脱敏）',
        },
      },
    ],
  },
  {
    assetId: 'FTZ-NZ-2026-0002',
    title: '新西兰 A2 全脂奶粉',
    register: {
      nodeId: 'peer3',
      at: '2026-11-09T06:00:00.000Z',
      payload: {
        name: 'A2 β-酪蛋白全脂奶粉',
        category: '乳制品',
        origin: '新西兰 · 怀卡托',
        originCountry: '新西兰 (NZ)',
        supplier: 'Waikato Dairy Export Limited',
        spec: '800g/罐 · 6罐/箱',
        batchNo: 'NZ-WK-2026-1180',
        hsCode: '0402.21.00',
        price: 219,
      },
    },
    steps: [
      { kind: 'anchor', nodeId: 'peer3', at: '2026-11-09T06:05:00.000Z', file: '原产地证书.txt', docType: '原产地证书', docNo: 'CO-NZ-2026-1180' },
      {
        kind: 'stage', nodeId: 'peer1', stage: 'TRANSPORT', at: '2026-11-10T08:40:00.000Z',
        file: '海运提单.txt', docType: '海运提单', docNo: 'BL2026NZ0312',
        payload: {
          location: '陶朗加港 → 洋浦港（在途）',
          vessel: 'MAERSK ESSEN / 611W',
          container: 'MSKU7741203',
          temperature: '常温干燥 · 湿度 ≤65%',
          eta: '2026-11-19',
        },
      },
      {
        kind: 'stage', nodeId: 'peer0', stage: 'CUSTOMS', at: '2026-11-20T02:15:00.000Z',
        file: '原产地证书.txt', docType: '原产地证书', docNo: 'CO-NZ-2026-1180',
        payload: {
          location: '海口海关 · 洋浦港区',
          declNo: 'JK2026-0107',
          channel: '机检',
          result: '单证齐全，予以放行',
          duty: '关税 0%（中国—新西兰自贸协定）· 增值税 9%',
        },
      },
      {
        kind: 'stage', nodeId: 'peer2', stage: 'BONDED', at: '2026-11-21T05:30:00.000Z',
        file: '保税入库单.txt', docType: '保税仓库入库单', docNo: 'BS2026-0261',
        payload: {
          location: '洋浦保税港区 B1-03 保税库',
          warehouseNo: 'B1-03',
          temperature: '常温 22℃',
          stock: '900 箱',
          keeper: '陈××',
        },
      },
    ],
  },
  {
    assetId: 'FTZ-FR-2026-0003',
    title: '法国波尔多梅多克干红葡萄酒',
    register: {
      nodeId: 'peer3',
      at: '2026-11-14T03:20:00.000Z',
      payload: {
        name: '波尔多梅多克干红葡萄酒 2019',
        category: '酒类',
        origin: '法国 · 波尔多梅多克',
        originCountry: '法国 (FR)',
        supplier: 'Château Belle-Rive SAS',
        spec: '750ml × 6瓶/箱',
        batchNo: 'FR-BD-2026-0455',
        hsCode: '2204.21.00',
        price: 488,
      },
    },
    steps: [
      { kind: 'anchor', nodeId: 'peer3', at: '2026-11-14T03:26:00.000Z', file: '原产地证书.txt', docType: '原产地证书', docNo: 'CO-FR-2026-0455' },
      {
        kind: 'stage', nodeId: 'peer1', stage: 'TRANSPORT', at: '2026-11-15T09:00:00.000Z',
        file: '海运提单.txt', docType: '海运提单', docNo: 'BL2026FR0455',
        payload: {
          location: '勒阿弗尔港 → 洋浦港（在途）',
          vessel: 'CMA CGM MARCO POLO / 0FL9W',
          container: 'CGMU5584310',
          temperature: '恒温 14℃ · 避光',
          eta: '2026-12-04',
        },
      },
      {
        kind: 'stage', nodeId: 'peer0', stage: 'CUSTOMS', at: '2026-11-22T01:10:00.000Z',
        file: '原产地证书.txt', docType: '原产地证书', docNo: 'CO-FR-2026-0455',
        payload: {
          location: '海口海关 · 洋浦港区',
          declNo: 'JK2026-0132',
          channel: '机检 + 抽样送检（酒类）',
          result: '已放行，待入保税仓',
          duty: '关税 14% · 消费税 10% · 增值税 13%',
        },
      },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* 执行                                                                */
/* ------------------------------------------------------------------ */
async function main() {
  console.log('\n══════ 自贸港跨境商品溯源演示数据灌注 ══════\n');

  let network;
  try {
    network = await api('/api/network');
  } catch (error) {
    console.error(`无法连接应用网关 ${API}，请先执行 node backend/start.js`);
    process.exit(1);
  }
  console.log(`链标识 ${network.chain.chainId} ｜ 当前高度 ${network.chain.height} ｜ 联盟成员 ${network.nodes.length}\n`);

  for (const product of PRODUCTS) {
    console.log(`▶ ${product.assetId}  ${product.title}`);

    const registered = await send(
      '商品登记（原产地）',
      product.register.nodeId,
      {
        type: 'ASSET_REGISTER',
        assetId: product.assetId,
        timestamp: product.register.at,
        payload: product.register.payload,
      },
    );

    if (!registered) {
      console.log('  — 跳过该商品的后续环节\n');
      continue;
    }

    for (const step of product.steps) {
      if (step.kind === 'anchor') {
        await send(`存证 · ${step.docType}`, step.nodeId, {
          type: 'EVIDENCE_ANCHOR',
          assetId: product.assetId,
          timestamp: step.at,
          evidenceHash: fileHash(product.assetId, step.file),
          payload: {
            docType: step.docType,
            docNo: step.docNo,
            issuer: issuerOf(step.docType, product.assetId),
            note: `文件：${step.file}`,
          },
        });
        continue;
      }

      const evidenceHash = step.file ? fileHash(product.assetId, step.file) : null;
      await send(`环节 · ${step.stage}`, step.nodeId, {
        type: 'STAGE_RECORD',
        assetId: product.assetId,
        stage: step.stage,
        timestamp: step.at,
        evidenceHash,
        payload: step.payload,
      });

      if (step.file && step.docType) {
        await send(`存证 · ${step.docType}`, step.nodeId, {
          type: 'EVIDENCE_ANCHOR',
          assetId: product.assetId,
          timestamp: new Date(new Date(step.at).getTime() + 60000).toISOString(),
          evidenceHash,
          payload: {
            docType: step.docType,
            docNo: step.docNo,
            issuer: issuerOf(step.docType, product.assetId),
            note: `随环节上链：${step.file}`,
          },
        });
      }
    }
    console.log('');
  }

  const final = await api('/api/network');
  console.log('══════ 灌注完成 ══════');
  console.log(`成功 ${ok} 笔 ｜ 失败 ${failed} 笔 ｜ 链高度 ${final.chain.height} ｜ 商品 ${final.chain.assetCount} 件 ｜ 状态一致 ${final.health.consistent ? '是' : '否'}`);
  console.log('\n打开 http://127.0.0.1:8080 查看溯源大屏');
  console.log('可溯源商品编号：');
  PRODUCTS.forEach((p) => console.log(`  · ${p.assetId}   ${p.title}`));
  console.log('');
}

main().catch((error) => {
  console.error('灌注失败：', error);
  process.exit(1);
});
