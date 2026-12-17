// 引入 Block 类，用于创建区块对象
const Block = require('./Block.js');
// 引入 Node.js 的 crypto 模块，用于 SHA-256 加密哈希计算
const crypto = require('crypto');
// 引入本地账本持久化工具
const { syDuquQukuailian, syBaocunQukuailian } = require('./bendiCunchu.js');
// 引入链端 Ed25519 数字签名校验工具
const { syJiaoyanShijianQianming } = require('./qianmingJiaoyan.js');

// 创建区块链类 --- 管理整个区块链的核心类
class Blockchain {
    // 初始化一个新的区块链，可选传入本地账本文件路径
    constructor(cunchuLujing = null) {
        this.cunchuLujing = cunchuLujing;
        this.difficulty = 3; // 难度值，控制哈希的生成难度
        this.blockchain = [Block.genesis]; // 初始化区块链中的第一个区块

        if (this.cunchuLujing) {
            this.jiazaiBendiQukuailian();
        }
    }

    // 启动时加载本地持久化账本
    jiazaiBendiQukuailian() {
        const bendiLian = syDuquQukuailian(this.cunchuLujing);
        if (!bendiLian) {
            syBaocunQukuailian(this.cunchuLujing, this.blockchain);
            console.log('+++++++++++', '首次初始化本地账本:', this.cunchuLujing);
            return;
        }

        // 先加载进内存，即使被篡改也不清空，便于后续校验报警与 P2P 同步恢复
        this.blockchain = bendiLian;
        const jiaoyanJieguo = this.jiaoyanQukuailianXiangqing(this.blockchain);
        if (jiaoyanJieguo.valid) {
            console.log('+++++++++++', '本地账本加载成功，当前区块数:', this.blockchain.length);
        } else {
            console.log('=-=-=-=-=-=', '警告：加载的本地账本校验异常 ->', jiaoyanJieguo.reason);
        }
    }

    // 将当前区块链落盘保存到本地 JSON 文件
    baocunBendiQukuailian() {
        if (this.cunchuLujing) {
            syBaocunQukuailian(this.cunchuLujing, this.blockchain);
        }
    }

    // 获取区块链中的所有区块数组
    get() {
        return this.blockchain;
    }

    // 获取区块链中最新的区块（整条链的最末端）
    get latestBlock() {
        return this.blockchain[this.blockchain.length - 1];
    }

    // 验证哈希值是否满足难度要求的函数
    isValidHashDifficulty(hash) {
        let i = 0;
        for (; i < hash.length; i++) {
            if (hash[i] !== '0') {
                break;
            }
        }
        return i >= this.difficulty;
    }

    // 为一个区块对象计算哈希值
    calculateHashForBlock(block) {
        const {
            index,
            previousHash,
            timestamp,
            data,
            nonce
        } = block;
        return this.calculateHash(index, previousHash, timestamp, data, nonce);
    }

    // 通用的计算哈希值方法（采用分隔符与 JSON.stringify 避免对象拼接成 [object Object]）
    calculateHash(index, previousHash, timestamp, data, nonce) {
        const xuliehuaNeirong = `${index}|${previousHash}|${timestamp}|${JSON.stringify(data)}|${nonce}`;
        return crypto.createHash('sha256').update(xuliehuaNeirong).digest('hex');
    }

    // 挖矿方法 -- 创建新的区块并添加到区块链中，返回新区块
    mine(data) {
        const newBlock = this.generateNextBlock(data);
        this.addBlock(newBlock);
        return newBlock;
    }

    // 生成下一个区块的方法 --- 执行工作量证明（挖矿）
    generateNextBlock(data) {
        const nextIndex = this.latestBlock.index + 1;
        const previousHash = this.latestBlock.hash;
        let timestamp = new Date().getTime();
        let nonce = 0;
        let nextHash = this.calculateHash(nextIndex, previousHash, timestamp, data, nonce);

        while (!this.isValidHashDifficulty(nextHash)) {
            nonce = nonce + 1;
            timestamp = new Date().getTime();
            nextHash = this.calculateHash(nextIndex, previousHash, timestamp, data, nonce);
        }

        return new Block(
            nextIndex,
            previousHash,
            timestamp,
            data,
            nextHash,
            nonce
        );
    }

