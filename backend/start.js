#!/usr/bin/env node
/**
 * 一键启动联盟链网络（Hardhat EVM 版）
 * ------------------------------------------------------------------
 * 干的事：
 *   1. 确保 Hardhat Network 在跑（没跑就拉起来，监听 127.0.0.1:8545）
 *   2. 部署 TraceRegistry 合约，并把 5 个联盟成员的链上账户注册进白名单
 *   3. 以独立子进程拉起 5 个成员节点（各自持私钥）+ 1 个应用网关
 *
 * 用法：
 *   node backend/start.js            正常启动（链上数据保留）
 *   node backend/start.js --reset    重置链（hardhat_reset + 重新部署，账本清空）
 *   node backend/start.js --no-db    不启用 MySQL 索引层
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadDbConfig } from './db/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'backend/data');
const chainDir = path.join(root, 'chain');
const deploymentFile = path.join(chainDir, 'deployments/local.json');
const reset = process.argv.includes('--reset');
const noDb = process.argv.includes('--no-db');

/** 启动横幅里的数据仓库状态（只读配置，不建连接） */
function dbBanner() {
  if (noDb) return '未启用（--no-db，仅链运行）';
  const dbConfig = loadDbConfig();
  if (!dbConfig.enabled) return '未启用（config/database.json 里 enabled=false）';
  return `MySQL ${dbConfig.host}:${dbConfig.port}/${dbConfig.database}（网关启动后自动索引）`;
}

/* ------------------------------------------------------------------ */
/* 联盟配置                                                            */
/* ------------------------------------------------------------------ */
const CONFIG_CANDIDATES = [
  path.join(root, 'config/network.json'),
  path.join(root, 'backend/config/network.json'),
  path.join(root, 'network.json'),
];

function loadConfig() {
  const hit = CONFIG_CANDIDATES.find((p) => fs.existsSync(p));
  if (!hit) {
    console.error('\n[start] 找不到联盟配置文件。已尝试以下位置：');
    CONFIG_CANDIDATES.forEach((p) => console.error(`         ✗ ${p}`));
    console.error('\n        请在项目根目录准备 config/network.json（内容见 README）。\n');
    process.exit(1);
  }
  try {
    return { config: JSON.parse(fs.readFileSync(hit, 'utf8')), file: hit };
  } catch (error) {
    console.error(`\n[start] 配置文件解析失败：${hit}`);
    console.error(`        ${error.message}`);
    console.error('        常见原因：JSON 多了逗号、少了引号、或用了中文引号。\n');
    process.exit(1);
  }
}

const { config, file: configFile } = loadConfig();

const problems = [];
if (!Array.isArray(config.members) || config.members.length < 3) {
  problems.push('members 至少需要 3 个成员（Less 3 无法构成联盟准入）');
}
const seenIds = new Set();
const seenPorts = new Set();
for (const m of config.members ?? []) {
  if (!m.nodeId) problems.push('存在缺少 nodeId 的成员');
  if (seenIds.has(m.nodeId)) problems.push(`nodeId 重复：${m.nodeId}`);
  seenIds.add(m.nodeId);
  const port = m.port ?? 0;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) problems.push(`${m.nodeId} 端口非法：${m.port}`);
  if (seenPorts.has(port)) problems.push(`端口重复：${port}`);
  seenPorts.add(port);
}
if (!config.gateway?.port) problems.push('缺少 gateway.port（应用网关端口）');
if (seenPorts.has(config.gateway?.port)) problems.push(`网关端口与节点端口冲突：${config.gateway?.port}`);

if (problems.length) {
  console.error(`\n[start] 配置校验未通过（${configFile}）：`);
  problems.forEach((p) => console.error(`        ✗ ${p}`));
  console.error('');
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* 端口预检                                                            */
/* ------------------------------------------------------------------ */
function probePort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (error) => resolve({ port, free: false, reason: error.code }));
    server.once('listening', () => server.close(() => resolve({ port, free: true })));
    server.listen(port, '127.0.0.1');
  });
}

const chainCfg = {
  rpcUrl: config.chain?.rpcUrl ?? 'http://127.0.0.1:8545',
  port: config.chain?.port ?? 8545,
};
const rpcUrl = chainCfg.rpcUrl;

async function rpc(method, params = [], timeout = 5000) {
  try {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(timeout),
    });
    const data = await response.json();
    if (data.error) return { ok: false, error: data.error.message };
    return { ok: true, result: data.result };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

const portsToCheck = [...config.members.map((m) => m.port), config.gateway?.port ?? 8080];
const busyPorts = (await Promise.all(portsToCheck.map(probePort))).filter((r) => !r.free);

if (busyPorts.length) {
  console.error('[start] 以下端口已被占用，无法启动：');
  busyPorts.forEach((r) => console.error(`        ✗ ${r.port} （${r.reason}）`));
  console.error('\n        多半是上一次的节点没退干净。Windows 下可执行：');
  busyPorts.forEach((r) => console.error(`          netstat -ano | findstr ":${r.port}"   然后 taskkill /PID <PID> /F`));
  console.error('\n        也可以执行 scripts\\stop.bat 一次性停止全部。\n');
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* 1. 确保 Hardhat 链在跑                                              */
/* ------------------------------------------------------------------ */
const children = [];
let chainChild = null;
const cliPath = path.join(chainDir, 'node_modules/hardhat/internal/cli/cli.js');

async function waitForChain(seconds = 60) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const probe = await rpc('eth_chainId', [], 1500);
    if (probe.ok) return true;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

let chainStartedByUs = false;
const chainAlive = (await rpc('eth_chainId', [], 1200)).ok;

if (!chainAlive) {
  if (!fs.existsSync(cliPath)) {
    console.error('\n[start] 找不到 Hardhat，请先在 chain/ 目录执行一次安装：');
    console.error('          npm install --prefix chain\n');
    process.exit(1);
  }
  console.log(`[start] 启动 Hardhat Network（${rpcUrl}）…`);
  chainChild = spawn(process.execPath, [cliPath, 'node'], {
    cwd: chainDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HARDHAT_DISABLE_TELEMETRY: '1' },
  });
  children.push({ child: chainChild, label: 'hardhat' });
  chainStartedByUs = true;
  chainChild.stdout.on('data', () => {});
  chainChild.stderr.on('data', (chunk) => {
    const text = String(chunk);
    if (text.trim() && !text.includes('Warning')) process.stderr.write(`[chain] ${text}`);
  });
  const ready = await waitForChain();
  if (!ready) {
    console.error('[start] Hardhat 节点启动超时，请检查 chain/ 依赖是否装全（npm install --prefix chain）');
    process.exit(1);
  }
} else {
  console.log(`[start] 检测到已在运行的 Hardhat 链（${rpcUrl}），直接复用`);
}

