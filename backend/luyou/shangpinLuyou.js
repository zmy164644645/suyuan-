'use strict';

/**
 * 商品路由
 * 商品登记上链、商品列表与详情查询。
 */
const express = require('express');
const juese = require('../peizhi/juesePeizhi.js');
const bendiShuju = require('../gongju/bendiShuju.js');
const qianming = require('../gongju/qianmingGongju.js');
const kehu = require('../gongju/qukuailianKehu.js');

function yiBu(chuli) {
    return (req, res, next) => Promise.resolve(chuli(req, res, next)).catch(next);
}

module.exports = function shangpinLuyou({ nodeId }) {
    const router = express.Router();

    // 商品列表
    router.get(
        '/products',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const items = bendiShuju.listProducts();
            res.json({ items, total: items.length });
        })
    );

    // 商品详情（含溯源事件与关联存证）
    router.get(
        '/products/:id',
        yiBu(async (req, res) => {
            await bendiShuju.huanxin();
            const shuju = bendiShuju.productDetail(req.params.id);
            if (!shuju) {
                return res.status(404).json({ message: '商品不存在' });
            }
            res.json(shuju);
        })
    );

    // 登记商品：由当前业务方节点签名后上链
    router.post(
        '/products',
        yiBu(async (req, res) => {
            const actor = juese.memberOf(nodeId);
            const body = req.body || {};
            const payload = {
                id: String(body.id || '').trim(),
                name: String(body.name || '').trim(),
                hsCode: String(body.hsCode || '').trim(),
                originCountry: String(body.originCountry || '').trim(),
                batchNo: String(body.batchNo || '').trim(),
                manufacturer: String(body.manufacturer || '').trim(),
                importer: String(body.importer || actor.name).trim(),
                spec: String(body.spec || '').trim(),
                quantity: String(body.quantity || '').trim(),
                unit: String(body.unit || '').trim(),
            };

            const tx = qianming.goujianJiaoyi('PRODUCT_REGISTER', payload, actor);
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

    // 作废商品：仅允许作废尚未产生溯源环节的登记记录
    router.delete(
        '/products/:id',
        yiBu(async (req, res) => {
            const actor = juese.memberOf(nodeId);
            const payload = { id: String(req.params.id || '').trim() };

            const tx = qianming.goujianJiaoyi('PRODUCT_DELETE', payload, actor);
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
