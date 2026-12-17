'use strict';

/**
 * 单证路由
 * 随附单证只把 SHA-256 摘要与元数据上链，原文件留在业务方本地。
 */
const express = require('express');
const juese = require('../peizhi/juesePeizhi.js');
const bendiShuju = require('../gongju/bendiShuju.js');
const qianming = require('../gongju/qianmingGongju.js');
const kehu = require('../gongju/qukuailianKehu.js');

function yiBu(chuli) {
    return (req, res, next) => Promise.resolve(chuli(req, res, next)).catch(next);
}

module.exports = function danzhengLuyou({ nodeId }) {
    const router = express.Router();

    // 存证列表
    router.get(
        '/evidences',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const items = bendiShuju.listEvidences('');
            res.json({ items, total: items.length });
        })
    );

    // 新增存证
    router.post(
        '/evidences',
        yiBu(async (req, res) => {
            const actor = juese.memberOf(nodeId);
            const body = req.body || {};
            const payload = {
                fileName: String(body.fileName || '').trim(),
                fileSize: Number(body.fileSize) || 0,
                fileHash: String(body.fileHash || '').toLowerCase(),
                category: String(body.category || '其他材料').trim(),
                productId: String(body.productId || '').trim(),
                note: String(body.note || '').trim(),
            };

            const tx = qianming.goujianJiaoyi('EVIDENCE_ANCHOR', payload, actor);
            await bendiShuju.huanxin({ qiangzhi: true });
            const jiancha = juese.validateTransaction(tx, { state: bendiShuju.state, actor });
            if (!jiancha.ok) {
                return res.status(400).json({ message: jiancha.reason });
            }

            const block = await kehu.tijiaoShangLian(tx);
            await bendiShuju.huanxin({ qiangzhi: true });
            res.status(202).json({
                txId: tx.id,
                txHash: qianming.zhaiyaoJiaoyi(tx),
                status: 'COMMITTED',
                blockHeight: block.index,
            });
        })
    );

    // 按文件摘要验真
    router.post(
        '/evidences/verify',
        yiBu(async (req, res) => {
            const zhaiyao = String((req.body && req.body.hash) || '').toLowerCase();
            if (!/^[0-9a-f]{64}$/.test(zhaiyao)) {
                return res.status(400).json({ message: '请输入合法的 SHA-256 摘要（64 位十六进制）' });
            }

            await bendiShuju.huanxin();
            const records = bendiShuju.state.evidences
                .filter((item) => item.fileHash === zhaiyao)
                .map((item) => {
                    const index = bendiShuju.txIndex.get(item.txId);
                    return {
                        fileName: item.fileName,
                        fileSize: item.fileSize,
                        category: item.category,
                        productId: item.productId,
                        uploaderName: item.uploaderName,
                        timestamp: item.timestamp,
                        blockHeight: index ? index.blockHeight : null,
                        blockHash: index ? index.blockHash : null,
                        txId: item.txId,
                    };
                });

            const zuiXin = bendiShuju.latestBlock();
            res.json({
                hash: zhaiyao,
                found: records.length > 0,
                records,
                verifiedAt: Date.now(),
                chainHeight: zuiXin ? zuiXin.index : 0,
            });
        })
    );

    return router;
};
