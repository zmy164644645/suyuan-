'use strict';

/**
 * 重置区块链账本：删除三个链节点保存的链上数据，重启后从创世区块开始。
 * 业务方签名密钥保留，避免每次重置都更换身份。
 */
const fs = require('fs');
const path = require('path');

const CHAIN_DIR = path.join(__dirname, '..', 'contracts', 'data');

if (!fs.existsSync(CHAIN_DIR)) {
    console.log('暂无链上数据，无需重置。');
} else {
    for (const name of fs.readdirSync(CHAIN_DIR)) {
        if (/^chain-\d+\.json$/.test(name)) {
            fs.unlinkSync(path.join(CHAIN_DIR, name));
            console.log(`已删除链上数据 ${name}`);
        }
    }
}

console.log('账本已重置（业务方签名密钥保留）。重新执行 npm run dev 后从创世区块开始。');