/* ------------------------------------------------------------------ */
/* 2. 重置与部署                                                       */
/* ------------------------------------------------------------------ */
if (reset) {
  const wiped = await rpc('hardhat_reset', []);
  console.log(wiped.ok ? '[start] --reset：链已重置（hardhat_reset），账本清空' : `[start] 链重置失败：${wiped.error}`);
  if (fs.existsSync(deploymentFile)) fs.rmSync(deploymentFile, { force: true });
  fs.rmSync(path.join(dataDir, 'peers'), { recursive: true, force: true });
}

function readDeployment() {
  if (!fs.existsSync(deploymentFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(deploymentFile, 'utf8'));
  } catch {
    return null;
  }
}

async function contractAlive(address) {
  if (!address) return false;
  const code = await rpc('eth_getCode', [address, 'latest']);
  return code.ok && code.result && code.result !== '0x';
}

async function deploy() {
  if (!fs.existsSync(cliPath)) return false;
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [cliPath, 'run', 'scripts/deploy.js', '--network', 'localhost'],
      { cwd: chainDir, stdio: 'inherit', env: { ...process.env, HARDHAT_DISABLE_TELEMETRY: '1' } },
    );
    child.on('exit', (code) => resolve(code === 0));
  });
}

let deployment = readDeployment();
const needsDeploy = reset || !deployment || !(await contractAlive(deployment?.contract?.address));

if (needsDeploy) {
  console.log('[start] 部署溯源存证合约并注册联盟成员…');
  const ok = await deploy();
  if (!ok) {
    console.error('[start] 合约部署失败，请查看上面的 Hardhat 输出');
    process.exit(1);
  }
  deployment = readDeployment();
}

const members = config.members.map((member) => {
  const account = deployment?.members?.find((item) => item.nodeId === member.nodeId);
  return {
    ...member,
    host: member.host ?? '127.0.0.1',
    address: account?.address ?? null,
    chainAccount: account?.address ?? null,
  };
});

fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'network.json'), JSON.stringify({ ...config, members }, null, 2));

/* ------------------------------------------------------------------ */
/* 3. 启动横幅                                                         */
/* ------------------------------------------------------------------ */
console.log('');
console.log('  ╔══════════════════════════════════════════════════════════════════╗');
console.log('  ║  自贸港跨境商品溯源与存证系统 · Hardhat 联盟链                    ║');
console.log('  ╚══════════════════════════════════════════════════════════════════╝');
console.log(`  链标识   ${config.chainId}`);
console.log(`  账本     Hardhat Network（EVM）   chainId ${deployment?.chainId ?? 31337}   RPC ${rpcUrl}`);
console.log(`  合约     ${deployment?.contract?.name ?? 'TraceRegistry'}  ${deployment?.contract?.address ?? '—'}`);
console.log(`  共识     ${config.consensus?.algorithm ?? 'PoA 自动出块'}   成员 ${members.length}   出块人 Hardhat 内置验证者（不属于任何联盟成员）`);
console.log('  ──────────────────────────────────────────────────────────────────');
for (const member of members) {
  console.log(
    `  ${member.nodeId}  ${member.name.padEnd(8, ' ')} ${String(member.org).padEnd(26, ' ')} :${member.port}  ${(member.address ?? '—').slice(0, 14)}…`,
  );
}
console.log('  ──────────────────────────────────────────────────────────────────');
console.log(`  应用网关 http://127.0.0.1:${config.gateway?.port ?? 8080}`);
console.log(`  数据仓库 ${dbBanner()}`);
console.log(`  配置文件 ${path.relative(root, configFile)}`);
console.log('');

/* ------------------------------------------------------------------ */
/* 4. 拉起成员节点与网关                                               */
/* ------------------------------------------------------------------ */
members.forEach((member) => {
  const child = fork(path.join(root, 'backend/node/run-peer.js'), [member.nodeId], { stdio: 'inherit' });
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) console.log(`[start] ${member.nodeId} 退出，code=${code}`);
  });
  children.push({ child, label: member.nodeId });
});

const gateway = fork(path.join(root, 'backend/gateway/gateway.js'), noDb ? ['--no-db'] : [], { stdio: 'inherit' });
children.push({ child: gateway, label: 'gateway' });

const shutdown = () => {
  console.log('\n[start] 正在停止联盟链网络…');
  for (const { child, label } of children) {
    try {
      if (label === 'hardhat' && process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      /* ignore */
    }
  }
  setTimeout(() => process.exit(0), 800);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (!chainStartedByUs) {
  console.log('[start] 提示：Hardhat 链不是本次启动的，退出时不会关闭它（如需关闭请单独停掉 8545 进程）');
}
