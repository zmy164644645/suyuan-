'use strict';

/**
 * 后端联调测试
 * 前提：区块链三节点 + 后端已启动（npm run dev）。
 * 覆盖：商品登记 → 七个溯源环节 → 单证存证 → 摘要验真 → 统计查询。
 * 注意：测试会产生一个 TEST- 开头的测试商品，可用 npm run reset 清空链上数据。
 */
const crypto = require('crypto');

const BASE = {
    N1: 'http://127.0.0.1:8080/node/n1',
    N2: 'http://127.0.0.1:8080/node/n2',
    N3: 'http://127.0.0.1:8080/node/n3',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let shibai = 0;

function jiancha(tiaojian, mingcheng, xiangqing = '') {
    if (tiaojian) {
        console.log(`[通过] ${mingcheng}${xiangqing ? `  ${xiangqing}` : ''}`);
    } else {
        shibai += 1;
        console.log(`[失败] ${mingcheng}${xiangqing ? `  ${xiangqing}` : ''}`);
    }
}

async function qingqiu(url, options = {}) {
    const res = await fetch(url, {
        headers: { 'content-type': 'application/json' },
        ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
    }
    return data;
}

async function dengdaiFuwu(chaoshi = 30000) {
    const kaishi = Date.now();
    while (Date.now() - kaishi < chaoshi) {
        try {
            const zhuangtai = await qingqiu(`${BASE.N1}/api/status`);
            if (zhuangtai && zhuangtai.chainId) return zhuangtai;
        } catch (err) {
            /* 继续等待 */
        }
        await sleep(500);
    }
    throw new Error('后端服务未就绪，请先执行 npm run dev');
}

async function tijiao(nodeId, luJing, body) {
    const jieguo = await qingqiu(`${BASE[nodeId]}${luJing}`, {
        method: 'POST',
        body: JSON.stringify(body),
    });
    return jieguo;
}

async function dengdaiShangLian(nodeId, txId, chaoshi = 30000) {
    const kaishi = Date.now();
    while (Date.now() - kaishi < chaoshi) {
        const xinxi = await qingqiu(`${BASE[nodeId]}/api/transactions/${txId}`);
        if (xinxi.status === 'COMMITTED') return xinxi;
        await sleep(300);
    }
    throw new Error(`交易 ${txId} 上链超时`);
}

const HUANJIE = [
    ['chuchang_beian', 'N2', '洋浦保税加工厂', '完成生产备案并赋予批次追溯码'],
    ['haiwai_fahu', 'N2', '奥克兰港', '完成装船启运'],
    ['haiyun_yunshu', 'N3', '国际海运航线', '海运途中，航行与温控状态正常'],
    ['baoshui_ruku', 'N3', '洋浦保税仓 A3-01', '整批入保税仓'],
    ['wenkong_xunjian', 'N3', '洋浦保税仓 A3-01', '温控巡检正常，记录已上链'],
    ['baoguan_heyan', 'N1', '海口海关洋浦分局', '报关单证核验通过'],
    ['haiguan_fangxing', 'N1', '洋浦保税港区卡口', '查验通过予以放行'],
];

async function main() {
    console.log('===== 1. 服务连通性 =====');
    const zhuangtai = await dengdaiFuwu();
    console.log(`  后端就绪，当前高度 ${zhuangtai.height}`);

    const meta = await qingqiu(`${BASE.N1}/api/meta`);
    jiancha(meta.members.length === 3, '联盟成员数量为 3', meta.members.map((m) => m.id).join('/'));
    jiancha(meta.algorithm === 'PoW', '共识算法为 PoW', `难度 ${meta.difficulty}`);

    const nodes = await qingqiu(`${BASE.N1}/api/nodes`);
    jiancha(nodes.members.every((m) => m.online), '三个区块链节点在线');

    console.log('\n===== 2. 商品登记上链 =====');
    const chanpinId = `TEST-${Date.now().toString(36).toUpperCase()}`;
    const dengji = await tijiao('N2', '/api/products', {
        id: chanpinId,
        name: '联调测试商品 · 新西兰奶粉',
        hsCode: '1901.10.00',
        originCountry: '新西兰',
        batchNo: 'TEST-2026-001',
        manufacturer: 'Test Manufacturer Ltd.',
        spec: '900g × 6 罐/箱',
        quantity: '10',
        unit: '箱',
    });
    await dengdaiShangLian('N2', dengji.txId);
    jiancha(!!dengji.blockHeight, '商品登记已出块', `区块 #${dengji.blockHeight}`);

    console.log('\n===== 3. 七个溯源环节依次上链 =====');
    for (const [eventType, nodeId, location, description] of HUANJIE) {
        const huanjie = await tijiao(nodeId, `/api/products/${chanpinId}/events`, {
            eventType,
            location,
            description,
        });
        await dengdaiShangLian(nodeId, huanjie.txId);
        console.log(`  [通过] ${eventType} 由 ${nodeId} 签名上链（区块 #${huanjie.blockHeight}）`);
    }

    console.log('\n===== 4. 单证存证与验真 =====');
    const wenjianZhaiyao = crypto.createHash('sha256').update(`${chanpinId}:原产地证书:test`).digest('hex');
    const cunzheng = await tijiao('N2', '/api/evidences', {
        fileName: `原产地证书-${chanpinId}.pdf`,
        fileSize: 182400,
        fileHash: wenjianZhaiyao,
        category: '原产地证书',
        productId: chanpinId,
        note: '后端联调测试存证',
    });
    await dengdaiShangLian('N2', cunzheng.txId);
    jiancha(!!cunzheng.blockHeight, '存证摘要已上链', `区块 #${cunzheng.blockHeight}`);

    const yanzhen = await qingqiu(`${BASE.N1}/api/evidences/verify`, {
        method: 'POST',
        body: JSON.stringify({ hash: wenjianZhaiyao }),
    });
    jiancha(yanzhen.found && yanzhen.records.length === 1, '摘要验真命中链上存证');
    jiancha(!(await qingqiu(`${BASE.N1}/api/evidences/verify`, {
        method: 'POST',
        body: JSON.stringify({ hash: crypto.createHash('sha256').update('不存在的文件').digest('hex') }),
    })).found, '错误摘要无法通过验真');

    console.log('\n===== 5. 溯源结果查询 =====');
    const xiangqing = await qingqiu(`${BASE.N1}/api/products/${chanpinId}`);
    jiancha(xiangqing.events.length === 7, '商品溯源记录为 7 条', `实际 ${xiangqing.events.length} 条`);
    jiancha(xiangqing.product.status === '已放行', '商品最终状态为已放行', xiangqing.product.status);
    jiancha(xiangqing.evidences.length === 1, '商品关联存证为 1 份');

    const tongji = await qingqiu(`${BASE.N1}/api/stats`);
    jiancha(tongji.height > 0 && tongji.totalTxs > 0, '链上统计正常', `高度 ${tongji.height} / 交易 ${tongji.totalTxs}`);

    const qukuai = await qingqiu(`${BASE.N1}/api/blocks/${dengji.blockHeight}`);
    jiancha(qukuai.transactions.length === 1, '区块详情可查到对应交易');
    jiancha(qukuai.block.algorithm === 'PoW' && qukuai.block.nonce >= 0, '区块包含 PoW 工作量证明');

    console.log(`\n===== ${shibai === 0 ? '后端联调测试全部通过' : `后端联调测试失败 ${shibai} 项`} =====`);
    console.log(`测试商品：${chanpinId}`);
    if (shibai > 0) {
        process.exit(1);
    }
}

main().catch((err) => {
    console.error('=-=-=-=-=-=', `测试执行异常: ${err.message}`);
    process.exit(1);
});
