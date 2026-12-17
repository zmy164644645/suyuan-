'use strict';

const crypto = require('crypto');

const BASE = {
  N1: 'http://127.0.0.1:8080/node/n1',
  N2: 'http://127.0.0.1:8080/node/n2',
  N3: 'http://127.0.0.1:8080/node/n3',
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.reason || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function submit(nodeId, apiPath, body) {
  return request(`${BASE[nodeId]}${apiPath}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

async function submitWithRetry(nodeId, apiPath, body, attempts = 10) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await submit(nodeId, apiPath, body);
    } catch (err) {
      lastError = err;
      await sleep(700);
    }
  }
  throw lastError;
}

async function waitCommitted(nodeId, txId, timeout = 40000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const info = await request(`${BASE[nodeId]}/api/transactions/${txId}`);
    if (info.status === 'COMMITTED') return info;
    if (info.status === 'REJECTED') throw new Error(info.reason || '交易被链码拒绝');
    await sleep(400);
  }
  throw new Error(`等待交易 ${txId} 上链超时`);
}

async function waitNodes() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const statuses = await Promise.all(['N1', 'N2', 'N3'].map(id => request(`${BASE[id]}/api/status`)));
      if (statuses.every(s => s && s.chainId)) return statuses;
    } catch (err) {
      /* retry */
    }
    await sleep(500);
  }
  throw new Error('三个节点尚未全部就绪，请先运行 npm run dev');
}

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

const PRODUCTS = [
  {
    id: 'FTZ-2026-0001',
    name: '新西兰 A2 婴幼儿配方奶粉',
    hsCode: '1901.10.00',
    originCountry: '新西兰',
    batchNo: 'NZ2026-0518',
    manufacturer: 'Fonterra Co-operative Group',
    importer: '海南环球优品供应链有限公司',
    spec: '900g × 6 罐/箱',
    quantity: '12000',
    unit: '箱',
    originPort: '奥克兰港',
    originFactory: '新西兰怀卡托乳品工厂',
    inspectionLab: 'SGS 奥克兰实验室',
    warehouse: 'A3-01',
    blNo: 'COSCO-NZ-88213',
  },
  {
    id: 'FTZ-2026-0002',
    name: '越南 高山阿拉比卡咖啡豆',
    hsCode: '0901.21.00',
    originCountry: '越南',
    batchNo: 'VN2026-042',
    manufacturer: 'Trung Nguyen Coffee JSC',
    importer: '海南海丝国际贸易有限公司',
    spec: '60kg/袋',
    quantity: '800',
    unit: '袋',
    originPort: '胡志明港',
    originFactory: '越南邦美蜀咖啡庄园',
    inspectionLab: 'Eurofins 胡志明实验室',
    warehouse: 'B2-07',
    blNo: 'MSKU-VN-45120',
  },
  {
    id: 'FTZ-2026-0003',
    name: '泰国 金枕头榴莲冻肉',
    hsCode: '0811.90.00',
    originCountry: '泰国',
    batchNo: 'TH2026-077',
    manufacturer: 'Thai Frozen Fruits Co., Ltd.',
    importer: '海南环球优品供应链有限公司',
    spec: '20kg/箱',
    quantity: '2400',
    unit: '箱',
    originPort: '林查班港',
    originFactory: '泰国尖竹汶榴莲加工厂',
    inspectionLab: '泰国 DOA 检疫实验室',
    warehouse: 'C1-12',
    blNo: 'EMCU-TH-77031',
  },
];

function flowOf(p) {
  return [
    ['chuchang_beian', p.originFactory, `批次 ${p.batchNo} 完成生产备案，赋予批次追溯码`],
    ['haiwai_fahu', p.originPort, `完成装船启运，提单号 ${p.blNo}`],
    ['haiyun_yunshu', '国际海运航线', `由 ${p.originPort} 启运，海运至洋浦港`],
    ['baoshui_ruku', `洋浦保税仓 ${p.warehouse}`, '整批入保税仓，温控与货位信息同步上链'],
    ['wenkong_xunjian', `洋浦保税仓 ${p.warehouse}`, '温控巡检正常，温度与湿度记录已上链'],
    ['baoguan_heyan', '海口海关洋浦分局申报大厅', '报关单证核验通过，原产地证书与随附单证一致'],
    ['haiguan_fangxing', '洋浦保税港区卡口', '单证审核与现场查验通过，海关予以放行'],
  ];
}

const EVENT_NODE = {
  chuchang_beian: 'N2',
  haiwai_fahu: 'N2',
  haiyun_yunshu: 'N3',
  baoshui_ruku: 'N3',
  wenkong_xunjian: 'N3',
  baoguan_heyan: 'N1',
  haiguan_fangxing: 'N1',
};

const EVIDENCE_TEMPLATES = [
  { category: '原产地证书', node: 'N2', ext: 'pdf' },
  { category: '检验检疫证书', node: 'N1', ext: 'pdf' },
  { category: '装箱单', node: 'N3', ext: 'xlsx' },
];

async function main() {
  console.log('等待三节点联盟链就绪...');
  const statuses = await waitNodes();
  console.log(`节点在线：${statuses.map(s => `${s.nodeId}(高度 ${s.height})`).join(' / ')}`);

  const existing = await request(`${BASE.N2}/api/products`);
  if (existing.items && existing.items.length > 0) {
    console.log(`已存在 ${existing.items.length} 个链上商品，跳过演示数据注入。`);
    console.log('如需重新灌入，请先执行 npm run reset 并重启服务。');
    return;
  }

  console.log('\n[1/3] 登记进口商品（贸易企业节点签名上链）...');
  await Promise.all(
    PRODUCTS.map(async p => {
      const result = await submitWithRetry('N2', '/api/products', p);
      await waitCommitted('N2', result.txId);
      console.log(`  ✓ ${p.id}  ${p.name}`);
    })
  );

  console.log('\n[2/3] 按业务流转逐个环节上链（各方节点分别签名）...');
  for (let stage = 0; stage < 7; stage += 1) {
    await Promise.all(
      PRODUCTS.map(async p => {
        const [eventType, location, description] = flowOf(p)[stage];
        const nodeId = EVENT_NODE[eventType];
        const result = await submitWithRetry(nodeId, `/api/products/${p.id}/events`, {
          eventType,
          location,
          description,
        });
        await waitCommitted(nodeId, result.txId);
      })
    );
    const label = flowOf(PRODUCTS[0])[stage];
    console.log(`  ✓ 环节 ${stage + 1}/7  ${label[0]}（${label[1]}）`);
  }

  console.log('\n[3/3] 上传随附单证存证（SHA-256 摘要上链）...');
  for (const p of PRODUCTS) {
    await Promise.all(
      EVIDENCE_TEMPLATES.map(async (tpl, index) => {
        const digest = sha256(`${p.id}:${tpl.category}:v1`);
        const result = await submitWithRetry(tpl.node, '/api/evidences', {
          fileName: `${tpl.category}-${p.id}.${tpl.ext}`,
          fileSize: 186240 + index * 15420,
          fileHash: digest,
          category: tpl.category,
          productId: p.id,
          note: `${p.name} 批次 ${p.batchNo} 的${tpl.category}`,
        });
        await waitCommitted(tpl.node, result.txId);
      })
    );
    console.log(`  ✓ ${p.id} 三份随附单证已存证`);
  }

  const firstHash = sha256(`${PRODUCTS[0].id}:原产地证书:v1`);
  const verified = await request(`${BASE.N1}/api/evidences/verify`, {
    method: 'POST',
    body: JSON.stringify({ hash: firstHash }),
  });
  console.log(`\n存证验真自检：${verified.found ? '通过' : '失败'}（命中 ${verified.records.length} 条链上记录）`);

  const stats = await request(`${BASE.N1}/api/stats`);
  console.log('\n演示数据注入完成：');
  console.log(`  区块高度 ${stats.height}，链上交易 ${stats.totalTxs} 笔，商品 ${stats.productCount} 个，存证 ${stats.evidenceCount} 份`);
  console.log('  打开 http://127.0.0.1:5173 查看溯源与存证全流程。');
}

main().catch(err => {
  console.error('注入失败：', err.message);
  process.exit(1);
});
