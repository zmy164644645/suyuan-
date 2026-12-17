/**
 * Hardhat 配置（账本层）
 * ------------------------------------------------------------------
 * 这个目录是一个独立的 Hardhat 工程，和根项目的 ESM 前端/网关解耦：
 * 根 package.json 是 "type": "module"，而 Hardhat 2 的配置加载器按 CJS 解析，
 * 所以把链工程单独放一个目录，各自用自己的 package.json，互不干扰。
 */
require('@nomicfoundation/hardhat-ethers');

module.exports = {
  solidity: {
    version: '0.8.24',
    settings: {
      optimizer: { enabled: true, runs: 200 },
      // 合约里有 13 个入参的写操作 + 嵌套结构体构造，legacy codegen 会报 stack too deep，
      // 走新 IR 流水线即可（也是 solc 官方推荐的做法）
      viaIR: true,
      // 合约里用了自定义错误与 struct 返回值，默认 EVM 版本即可
      evmVersion: 'paris',
    },
  },
  networks: {
    // 本地开发链：自动出块（收到交易立刻打包），出块人固定为 accounts[0]
    hardhat: {
      chainId: 31337,
      mining: { auto: true, interval: 0 },
      allowUnlimitedContractSize: true,
    },
    // 供 backend 通过 JSON-RPC 连接；由 `npm run chain` 拉起的常驻节点
    localhost: {
      url: 'http://127.0.0.1:8545',
      chainId: 31337,
    },
  },
  paths: {
    sources: './contracts',
    tests: './test',
    cache: './cache',
    artifacts: './artifacts',
  },
  mocha: { timeout: 120000 },
};
