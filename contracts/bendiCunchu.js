const fs = require('fs');
const path = require('path');

/**
 * 确保存储目录存在，不存在时自动递归创建
 */
function querenMuluCunzai(muluLujing) {
    if (!fs.existsSync(muluLujing)) {
        fs.mkdirSync(muluLujing, { recursive: true });
    }
}

/**
 * 公共能力：从本地 JSON 文件读取区块链账本
 */
function syDuquQukuailian(wenjianLujing) {
    if (!wenjianLujing || !fs.existsSync(wenjianLujing)) {
        return null;
    }

    try {
        const wenbenNeirong = fs.readFileSync(wenjianLujing, 'utf8');
        if (!wenbenNeirong.trim()) {
            return null;
        }
        const qukuaiShuzu = JSON.parse(wenbenNeirong);
        if (!Array.isArray(qukuaiShuzu) || qukuaiShuzu.length === 0) {
            return null;
        }
        return qukuaiShuzu;
    } catch (err) {
        console.log('=-=-=-=-=-=', '读取本地账本文件失败:', err.message);
        return null;
    }
}

/**
 * 公共能力：将区块链账本写入本地 JSON 文件
 */
function syBaocunQukuailian(wenjianLujing, qukuaiShuzu) {
    if (!wenjianLujing) {
        return;
    }
    const muluLujing = path.dirname(wenjianLujing);
    querenMuluCunzai(muluLujing);
    fs.writeFileSync(wenjianLujing, JSON.stringify(qukuaiShuzu, null, 2), 'utf8');
}

module.exports = {
    syDuquQukuailian,
    syBaocunQukuailian
};
