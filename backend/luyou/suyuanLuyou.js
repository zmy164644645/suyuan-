'use strict';

/**
 * 溯源路由
 * 为商品录入溯源环节，由对应业务方节点签名后上链。
 */
const express = require('express');
const juese = require('../peizhi/juesePeizhi.js');
const bendiShuju = require('../gongju/bendiShuju.js');
const qianming = require('../gongju/qianmingGongju.js');
const kehu = require('../gongju/qukuailianKehu.js');

function yiBu(chuli) {
    return (req, res, next) => Promise.resolve(chuli(req, res, next)).catch(next);
}

module.exports = function suyuanLuyou({ nodeId }) {
    const router = express.Router();

    // 新增溯源环节
    router.post(
        '/products/:id/events',
        yiBu(async (req, res) => {
            const actor = juese.memberOf(nodeId);
            const body = req.body || {};
            const payload = {
                productId: req.params.id,
                eventType: String(body.eventType || ''),
                location: String(body.location || '').trim(),
                description: String(body.description || '').trim(),
                dataHash: String(body.dataHash || '').trim(),
            };

            const tx = qianming.goujianJiaoyi('TRACE_EVENT', payload, actor);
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

    return router;
};
