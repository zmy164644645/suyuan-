const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// 由业务后端同步过来的纯公钥白名单（不含私钥）
const baimingdanWenjian = path.join(__dirname, 'keys', 'gongyaoBaimingdan.json');

/**
 * 动态读取角色公钥白名单（支持后端先/后启动，无需重启链节点）
 */
function duquGongyaoBaimingdan() {
    if (!fs.existsSync(baimingdanWenjian)) {
        return null;
    }

    try {
        const wenben = fs.readFileSync(baimingdanWenjian, 'utf8');
        if (!wenben.trim()) {
            return null;
        }
        return JSON.parse(wenben);
    } catch (err) {
        console.log('=-=-=-=-=-=', '读取公钥白名单失败:', err.message);
        return null;
    }
}

/**
 * 与后端完全一致的规范待签名原文拼接（固定字段顺序，排除 gongyao 与 qianming）
 */
function pinjieDaiQianmingWenben(shijian) {
    const guifanDuixiang = {
        shijianBianhao: shijian.shijianBianhao || '',
        suyuanMa: shijian.suyuanMa || '',
        shangpinBianma: shijian.shangpinBianma || '',
        shangpinMingcheng: shijian.shangpinMingcheng || '',
        huanjie: shijian.huanjie || '',
        huanjieMingcheng: shijian.huanjieMingcheng || '',
        caozuoJuese: shijian.caozuoJuese || '',
        didian: shijian.didian || '',
        danzhengMingcheng: shijian.danzhengMingcheng || '',
        danzhengHash: shijian.danzhengHash || '',
        beizhu: shijian.beizhu || '',
        shijianchuo: shijian.shijianchuo || 0
    };
    return JSON.stringify(guifanDuixiang);
}

/**
 * 判断区块载荷是否属于自贸港业务溯源事件
 */
function shifouYewuShijian(data) {
    return Boolean(data && typeof data === 'object' && data.caozuoJuese && data.huanjie);
}

/**
 * 公共能力：校验单条溯源事件的 Ed25519 数字签名与角色权限
 * @param {object} shijian 区块 data 载荷
 * @param {boolean} qiangzhiQianming 为 true 时要求业务事件必须携带签名（用于 /mineBlock 新块入口）
 * @returns {string|null} 合法返回 null，不合法返回中文错误原因
 */
function syJiaoyanShijianQianming(shijian, qiangzhiQianming = false) {
    if (!shifouYewuShijian(shijian)) {
        return null;
    }

    const baimingdan = duquGongyaoBaimingdan();
    if (!baimingdan) {
        // 尚未初始化白名单（例如仅运行第一节链端演示）时不阻断
        return null;
    }

    const youQianming = Boolean(shijian.qianming || shijian.gongyao);
    if (!youQianming) {
        if (qiangzhiQianming) {
            return '业务溯源事件缺少角色数字签名（gongyao / qianming），链端拒绝直接上链';
        }
        // 兼容第一节已落盘的历史无签名旧区块
        return null;
    }

    if (!shijian.gongyao || !shijian.qianming) {
        return '数字签名信息不完整（缺少 gongyao 或 qianming）';
    }

    const jueseJilu = baimingdan[shijian.caozuoJuese];
    if (!jueseJilu) {
        return `未知或未授权的角色身份: ${shijian.caozuoJuese}`;
    }

    if (shijian.gongyao !== jueseJilu.gongyao) {
        return `角色 ${shijian.caozuoJuese} 的公钥与链端白名单不匹配（疑似伪造身份）`;
    }

    if (!Array.isArray(jueseJilu.yunxuHuanjie) || !jueseJilu.yunxuHuanjie.includes(shijian.huanjie)) {
        return `链端权限拦截：角色 ${shijian.caozuoJuese} 无权签发环节 ${shijian.huanjie}`;
    }

    try {
        const daiQianmingWenben = pinjieDaiQianmingWenben(shijian);
        const yanzhengTongguo = crypto.verify(
            null,
            Buffer.from(daiQianmingWenben, 'utf8'),
            jueseJilu.gongyao,
            Buffer.from(shijian.qianming, 'base64')
        );
        if (!yanzhengTongguo) {
            return 'Ed25519 数字签名验签失败（事件内容被篡改或非本人私钥签发）';
        }
    } catch (err) {
        return `数字签名格式非法: ${err.message}`;
    }

    return null;
}

module.exports = {
    syJiaoyanShijianQianming,
    duquGongyaoBaimingdan,
    pinjieDaiQianmingWenben,
    baimingdanWenjian
};
