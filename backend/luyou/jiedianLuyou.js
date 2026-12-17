'use strict';

/**
 * 节点路由
 * 提供前端所需的链上概览、区块浏览器、节点状态等查询接口。
 */
const express = require('express');
const juese = require('../peizhi/juesePeizhi.js');
const bendiShuju = require('../gongju/bendiShuju.js');
const qianming = require('../gongju/qianmingGongju.js');
const kehu = require('../gongju/qukuailianKehu.js');

function yiBu(chuli) {
    return (req, res, next) => Promise.resolve(chuli(req, res, next)).catch(next);
}

module.exports = function jiedianLuyou({ nodeId }) {
    const router = express.Router();

    function chengyuanXinxi(member, miyao) {
        return {
            id: member.id,
            name: member.name,
            shortName: member.shortName,
            role: member.role,
            orgCode: member.orgCode,
            port: member.p2pPort,
            p2pPort: member.p2pPort,
            httpPort: member.httpPort,
            publicKey: miyao[member.id] ? miyao[member.id].publicKeyBase64 : null,
        };
    }

    // 联盟元数据
    router.get('/meta', (req, res) => {
        const miyao = qianming.jiazaiMiyao();
        const member = juese.memberOf(nodeId);
        res.json({
            chainId: juese.CHAIN.chainId,
            chainName: juese.CHAIN.chainName,
            genesisTime: juese.CHAIN.genesisTime,
            blockInterval: 0,
            quorum: juese.QUORUM,
            algorithm: 'PoW',
            difficulty: juese.CHAIN.nandu,
            nodeId,
            member: chengyuanXinxi(member, miyao),
            members: juese.MEMBERS.map((item) => chengyuanXinxi(item, miyao)),
            eventTypes: juese.EVENT_ORDER.map((key) => ({ key, ...juese.EVENT_TYPES[key] })),
            roleLabels: juese.ROLE_LABELS,
        });
    });

    // 链上统计
    router.get(
        '/stats',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            res.json(bendiShuju.statsPayload());
        })
    );

    // 总览页聚合接口
    router.get(
        '/overview',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const blockLimit = Math.min(Number(req.query.blocks) || 5, 20);
            const txLimit = Math.min(Number(req.query.txs) || 6, 30);
            res.json({
                stats: bendiShuju.statsPayload(),
                blocks: bendiShuju.blocks
                    .slice()
                    .reverse()
                    .slice(0, blockLimit)
                    .map((block) => bendiShuju.blockBrief(block)),
                transactions: bendiShuju.recentTransactions(txLimit),
            });
        })
    );

    // 三个区块链节点的在线状态
    router.get(
        '/nodes',
        yiBu(async (req, res) => {
            const miyao = qianming.jiazaiMiyao();
            const liebiao = await kehu.jiedianLieBiao();
            res.json({
                quorum: juese.QUORUM,
                blockInterval: 0,
                algorithm: 'PoW',
                difficulty: juese.CHAIN.nandu,
                members: liebiao.map((item) => {
                    const zhuangtai = item.zhuangtai || {};
                    return {
                        ...chengyuanXinxi(item, miyao),
                        url: `http://${item.host}:${item.httpPort}`,
                        online: item.online,
                        height: zhuangtai.height,
                        hash: zhuangtai.hash,
                        mempool: 0,
                        lastBlockTime: zhuangtai.timestamp,
                        uptime: zhuangtai.uptime,
                        peerCount: zhuangtai.peers,
                    };
                }),
            });
        })
    );

    // 区块列表
    router.get(
        '/blocks',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const limit = Math.min(Number(req.query.limit) || 10, 100);
            const offset = Number(req.query.offset) || 0;
            const all = bendiShuju.blocks.slice().reverse();
            res.json({
                total: all.length,
                items: all.slice(offset, offset + limit).map((block) => bendiShuju.blockBrief(block)),
            });
        })
    );

    // 区块详情（支持按高度或哈希查询）
    router.get(
        '/blocks/:key',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const key = req.params.key;
            const block = /^\d+$/.test(key)
                ? bendiShuju.blocks.find((item) => item.index === Number(key))
                : bendiShuju.blocks.find((item) => item.hash === key);

            if (!block) {
                return res.status(404).json({ message: '未找到对应区块' });
            }

            const jianyao = bendiShuju.blockBrief(block);
            const tx = block.index === 0 ? null : block.data;
            const transactions = tx
                ? [
                      {
                          ...bendiShuju.txBrief(tx),
                          payload: tx.payload,
                          signature: tx.signature,
                          hash: qianming.zhaiyaoJiaoyi(tx),
                      },
                  ]
                : [];

            res.json({
                block: {
                    ...jianyao,
                    chainId: juese.CHAIN.chainId,
                    difficulty: juese.CHAIN.nandu,
                    algorithm: 'PoW',
                    proposerInfo: jianyao.proposer,
                    transactions,
                },
                transactions,
                endorsements: [],
            });
        })
    );

    // 最新交易
    router.get(
        '/transactions',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const limit = Math.min(Number(req.query.limit) || 30, 100);
            res.json({
                items: bendiShuju.recentTransactions(limit),
                total: bendiShuju.txIndex.size,
                mempool: 0,
            });
        })
    );

    // 单笔交易状态（供写入后轮询确认）
    router.get(
        '/transactions/:id',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const yinyong = bendiShuju.txIndex.get(req.params.id);
            if (!yinyong) {
                return res.json({ txId: req.params.id, status: 'NOT_FOUND' });
            }
            res.json({
                txId: req.params.id,
                status: 'COMMITTED',
                blockHeight: yinyong.blockHeight,
                blockHash: yinyong.blockHash,
                tx: yinyong.tx,
                summary: bendiShuju.txSummary(yinyong.tx),
            });
        })
    );

    // 当前节点状态
    router.get(
        '/status',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const zuiXin = bendiShuju.latestBlock();
            res.json({
                nodeId,
                chainId: juese.CHAIN.chainId,
                height: zuiXin ? zuiXin.index : 0,
                hash: zuiXin ? zuiXin.hash : null,
                mempool: 0,
                totalTxs: bendiShuju.txIndex.size,
                quorum: juese.QUORUM,
            });
        })
    );

    // 三个节点角色标识（与链端、前端保持一致）
    function jueseBiaoshi(member) {
        const duiying = {
            TRADER: 'gongyingshang',
            LOGISTICS: 'wuliu',
            CUSTOMS: 'haiguan',
        };
        return duiying[member.role] || String(member.role || '').toLowerCase();
    }

    // 节点巡检：在线状态、块高、篡改定位与全网一致性
    router.get(
        '/jiedian/zhuangtai',
        yiBu(async (req, res) => {
            const liebiao = await kehu.jiedianLieBiao();
            const zaixian = liebiao.filter((item) => item.online);
            const gaodus = zaixian.map((item) => item.zhuangtai.height);
            const zuiGaoGaodu = gaodus.length ? Math.max(...gaodus) : 0;
            const cankao = zaixian.find((item) => item.zhuangtai.height === zuiGaoGaodu);
            const cankaoHaxi = cankao ? cankao.zhuangtai.hash : null;

            const jiedianLiebiao = liebiao.map((item) => {
                const zhuangtai = item.zhuangtai || {};
                return {
                    juese: item.online && zhuangtai.juese ? zhuangtai.juese : jueseBiaoshi(item),
                    nodeId: item.id,
                    mingcheng: item.shortName,
                    zaixian: item.online,
                    gaodu: item.online ? zhuangtai.height : null,
                    haxi: item.online ? zhuangtai.hash : null,
                    hefa: item.online ? Boolean(zhuangtai.valid) : false,
                    linjuShu: item.online ? zhuangtai.peers : 0,
                    p2pDuankou: item.p2pPort,
                    apiDuankou: item.httpPort,
                    dizhi: `http://${item.host}:${item.httpPort}`,
                };
            });

            // 篡改定位：离线、链校验失败、块高落后或同高但哈希不一致
            const cuanGaiJiedian = jiedianLiebiao
                .filter(
                    (item) =>
                        !item.zaixian ||
                        !item.hefa ||
                        item.gaodu !== zuiGaoGaodu ||
                        (item.gaodu === zuiGaoGaodu && cankaoHaxi && item.haxi !== cankaoHaxi)
                )
                .map((item) => item.nodeId);

            res.json({
                quanwangYizhi: zaixian.length === liebiao.length && cuanGaiJiedian.length === 0,
                cankaoGaodu: zuiGaoGaodu,
                cankaoHaxi,
                cuanGaiJiedian,
                jianchaShijian: Date.now(),
                jiedianLiebiao,
            });
        })
    );

    // 从健康节点读取完整区块链账本
    router.get(
        '/jiedian/qukuai',
        yiBu(async (req, res) => {
            const lian = await kehu.duquLian(0);
            const qukuaiLieBiao = lian.items.map((block) => ({
                gaodu: block.index,
                haxi: block.hash,
                qianYihaxi: block.previousHash,
                shijianchuo: block.timestamp,
                nonce: block.nonce,
                jiaoyi: block.index === 0 ? null : block.data,
            }));
            res.json({
                laiyuanJiedian: lian.nodeId,
                zuiGaoGaodu: lian.height,
                kuaiShu: qukuaiLieBiao.length,
                qukuaiLieBiao,
            });
        })
    );

    // 一键触发指定角色节点向邻居同步恢复
    router.post(
        '/jiedian/tongbu/:juese',
        yiBu(async (req, res) => {
            const biaoshi = String(req.params.juese || '').toLowerCase();
            const member = juese.MEMBERS.find((item) => jueseBiaoshi(item) === biaoshi);
            if (!member) {
                return res.status(404).json({ message: `未知节点角色 ${req.params.juese}` });
            }
            const jieguo = await kehu.qingqiu(
                member,
                '/sync',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: '{}',
                },
                8000
            );
            res.json({
                nodeId: member.id,
                juese: biaoshi,
                xiaoxi: jieguo.message || `节点 ${member.id} 已向邻居发起同步`,
            });
        })
    );

    // 业务后端健康检查（侧边栏连通性指示灯使用）
    router.get('/jiankang', (req, res) => {
        res.json({
            zhuangtai: 'ok',
            fuwu: 'zimaogang-suyuan-houduan',
            shijianchuo: Date.now(),
        });
    });

    return router;
};
