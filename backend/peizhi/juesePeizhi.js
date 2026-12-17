'use strict';

/**
 * 角色与业务规则配置
 * 1. 联盟成员（三个业务方各一个节点）的节点号、角色、端口；
 * 2. 溯源业务规则（链码）：交易合法性校验 + 世界状态执行。
 * 所有节点复用同一份规则，保证上链与重放结果一致。
 */
const path = require('path');

// 联盟链基础配置
const CHAIN = {
    chainId: 'FTZ-TRACE-CHAIN-2026',
    chainName: '海丝链 · 自贸港跨境商品溯源联盟链',
    genesisTime: 1767225600000,
    nandu: 3, // PoW 难度：哈希前缀 3 个 0
    backendPort: 8090,
    dataMulu: path.join(__dirname, '..', '..', 'data'),
};

// 三个业务方 = 三个节点（链端角色：gongyingshang 供应商 / wuliu 物流 / haiguan 海关）
const MEMBERS = [
    {
        id: 'N1',
        name: '海口海关（洋浦分局）',
        shortName: '海关监管',
        role: 'CUSTOMS',
        orgCode: 'CUSTOMS-HK',
        chainRole: 'haiguan',
        host: '127.0.0.1',
        p2pPort: 2729,
        httpPort: 3003,
    },
    {
        id: 'N2',
        name: '海南环球优品供应链有限公司',
        shortName: '进口贸易',
        role: 'TRADER',
        orgCode: 'TRADE-HN',
        chainRole: 'gongyingshang',
        host: '127.0.0.1',
        p2pPort: 2727,
        httpPort: 3001,
    },
    {
        id: 'N3',
        name: '洋浦港务物流集团有限公司',
        shortName: '港口物流',
        role: 'LOGISTICS',
        orgCode: 'LOGISTICS-YP',
        chainRole: 'wuliu',
        host: '127.0.0.1',
        p2pPort: 2728,
        httpPort: 3002,
    },
];

// 多数派门限（仅用于界面展示）
const QUORUM = Math.ceil((MEMBERS.length * 2) / 3);

function memberOf(id) {
    return MEMBERS.find((member) => member.id === id) || null;
}

// 业务角色标签
const ROLE_LABELS = {
    CUSTOMS: '监管方',
    TRADER: '进口贸易企业',
    LOGISTICS: '港口物流企业',
};

// 交易类型
const TX_TYPES = {
    PRODUCT_REGISTER: '商品登记',
    TRACE_EVENT: '溯源事件',
    EVIDENCE_ANCHOR: '材料存证',
    PRODUCT_DELETE: '商品作废',
};

// 七个溯源环节（顺序、角色权限、前置环节）
// 键名与前端 peizhi/jueseZidian.js 的 huanjieMingchengZidian、链端白名单完全一致
const EVENT_TYPES = {
    chuchang_beian: {
        label: '出厂备案',
        status: '已备案',
        roles: ['TRADER'],
        requires: [],
        step: 1,
    },
    haiwai_fahu: {
        label: '海外离港发货',
        status: '已离港',
        roles: ['TRADER'],
        requires: ['chuchang_beian'],
        step: 2,
    },
    haiyun_yunshu: {
        label: '国际海运运输',
        status: '海运中',
        roles: ['LOGISTICS'],
        requires: ['haiwai_fahu'],
        step: 3,
    },
    baoshui_ruku: {
        label: '自贸港保税入库',
        status: '保税仓在库',
        roles: ['LOGISTICS'],
        requires: ['haiyun_yunshu'],
        step: 4,
    },
    wenkong_xunjian: {
        label: '保税仓温控巡检',
        status: '温控正常',
        roles: ['LOGISTICS'],
        requires: ['baoshui_ruku'],
        step: 5,
    },
    baoguan_heyan: {
        label: '报关单证核验',
        status: '单证已核验',
        roles: ['CUSTOMS'],
        requires: ['wenkong_xunjian'],
        step: 6,
    },
    haiguan_fangxing: {
        label: '自贸港海关查验放行',
        status: '已放行',
        roles: ['CUSTOMS'],
        requires: ['baoguan_heyan'],
        step: 7,
    },
};

const EVENT_ORDER = Object.keys(EVENT_TYPES).sort((a, b) => EVENT_TYPES[a].step - EVENT_TYPES[b].step);

function ok() {
    return { ok: true };
}

function fail(reason) {
    return { ok: false, reason };
}

function createState() {
    return {
        products: {},
        events: [],
        evidences: [],
    };
}

function isBlank(value) {
    return value === undefined || value === null || String(value).trim() === '';
}

