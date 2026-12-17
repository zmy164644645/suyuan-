// 定义一个区块的类，定义我们此区块链中每个区块的数据结构
class Block {
    // 构造函数，创建一个新的区块对象
    constructor(index, previousHash, timestamp, data, hash, nonce) {
        this.index = index;               // 区块索引
        this.previousHash = previousHash; // 前一个区块的哈希
        this.timestamp = timestamp;       // 时间戳 - 创建区块的时间
        this.data = data;                 // 区块数据（支持字符串或结构化溯源对象）
        this.hash = hash;                 // 当前区块的 hash 值，区块的唯一标识
        this.nonce = nonce;               // 随机数，用于工作量证明的计数器
    }

    // 第一个创世区块（匹配带分隔符与 JSON 序列化后的合法难度哈希）
    static get genesis() {
        return new Block(
            0,
            '0',
            1508270000000,
            'first block',
            '000b46a619521114027f1ec029fb1c2183dc8605cc7faf8a8a8a92fb828df7ab',
            1030
        );
    }
}

// 导出这个 Block 类，让其他文件可以使用
module.exports = Block;
