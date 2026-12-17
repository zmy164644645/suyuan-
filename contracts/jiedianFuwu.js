const express = require('express');
const cors = require('cors');
const { syJiaoyanShijianQianming } = require('./qianmingJiaoyan.js');

/**
 * 启动区块链节点的 HTTP API 服务，供业务后端和调试工具调用
 */
function qidongJiedianFuwu({ apiDuankou, jiedianJuese, blockchain, p2p }) {
    const app = express();
    app.use(cors());
    app.use(express.json());

    // 查看当前节点基本信息
    app.get('/nodeinfo', (req, res) => {
        const jiaoyanJieguo = blockchain.jiaoyanQukuailianXiangqing();
        res.send({
            juese: jiedianJuese,
            p2pPort: p2p.serverPort,
            apiPort: apiDuankou,
            blockCount: blockchain.blockchain.length,
            latestHash: blockchain.latestBlock.hash,
            valid: jiaoyanJieguo.valid,
            peerCount: p2p.peers.length
        });
    });

    // 获取本节点完整区块链
    app.get('/blocks', (req, res) => {
        res.send(blockchain.blockchain);
    });

    // 校验整条区块链完整性，并返回出错区块定位
    app.get('/validate', (req, res) => {
        const jiaoyanJieguo = blockchain.jiaoyanQukuailianXiangqing();
        res.send(jiaoyanJieguo);
    });

    // 挖出新区块并向 P2P 网络广播（支持传入字符串或结构化溯源 JSON，白名单启用时强制验签）
    app.post('/mineBlock', (req, res) => {
        const { data } = req.body || {};
        if (data === undefined || data === null || data === '') {
            res.status(400).send({ error: '缺少区块 data 参数' });
            return;
        }

        // 链端独立校验业务事件的 Ed25519 数字签名与角色权限，防止绕过业务后端伪造
        const qianmingCuowu = syJiaoyanShijianQianming(data, true);
        if (qianmingCuowu) {
            console.log('=-=-=-=-=-=', `[${jiedianJuese}] 链端拦截非法上链:`, qianmingCuowu);
            res.status(403).send({ error: qianmingCuowu });
            return;
        }

        try {
            const xinQukuai = blockchain.mine(data);
            p2p.broadcastLatest();
            console.log('+++++++++++', `[${jiedianJuese}] 挖矿出块并广播 #${xinQukuai.index}`);
            res.send(xinQukuai);
        } catch (err) {
            console.log('=-=-=-=-=-=', '挖矿出块失败:', err.message);
            res.status(500).send({ error: err.message });
        }
    });

    // 查看当前已连接的 P2P 邻居节点
    app.get('/peers', (req, res) => {
        const linjuLiebiao = p2p.peers.map((peer) => {
            const host = peer.peerInfo?.host || peer.remoteAddress;
            const port = peer.peerInfo?.port || peer.remotePort;
            return `${host}:${port}`;
        });
        res.send(linjuLiebiao);
    });

    // 连接新的 P2P 邻居节点（兼容 { host, port } 和 { peer: "127.0.0.1:2728" }）
    app.post('/addPeer', (req, res) => {
        const qingqiuTi = req.body || {};
        let mubiaoHost = qingqiuTi.host;
        let mubiaoPort = qingqiuTi.port;

        if (!mubiaoHost && typeof qingqiuTi.peer === 'string' && qingqiuTi.peer.includes(':')) {
            const [dizhi, duankou] = qingqiuTi.peer.split(':');
            mubiaoHost = dizhi;
            mubiaoPort = duankou;
        }

        const duankouShuzi = Number(mubiaoPort);
        if (!mubiaoHost || !Number.isInteger(duankouShuzi) || duankouShuzi <= 0) {
            res.status(400).send({ error: '请传入有效的 host 和 port（或 peer: "host:port"）' });
            return;
        }

        try {
            p2p.connectToPeer(mubiaoHost, duankouShuzi);
            res.send({ message: `正在连接 ${mubiaoHost}:${duankouShuzi}` });
        } catch (err) {
            res.status(400).send({ error: err.message });
        }
    });

    // 主动向邻居请求同步区块链（用于本地账本异常时手动触发恢复）
    app.post('/sync', (req, res) => {
        const yifasong = p2p.syncWithPeers();
        if (!yifasong) {
            res.status(400).send({ error: '当前没有已连接的邻居节点，无法同步' });
            return;
        }
        res.send({ message: '已向邻居节点发送同步请求，请稍后刷新查看区块状态' });
    });

    const httpFuwu = app.listen(apiDuankou, () => {
        console.log('+-+-+-+-+-+-+-+-+', `[${jiedianJuese}] HTTP API 已启动: http://127.0.0.1:${apiDuankou}`);
    });

    return httpFuwu;
}

module.exports = { qidongJiedianFuwu };
