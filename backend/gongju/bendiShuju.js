'use strict';

/**
 * 本地业务数据
 * 从区块链节点拉取区块，按链上顺序重放交易，得到商品、溯源事件、存证等业务状态。
 * 本地只做缓存，真实数据始终以区块链为准。
 */
const juese = require('../peizhi/juesePeizhi.js');
const kehu = require('./qukuailianKehu.js');
const qianming = require('./qianmingGongju.js');

class BendiShuju {
    constructor() {
        this.chongzhi();
        this.zuihouTongbu = 0;
        this.tongbuZhong = null;
    }

    chongzhi() {
        this.blocks = [];
        this.state = juese.createState();
        this.txIndex = new Map();
    }

    // 从区块链同步数据（默认 300ms 内复用缓存）
    async huanxin({ qiangzhi = false } = {}) {
        if (!qiangzhi && Date.now() - this.zuihouTongbu < 300) {
            return this;
        }
        if (this.tongbuZhong) {
            return this.tongbuZhong;
        }
        this.tongbuZhong = this.zhixingHuanxin().finally(() => {
            this.tongbuZhong = null;
        });
        return this.tongbuZhong;
    }

    async zhixingHuanxin() {
        const { items } = await kehu.duquLian(0);
        if (!Array.isArray(items) || items.length === 0) {
            return this;
        }

        const benDiZuiXin = this.blocks[this.blocks.length - 1];
        const yuanZuiXin = items[items.length - 1];
        const meiyouBianhua =
            benDiZuiXin &&
            this.blocks.length === items.length &&
            benDiZuiXin.hash === yuanZuiXin.hash;

        if (!meiyouBianhua) {
            this.chongzhi();
            for (const block of items) {
                this.chuliQukuai(block);
            }
        }
        this.zuihouTongbu = Date.now();
        return this;
    }

    // 处理单个区块：验签 + 业务规则校验 + 应用到世界状态
    chuliQukuai(block) {
        if (block.index === 0) {
            this.blocks.push(block);
            return;
        }

        const tx = block.data;
        if (!tx || !tx.id || !tx.type || !tx.senderId) {
            this.blocks.push(block);
            return;
        }

        const actor = juese.memberOf(tx.senderId);
        if (!actor) {
            this.blocks.push(block);
            return;
        }

        if (!qianming.jiaoyanJiaoyi(tx, qianming.gongyao(tx.senderId))) {
            console.log('=-=-=-=-=-=', `区块 #${block.index} 交易 ${tx.id} 签名校验失败，已跳过`);
            this.blocks.push(block);
            return;
        }

        const jiancha = juese.validateTransaction(tx, { state: this.state, actor });
        if (!jiancha.ok) {
            console.log('=-=-=-=-=-=', `区块 #${block.index} 交易 ${tx.id} 未通过业务规则：${jiancha.reason}`);
            this.blocks.push(block);
            return;
        }

        juese.applyTransaction(this.state, tx, actor);
        this.txIndex.set(tx.id, { tx, blockHeight: block.index, blockHash: block.hash });
        this.blocks.push(block);
    }

    // ---------- 视图数据 ----------

    memberBrief(id) {
        const member = juese.memberOf(id);
        if (!member) {
            return { id, name: id, shortName: id, role: 'UNKNOWN' };
        }
        return {
            id: member.id,
            name: member.name,
            shortName: member.shortName,
            role: member.role,
            orgCode: member.orgCode,
        };
    }

    txSummary(tx) {
        const p = tx.payload || {};
        if (tx.type === 'PRODUCT_REGISTER') return `登记商品「${p.name || p.id}」`;
        if (tx.type === 'TRACE_EVENT') {
            const rule = juese.EVENT_TYPES[p.eventType];
            return `${rule ? rule.label : p.eventType} · ${p.location || ''}`;
        }
        if (tx.type === 'EVIDENCE_ANCHOR') return `存证材料「${p.fileName}」`;
        if (tx.type === 'PRODUCT_DELETE') return `作废商品「${p.id}」`;
        return juese.TX_TYPES[tx.type] || tx.type;
    }

    txBrief(tx) {
        return {
            id: tx.id,
            type: tx.type,
            typeLabel: juese.TX_TYPES[tx.type] || tx.type,
            sender: this.memberBrief(tx.senderId),
            summary: this.txSummary(tx),
            timestamp: tx.timestamp,
            txHash: qianming.zhaiyaoJiaoyi(tx),
        };
    }

