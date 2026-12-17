'use strict';

/**
 * 一键启动：三个区块链节点 → 后端 → 前端
 * 链端启动顺序：供应商(N2) → 物流(N3) → 海关(N1)，保证每个节点启动时邻居已在线。
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { MEMBERS, CHAIN, memberOf } = require('../backend/peizhi/juesePeizhi.js');

const ROOT = path.join(__dirname, '..');
const QIDONG_SHUNXU = ['N2', 'N3', 'N1'];

function run(cmd, args, cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 退出码 ${code}`))));
        child.on('error', reject);
    });
}

function ping(port, luJing) {
    return new Promise((resolve) => {
        const req = http.get({ host: '127.0.0.1', port, path: luJing, timeout: 1200 }, (res) => {
            res.resume();
            resolve(res.statusCode === 200);
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
            req.destroy();
            resolve(false);
        });
    });
}

async function waitOk(port, luJing, retries = 100) {
    for (let i = 0; i < retries; i += 1) {
        if (await ping(port, luJing)) return true;
        await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return false;
}

async function main() {
    const children = [];
    const killAll = () => {
        for (const child of children) {
            try {
                if (process.platform === 'win32') {
                    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
                } else {
                    child.kill('SIGTERM');
                }
            } catch (err) {
                /* ignore */
            }
        }
    };
    process.on('SIGINT', () => {
        killAll();
        process.exit(0);
    });
    process.on('SIGTERM', () => {
        killAll();
        process.exit(0);
    });

    // 首次运行时自动安装依赖
    for (const dir of ['contracts', 'backend', 'frontend']) {
        const target = path.join(ROOT, dir);
        if (!fs.existsSync(path.join(target, 'node_modules'))) {
            console.log(`首次运行，正在安装 ${dir} 依赖...`);
            await run('npm', ['install'], target);
        }
    }

    console.log('=== 1/3 启动三个区块链节点（TCP P2P + HTTP API） ===');
    for (const id of QIDONG_SHUNXU) {
        const member = memberOf(id);
        // 只连接端口更小的节点，保证 P2P 全互联且不产生重复链路
        const peers = MEMBERS.filter((item) => item.p2pPort < member.p2pPort)
            .map((item) => `${item.host}:${item.p2pPort}`)
            .join(',');

        const canshu = [
            path.join(ROOT, 'contracts', 'index.js'),
            '--juese',
            member.chainRole,
            '--p2p',
            String(member.p2pPort),
            '--api',
            String(member.httpPort),
        ];
        if (peers) {
            canshu.push('--peers', peers);
        }

        const child = spawn(process.execPath, canshu, { cwd: path.join(ROOT, 'contracts'), stdio: 'inherit' });
        children.push(child);
        child.on('exit', (code) => {
            if (code !== 0) console.error(`[链节点 ${id}] 已退出，code=${code}`);
        });

        const jiuXu = await waitOk(member.httpPort, '/nodeinfo');
        console.log(
            jiuXu
                ? `[链节点 ${id}/${member.chainRole}] 就绪  P2P ${member.p2pPort} / API http://127.0.0.1:${member.httpPort}`
                : `[链节点 ${id}] 启动超时，请检查上方日志`
        );
    }

    console.log('\n=== 2/3 启动后端（按业务方签名上链） ===');
    const backend = spawn(process.execPath, [path.join(ROOT, 'backend', 'index.js')], {
        cwd: ROOT,
        stdio: 'inherit',
    });
    children.push(backend);
    backend.on('exit', (code) => {
        if (code !== 0) console.error(`[后端] 已退出，code=${code}`);
    });

    const backendJiuXu = await waitOk(CHAIN.backendPort, '/api/status', 80);
    console.log(
        backendJiuXu
            ? `[后端] 就绪  http://127.0.0.1:${CHAIN.backendPort}`
            : '[后端] 启动超时，请检查上方日志'
    );

    console.log('\n=== 3/3 启动前端开发服务器 ===');
    const vite = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], {
        cwd: path.join(ROOT, 'frontend'),
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
    children.push(vite);

    console.log('\n三节点联盟链、后端与前端已启动：http://127.0.0.1:5173');
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