    // 添加区块到区块链并落盘的方法
    addBlock(newBlock) {
        if (!this.isValidNextBlock(newBlock, this.latestBlock)) {
            throw new Error('Error: Invalid Block');
        }
        this.blockchain.push(newBlock);
        this.baocunBendiQukuailian();
        console.log('*-*-*-*------****-----', `新区块 #${newBlock.index} 已上链，hash: ${newBlock.hash}`);
    }

    // 检查单个后继区块的具体错误原因，合法返回 null
    jianchaHoujiQukuai(nextBlock, previousBlock) {
        if (!nextBlock || !previousBlock) {
            return '区块对象为空';
        }
        const nextBlockHash = this.calculateHashForBlock(nextBlock);

        if (previousBlock.index + 1 !== nextBlock.index) {
            return `区块 #${nextBlock.index} 的索引不连续`;
        }
        if (previousBlock.hash !== nextBlock.previousHash) {
            return `区块 #${nextBlock.index} 的 previousHash 与上一区块不匹配`;
        }
        if (nextBlockHash !== nextBlock.hash) {
            return `区块 #${nextBlock.index} 的哈希与内容不匹配（数据可能被篡改）`;
        }
        if (!this.isValidHashDifficulty(nextBlockHash)) {
            return `区块 #${nextBlock.index} 不满足工作量证明难度要求`;
        }
        // 对带签名的业务区块执行 Ed25519 签名与角色权限重验（同时兼容历史无签名旧块）
        const qianmingCuowu = syJiaoyanShijianQianming(nextBlock.data, false);
        if (qianmingCuowu) {
            return `区块 #${nextBlock.index} 签名校验失败: ${qianmingCuowu}`;
        }
        return null;
    }

    // 验证新区块是否是前一个区块的有效后继
    isValidNextBlock(nextBlock, previousBlock) {
        return this.jianchaHoujiQukuai(nextBlock, previousBlock) === null;
    }

    // 详细校验整条区块链，返回出错区块索引与原因
    jiaoyanQukuailianXiangqing(chain = this.blockchain) {
        if (!Array.isArray(chain) || chain.length === 0) {
            return { valid: false, invalidIndex: 0, reason: '区块链为空' };
        }

        if (JSON.stringify(chain[0]) !== JSON.stringify(Block.genesis)) {
            return { valid: false, invalidIndex: 0, reason: '创世区块被修改或不一致' };
        }

        for (let i = 1; i < chain.length; i++) {
            const cuowuYuanyin = this.jianchaHoujiQukuai(chain[i], chain[i - 1]);
            if (cuowuYuanyin) {
                return {
                    valid: false,
                    invalidIndex: chain[i]?.index ?? i,
                    reason: cuowuYuanyin
                };
            }
        }

        return {
            valid: true,
            invalidIndex: -1,
            reason: '区块链校验通过，所有区块完整未被篡改'
        };
    }

    // 验证整条区块链是否合法且有效
    isValidChain(chain = this.blockchain) {
        return this.jiaoyanQukuailianXiangqing(chain).valid;
    }

    // 检查新链是否比当前链更长
    isChainLonger(chain) {
        return chain.length > this.blockchain.length;
    }

    // 替换区块链的方法 --- 用于处理分叉以及本地账本篡改后同步恢复
    replaceChain(newChain) {
        const chuanruYouxiao = this.isValidChain(newChain);
        if (!chuanruYouxiao) {
            throw new Error('Error: Invalid Chain');
        }

        const bendiYouxiao = this.isValidChain(this.blockchain);
        const kenengTihuan = this.isChainLonger(newChain) || (!bendiYouxiao && newChain.length >= this.blockchain.length);

        if (!kenengTihuan) {
            return false;
        }

        this.blockchain = JSON.parse(JSON.stringify(newChain));
        this.baocunBendiQukuailian();
        console.log('+-+-+-+-+-+-+-+-+', '本地区块链已同步替换，最新高度:', this.blockchain.length);
        return true;
    }
}

// 导出 Blockchain 类，让其他文件可以使用
module.exports = Blockchain;
