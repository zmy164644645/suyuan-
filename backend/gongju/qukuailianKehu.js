'use strict';

/**
 * 区块链客户端
 * 后端不直接操作账本，而是通过 HTTP 调用三个区块链节点：
 * 1. GET /nodeinfo  查询节点高度、校验状态与邻居数；
 * 2. GET /blocks    拉取整条链用于重放业务状态；
 * 3. POST /mineBlock 提交交易数据，由对应业务方节点挖矿出块，再通过 P2P 同步给其他节点。
 */
const { MEMBERS, memberOf } = require('../peizhi/juesePeizhi.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function dizhi(member) {
    return `http://${member.host}:${member.httpPort}`;
}

async function qingqiu(member, luJing, options = {}, chaoshi = 3000) {
    const kongzhi = new AbortController();
    const dingshi = setTimeout(() => kongzhi.abort(), chaoshi);
    try {
        const xiangying = await fetch(`${dizhi(member)}${luJing}`, { ...options, signal: kongzhi.signal });
        const shuju = await xiangying.json().catch(() => ({}));
        if (!xiangying.ok) {
            throw new Error(shuju.error || shuju.message || `区块链节点 ${member.id} 返回 ${xiangying.status}`);
        }
        return shuju;
    } finally {
        clearTimeout(dingshi);
    }
}

// 单个节点状态（把链端 /nodeinfo 统一成后端使用的字段）
async function jiedianZhuangtai(member) {
    const xinxi = await qingqiu(member, '/nodeinfo', {}, 1500);
    const kuaiShu = Number(xinxi.blockCount) || 1;
    return {
        nodeId: member.id,
        juese: xinxi.juese,
        blockCount: kuaiShu,
        height: Math.max(kuaiShu - 1, 0),
        hash: xinxi.latestHash,
        valid: Boolean(xinxi.valid),
        peers: Number(xinxi.peerCount) || 0,
        p2pPort: xinxi.p2pPort,
        httpPort: xinxi.apiPort,
        timestamp: Date.now(),
        uptime: 0,
    };
}

// 读取链上区块（from 为起始高度）
async function duquLian(from = 0, youxianNodeId = null) {
    const shunxu = youxianNodeId
        ? [memberOf(youxianNodeId), ...MEMBERS.filter((m) => m.id !== youxianNodeId)]
        : MEMBERS;

    let zuihouCuowu = null;
    for (const member of shunxu) {
        if (!member) continue;
        try {
            const qukuaiShuzu = await qingqiu(member, '/blocks', {}, 5000);
            const items = (Array.isArray(qukuaiShuzu) ? qukuaiShuzu : []).filter(
                (block) => Number(block.index) >= from
            );
            const zuiXin = items[items.length - 1];
            return { nodeId: member.id, height: zuiXin ? zuiXin.index : 0, items };
        } catch (err) {
            zuihouCuowu = err;
        }
    }
    throw new Error(`无法连接区块链节点：${zuihouCuowu ? zuihouCuowu.message : '全部离线'}`);
}

// 所有节点状态
async function jiedianLieBiao() {
    return Promise.all(
        MEMBERS.map(async (member) => {
            try {
                const zhuangtai = await jiedianZhuangtai(member);
                return { ...member, online: true, zhuangtai };
            } catch (err) {
                return { ...member, online: false, zhuangtai: null };
            }
        })
    );
}

// 等待三个节点高度一致（写入前对齐，避免分叉）
async function dengdaiYizhi(chaoshi = 6000) {
    const kaishi = Date.now();
    while (Date.now() - kaishi < chaoshi) {
        const zhuangtai = await Promise.all(
            MEMBERS.map(async (member) => {
                try {
                    return await jiedianZhuangtai(member);
                } catch (err) {
                    return null;
                }
            })
        );
        if (zhuangtai.every(Boolean)) {
            const gaodus = zhuangtai.map((item) => item.height);
            if (Math.max(...gaodus) === Math.min(...gaodus)) {
                return gaodus[0];
            }
        }
        await sleep(100);
    }
    throw new Error('区块链节点同步超时，请稍后重试');
}

// 等待所有节点追上指定高度
async function dengdaiGaodu(gaodu, chaoshi = 6000) {
    const kaishi = Date.now();
    while (Date.now() - kaishi < chaoshi) {
        const zhuangtai = await Promise.all(
            MEMBERS.map(async (member) => {
                try {
                    return await jiedianZhuangtai(member);
                } catch (err) {
                    return null;
                }
            })
        );
        if (zhuangtai.every((item) => item && item.height >= gaodu)) {
            return true;
        }
        await sleep(100);
    }
    throw new Error('区块已生成，但部分节点尚未同步完成');
}

// 写操作串行化：同一时间只允许一个节点出块，避免 PoW 分叉
let duilie = Promise.resolve();
function xuliehua(renwu) {
    const jieguo = duilie.then(renwu, renwu);
    duilie = jieguo.then(
        () => undefined,
        () => undefined
    );
    return jieguo;
}

// 提交一笔交易：由发送方节点挖矿出块，并等待三节点同步完成
async function tijiaoShangLian(tx) {
    const member = memberOf(tx.senderId);
    if (!member) {
        throw new Error(`未知发送节点 ${tx.senderId}`);
    }
    return xuliehua(async () => {
        await dengdaiYizhi();
        const block = await qingqiu(
            member,
            '/mineBlock',
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ data: tx }),
            },
            15000
        );
        await dengdaiGaodu(block.index);
        return block;
    });
}

module.exports = {
    dizhi,
    qingqiu,
    jiedianZhuangtai,
    jiedianLieBiao,
    duquLian,
    dengdaiYizhi,
    dengdaiGaodu,
    tijiaoShangLian,
};
