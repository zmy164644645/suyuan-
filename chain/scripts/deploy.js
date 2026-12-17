/**
 * 部署脚本：把 TraceRegistry 合约部署到 Hardhat 网络，并完成联盟成员准入
 * ------------------------------------------------------------------
 * 做的事：
 *   1. 用 accounts[9] 作为合约管理员（与 5 个业务成员分离，权限边界清晰）
 *   2. 部署 TraceRegistry
 *   3. 按 config/network.json 的成员档案，把 accounts[0..4] 注册成联盟成员
 *      （地址与私钥由 Hardhat 默认助记词确定性派生，重启后可复现）
 *   4. 打开 demoMode，供"篡改演示"页使用
 *   5. 写出 chain/deployments/local.json，后端只读这个文件，不猜地址
 */
const fs = require('node:fs');
const path = require('node:path');
const hre = require('hardhat');
const { HDNodeWallet } = require('ethers');

const MNEMONIC = process.env.CHAIN_MNEMONIC || 'test test test test test test test test test test test junk';

async function main() {
  const root = path.resolve(__dirname, '../..');
  const networkFile = path.join(root, 'config/network.json');
  const network = JSON.parse(fs.readFileSync(networkFile, 'utf8'));

  const signers = await hre.ethers.getSigners();
  const admin = signers[9];

  console.log(`[deploy] 网络 ${hre.network.name} · 管理员 ${admin.address}`);

  const factory = await hre.ethers.getContractFactory('TraceRegistry', admin);
  const registry = await factory.deploy();
  const tx = registry.deploymentTransaction();
  await registry.waitForDeployment();
  const address = await registry.getAddress();
  console.log(`[deploy] 合约地址 ${address}（部署交易 ${tx.hash}）`);

  const accounts = network.members.map((member, index) => {
    const wallet = HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${index}`);
    return {
      nodeId: member.nodeId,
      name: member.name,
      org: member.org,
      role: member.role,
      roleName: member.roleName,
      address: wallet.address,
      privateKey: wallet.privateKey,
    };
  });

  const connected = registry.connect(admin);
  for (const account of accounts) {
    const receipt = await (
      await connected.registerMember(account.address, account.nodeId, account.org, account.role)
    ).wait();
    console.log(`[deploy] 准入 ${account.nodeId} ${account.name} → ${account.address}（区块 ${receipt.blockNumber}）`);
  }

  await (await connected.setDemoMode(true)).wait();

  const deploymentsDir = path.join(__dirname, '../deployments');
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const payload = {
    provider: 'hardhat',
    network: hre.network.name,
    chainId: Number((await hre.ethers.provider.getNetwork()).chainId),
    rpcUrl: hre.network.config.url || 'http://127.0.0.1:8545',
    contract: {
      name: 'TraceRegistry',
      address,
      deployTx: tx.hash,
      deployedAt: new Date().toISOString(),
      admin: admin.address,
      abi: 'chain/artifacts/contracts/TraceRegistry.sol/TraceRegistry.json',
    },
    demoMode: true,
    members: accounts,
  };
  fs.writeFileSync(path.join(deploymentsDir, 'local.json'), JSON.stringify(payload, null, 2));

  console.log(`[deploy] 联盟成员 ${accounts.length} 个已准入，部署信息写入 chain/deployments/local.json`);
  console.log(`[deploy] 合约 ${address} · chainId ${payload.chainId} · demoMode 已开启`);
}

main().catch((error) => {
  console.error('[deploy] 失败：', error);
  process.exitCode = 1;
});