    blockBrief(block) {
        if (!block) {
            return null;
        }
        if (block.index === 0) {
            return {
                height: 0,
                hash: block.hash,
                prevHash: block.previousHash,
                merkleRoot: block.hash,
                timestamp: block.timestamp,
                txCount: 0,
                nonce: block.nonce,
                proposer: { id: 'GENESIS', name: '创世区块', shortName: '创世区块', role: 'GENESIS' },
                endorsementCount: 0,
                endorsers: [],
            };
        }

        const tx = block.data || {};
        return {
            height: block.index,
            hash: block.hash,
            prevHash: block.previousHash,
            merkleRoot: qianming.zhaiyaoJiaoyi(tx),
            timestamp: block.timestamp,
            txCount: 1,
            nonce: block.nonce,
            proposer: this.memberBrief(tx.senderId),
            endorsementCount: 0,
            endorsers: [],
        };
    }

    latestBlock() {
        return this.blocks.length ? this.blocks[this.blocks.length - 1] : null;
    }

    listProducts() {
        return Object.values(this.state.products)
            .filter((product) => !product.deletedAt)
            .map((product) => {
                const events = this.state.events.filter((e) => e.productId === product.id);
                const evidences = this.state.evidences.filter((e) => e.productId === product.id);
                return {
                    ...product,
                    eventCount: events.length,
                    evidenceCount: evidences.length,
                    lastEvent: events.length ? events[events.length - 1] : null,
                };
            })
            .sort((a, b) => b.registeredAt - a.registeredAt);
    }

    productEvents(productId) {
        return this.state.events
            .filter((e) => e.productId === productId)
            .map((event) => {
                const index = this.txIndex.get(event.txId);
                return {
                    ...event,
                    blockHeight: index ? index.blockHeight : null,
                    blockHash: index ? index.blockHash : null,
                    txHash: index ? qianming.zhaiyaoJiaoyi(index.tx) : null,
                };
            })
            .sort((a, b) => (a.blockHeight || 0) - (b.blockHeight || 0) || a.timestamp - b.timestamp);
    }

    listEvidences(productId) {
        return this.state.evidences
            .filter((e) => !productId || e.productId === productId)
            .map((event) => {
                const index = this.txIndex.get(event.txId);
                return {
                    ...event,
                    blockHeight: index ? index.blockHeight : null,
                    blockHash: index ? index.blockHash : null,
                };
            })
            .sort((a, b) => b.timestamp - a.timestamp);
    }

    productDetail(id) {
        const product = this.state.products[id];
        if (!product) {
            return null;
        }
        const events = this.productEvents(id);
        const evidences = this.listEvidences(id);
        return {
            product: {
                ...product,
                eventCount: events.length,
                evidenceCount: evidences.length,
            },
            events,
            evidences,
        };
    }

    recentTransactions(limit) {
        const xiang = [];
        for (let i = this.blocks.length - 1; i >= 0 && xiang.length < limit; i -= 1) {
            const block = this.blocks[i];
            if (block.index === 0 || !block.data) continue;
            xiang.push({
                ...this.txBrief(block.data),
                blockHeight: block.index,
                blockHash: block.hash,
            });
        }
        return xiang;
    }

    statsPayload() {
        const shijianChuo = this.blocks.filter((b) => b.index > 0).map((b) => b.timestamp);
        let pingjunJianGe = 0;
        if (shijianChuo.length >= 2) {
            let zongHe = 0;
            for (let i = 1; i < shijianChuo.length; i += 1) {
                zongHe += Math.max(shijianChuo[i] - shijianChuo[i - 1], 0);
            }
            pingjunJianGe = Math.round(zongHe / (shijianChuo.length - 1));
        }

        return {
            height: this.latestBlock() ? this.latestBlock().index : 0,
            totalTxs: this.txIndex.size,
            productCount: Object.values(this.state.products).filter((product) => !product.deletedAt).length,
            eventCount: this.state.events.length,
            evidenceCount: this.state.evidences.length,
            mempool: 0,
            quorum: juese.QUORUM,
            memberCount: juese.MEMBERS.length,
            lastBlock: this.blockBrief(this.latestBlock()),
            genesisTime: juese.CHAIN.genesisTime,
            blockInterval: pingjunJianGe,
            algorithm: 'PoW',
            difficulty: juese.CHAIN.nandu,
        };
    }
}

// 全局单例
module.exports = new BendiShuju();