// 静态策略校验：角色权限与字段完整性
function checkPolicy(tx, actor) {
    if (!tx || typeof tx !== 'object') return fail('交易格式不合法');
    if (isBlank(tx.id) || isBlank(tx.type) || isBlank(tx.senderId)) return fail('交易字段缺失');
    if (!actor) return fail('交易发送方不在联盟成员列表中');
    const p = tx.payload || {};

    switch (tx.type) {
        case 'PRODUCT_REGISTER': {
            if (actor.role !== 'TRADER') return fail('仅进口贸易企业节点可以登记商品');
            const required = ['id', 'name', 'hsCode', 'originCountry', 'batchNo', 'manufacturer'];
            for (const key of required) {
                if (isBlank(p[key])) return fail(`商品字段「${key}」不能为空`);
            }
            if (!/^[A-Za-z0-9_-]{4,32}$/.test(String(p.id))) {
                return fail('商品编号需为 4-32 位字母、数字、下划线或短横线');
            }
            return ok();
        }
        case 'TRACE_EVENT': {
            const rule = EVENT_TYPES[p.eventType];
            if (!rule) return fail('未知的溯源环节');
            if (!rule.roles.includes(actor.role)) {
                return fail(`「${actor.name}」属于${ROLE_LABELS[actor.role] || actor.role}，无权登记「${rule.label}」环节`);
            }
            if (isBlank(p.productId)) return fail('缺少商品编号');
            if (isBlank(p.location)) return fail('请填写环节发生地点');
            return ok();
        }
        case 'EVIDENCE_ANCHOR': {
            if (isBlank(p.fileName)) return fail('缺少存证文件名');
            if (!/^[0-9a-f]{64}$/.test(String(p.fileHash || '').toLowerCase())) {
                return fail('文件哈希必须为 64 位十六进制 SHA-256 摘要');
            }
            return ok();
        }
        case 'PRODUCT_DELETE': {
            if (actor.role !== 'TRADER') return fail('仅进口贸易企业节点可以作废商品');
            if (isBlank(p.id)) return fail('缺少商品编号');
            return ok();
        }
        default:
            return fail(`未知交易类型：${tx.type}`);
    }
}

// 完整校验：静态策略 + 基于链上状态的业务规则
function validateTransaction(tx, { state, actor }) {
    const policy = checkPolicy(tx, actor);
    if (!policy.ok) return policy;

    const p = tx.payload || {};

    if (tx.type === 'PRODUCT_REGISTER') {
        if (state.products[p.id]) return fail(`商品编号 ${p.id} 已被登记`);
        return ok();
    }

    if (tx.type === 'TRACE_EVENT') {
        const product = state.products[p.productId];
        if (!product) return fail(`商品 ${p.productId} 尚未登记上链`);
        const rule = EVENT_TYPES[p.eventType];
        const existing = state.events.filter((e) => e.productId === p.productId);
        if (existing.some((e) => e.eventType === p.eventType)) {
            return fail(`该商品已完成「${rule.label}」环节，请勿重复提交`);
        }
        for (const requiredType of rule.requires) {
            if (!existing.some((e) => e.eventType === requiredType)) {
                return fail(`前置环节「${EVENT_TYPES[requiredType].label}」尚未完成`);
            }
        }
        return ok();
    }

    if (tx.type === 'EVIDENCE_ANCHOR') {
        if (p.productId && !state.products[p.productId]) {
            return fail(`关联商品 ${p.productId} 不存在`);
        }
        return ok();
    }

    if (tx.type === 'PRODUCT_DELETE') {
        const product = state.products[p.id];
        if (!product) return fail(`商品 ${p.id} 不存在`);
        if (product.deletedAt) return fail(`商品 ${p.id} 已作废`);
        const events = state.events.filter((e) => e.productId === p.id);
        if (events.length) {
            return fail(`商品 ${p.id} 已产生 ${events.length} 条溯源记录，不能作废`);
        }
        return ok();
    }

    return ok();
}

// 执行交易，更新世界状态
function applyTransaction(state, tx, actor) {
    const p = tx.payload || {};

    if (tx.type === 'PRODUCT_REGISTER') {
        state.products[p.id] = {
            id: p.id,
            name: p.name,
            hsCode: p.hsCode || '',
            originCountry: p.originCountry || '',
            batchNo: p.batchNo || '',
            manufacturer: p.manufacturer || '',
            importer: p.importer || actor.name,
            spec: p.spec || '',
            quantity: p.quantity || '',
            unit: p.unit || '',
            status: '已登记',
            lastEventType: null,
            lastEventAt: null,
            registeredAt: tx.timestamp,
            registeredBy: actor.name,
            registeredOrgId: actor.id,
            registerTxId: tx.id,
        };
        return;
    }

    if (tx.type === 'TRACE_EVENT') {
        const rule = EVENT_TYPES[p.eventType];
        state.events.push({
            txId: tx.id,
            productId: p.productId,
            eventType: p.eventType,
            label: rule.label,
            status: rule.status,
            location: p.location,
            description: p.description || '',
            dataHash: p.dataHash || '',
            operatorId: actor.id,
            operatorName: actor.name,
            timestamp: tx.timestamp,
        });
        const product = state.products[p.productId];
        if (product) {
            product.status = rule.status;
            product.lastEventType = p.eventType;
            product.lastEventAt = tx.timestamp;
        }
        return;
    }

    if (tx.type === 'EVIDENCE_ANCHOR') {
        state.evidences.push({
            txId: tx.id,
            fileName: p.fileName,
            fileSize: p.fileSize || 0,
            fileHash: String(p.fileHash).toLowerCase(),
            category: p.category || '其他材料',
            productId: p.productId || '',
            note: p.note || '',
            uploaderId: actor.id,
            uploaderName: actor.name,
            timestamp: tx.timestamp,
        });
        return;
    }

    if (tx.type === 'PRODUCT_DELETE') {
        const product = state.products[p.id];
        if (product) {
            product.status = '已作废';
            product.deletedAt = tx.timestamp;
            product.deletedBy = actor.name;
            product.deleteTxId = tx.id;
        }
    }
}

module.exports = {
    CHAIN,
    MEMBERS,
    QUORUM,
    memberOf,
    EVENT_TYPES,
    EVENT_ORDER,
    ROLE_LABELS,
    TX_TYPES,
    createState,
    checkPolicy,
    validateTransaction,
    applyTransaction,
};
