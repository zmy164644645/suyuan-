'use strict';

/**
 * 签名工具
 * 每个业务方持有一对 Ed25519 密钥，写入链上的交易都由发送方私钥签名。
 * 交易上链后，任何节点都能用发送方公钥验签，保证数据来源可信。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { MEMBERS } = require('../peizhi/juesePeizhi.js');

const MIYAO_WENJIAN = path.join(__dirname, '..', '..', 'data', 'backend-keys.json');
// 链端公钥白名单（只含公钥，链节点据此独立验签）
const BAIMINGDAN_WENJIAN = path.join(__dirname, '..', '..', 'contracts', 'keys', 'gongyaoBaimingdan.json');

// 业务节点 → 链端角色
const JIEDIAN_DAO_JUESE = {
    N2: 'gongyingshang',
    N3: 'wuliu',
    N1: 'haiguan',
};

// 链端允许各角色签发的流转环节（与 backend/peizhi/juesePeizhi.js 的 EVENT_TYPES 对齐）
const JUESE_YUNXU_HUANJIE = {
    gongyingshang: ['chuchang_beian', 'haiwai_fahu'],
    wuliu: ['haiyun_yunshu', 'baoshui_ruku', 'wenkong_xunjian'],
    haiguan: ['baoguan_heyan', 'haiguan_fangxing'],
};

let miyaoBiao = null;

// 把任意内容转成用于签名的字符串
function zhuanWenben(neirong) {
    return typeof neirong === 'string' ? neirong : JSON.stringify(neirong);
}

// 计算 SHA-256 摘要
function zhaiyao(neirong) {
    return crypto.createHash('sha256').update(zhuanWenben(neirong)).digest('hex');
}

// 生成一对 Ed25519 密钥（PEM 用于签名，Base64 用于展示）
function shengchengMiyao() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    return {
        publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
        privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        publicKeyBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    };
}

// 使用私钥签名，返回十六进制签名串
function qianming(privateKeyPem, neirong) {
    const huanchong = crypto.sign(null, Buffer.from(zhuanWenben(neirong)), crypto.createPrivateKey(privateKeyPem));
    return huanchong.toString('hex');
}

// 使用公钥校验签名
function jiaoyan(publicKeyPem, neirong, qianmingHex) {
    try {
        if (!publicKeyPem || !qianmingHex) {
            return false;
        }
        return crypto.verify(
            null,
            Buffer.from(zhuanWenben(neirong)),
            crypto.createPublicKey(publicKeyPem),
            Buffer.from(String(qianmingHex), 'hex')
        );
    } catch (err) {
        return false;
    }
}

// 加载（或首次生成）三个业务方的密钥
function jiazaiMiyao() {
    if (miyaoBiao) {
        return miyaoBiao;
    }

    let yiyou = null;
    try {
        yiyou = JSON.parse(fs.readFileSync(MIYAO_WENJIAN, 'utf8'));
    } catch (err) {
        yiyou = null;
    }

    miyaoBiao = {};
    let xuyaoBaocun = !yiyou;
    for (const member of MEMBERS) {
        const jiu = yiyou && yiyou[member.id];
        if (jiu && jiu.privateKey && jiu.publicKey) {
            miyaoBiao[member.id] = jiu;
        } else {
            const sheng = shengchengMiyao();
            miyaoBiao[member.id] = {
                publicKey: sheng.publicKey,
                privateKey: sheng.privateKey,
                publicKeyBase64: sheng.publicKeyBase64,
            };
            xuyaoBaocun = true;
        }
    }

    if (xuyaoBaocun) {
        fs.mkdirSync(path.dirname(MIYAO_WENJIAN), { recursive: true });
        fs.writeFileSync(MIYAO_WENJIAN, JSON.stringify(miyaoBiao, null, 2));
        console.log('+++++++++++', `已生成/更新业务方签名密钥: ${MIYAO_WENJIAN}`);
    }
    return miyaoBiao;
}

// 交易签名内容（发送方、类型、时间、负载、随机数）
function qianmingNeirong(tx) {
    return `${tx.type}|${tx.senderId}|${tx.timestamp}|${JSON.stringify(tx.payload)}|${tx.nonce}`;
}

// 用发送方私钥对交易签名
function qianmingJiaoyi(tx) {
    const miyao = jiazaiMiyao()[tx.senderId];
    if (!miyao) {
        throw new Error(`节点 ${tx.senderId} 没有可用密钥`);
    }
    return qianming(miyao.privateKey, qianmingNeirong(tx));
}

// 用发送方公钥校验交易签名
function jiaoyanJiaoyi(tx, publicKeyPem) {
    return jiaoyan(publicKeyPem, qianmingNeirong(tx), tx.signature);
}

// 获取某节点的公钥（PEM，用于验签）
function gongyao(nodeId) {
    const miyao = jiazaiMiyao()[nodeId];
    return miyao ? miyao.publicKey : null;
}

// 获取某节点的公钥（Base64，用于界面展示）
function gongyaoBase64(nodeId) {
    const miyao = jiazaiMiyao()[nodeId];
    return miyao ? miyao.publicKeyBase64 : null;
}

// 计算交易哈希（用于浏览器展示与比对）
function zhaiyaoJiaoyi(tx) {
    return zhaiyao(tx);
}

// 构造一笔待上链交易（含签名）
function goujianJiaoyi(type, payload, actor) {
    const tx = {
        id: `TX${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        type,
        senderId: actor.id,
        senderName: actor.name,
        senderRole: actor.role,
        payload,
        timestamp: Date.now(),
        nonce: crypto.randomUUID(),
    };
    tx.signature = qianmingJiaoyi(tx);
    return tx;
}

// 把三个业务方的公钥同步到链端白名单，链节点据此做独立验签与角色权限校验
function tongbuGongyaoBaimingdan() {
    const miyao = jiazaiMiyao();
    const baimingdan = {};

    for (const member of MEMBERS) {
        const juese = JIEDIAN_DAO_JUESE[member.id];
        if (!juese) continue;
        baimingdan[juese] = {
            gongyao: miyao[member.id].publicKey,
            yunxuHuanjie: JUESE_YUNXU_HUANJIE[juese],
        };
    }

    fs.mkdirSync(path.dirname(BAIMINGDAN_WENJIAN), { recursive: true });
    fs.writeFileSync(BAIMINGDAN_WENJIAN, JSON.stringify(baimingdan, null, 2));
    return BAIMINGDAN_WENJIAN;
}

module.exports = {
    MIYAO_WENJIAN,
    BAIMINGDAN_WENJIAN,
    zhaiyao,
    jiazaiMiyao,
    qianmingNeirong,
    qianmingJiaoyi,
    jiaoyanJiaoyi,
    gongyao,
    gongyaoBase64,
    zhaiyaoJiaoyi,
    goujianJiaoyi,
    tongbuGongyaoBaimingdan,
};
