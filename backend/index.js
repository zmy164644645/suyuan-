'use strict';

/**
 * 后端服务入口
 * 统一对前端提供 /node/:nodeId/api/... 接口，
 * 按所选业务方签名交易，再提交给对应的区块链节点挖矿上链。
 */
const express = require('express');
const cors = require('cors');
const juese = require('./peizhi/juesePeizhi.js');
const bendiShuju = require('./gongju/bendiShuju.js');
const { tongbuGongyaoBaimingdan } = require('./gongju/qianmingGongju.js');
const shangpinLuyou = require('./luyou/shangpinLuyou.js');
const suyuanLuyou = require('./luyou/suyuanLuyou.js');
const danzhengLuyou = require('./luyou/danzhengLuyou.js');
const jiedianLuyou = require('./luyou/jiedianLuyou.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 为每个业务方节点构建一套 API 路由
function goujianApi(nodeId) {
    const router = express.Router();
    router.use(jiedianLuyou({ nodeId }));
    router.use(shangpinLuyou({ nodeId }));
    router.use(suyuanLuyou({ nodeId }));
    router.use(danzhengLuyou({ nodeId }));
    return router;
}

// 角色标识 → 业务方节点：海外供应商 N2、保税物流仓 N3、自贸港海关 N1
const JUESE_JIEDIAN = {
    gongyingshang: 'N2',
    wuliu: 'N3',
    haiguan: 'N1',
};

// 从请求中解析业务角色：优先请求头，其次查询参数与请求体，缺省按 N1
function jiedianYouQingqiu(req) {
    const biaoshi = String(
        req.get('x-sy-juese') || req.query.juese || (req.body && req.body.juese) || ''
    ).toLowerCase();
    return JUESE_JIEDIAN[biaoshi] || 'N1';
}

// 启动时等待区块链端就绪，并完成一次数据重放
async function dengdaiQukuailian(chaoshi = 20000) {
    const kaishi = Date.now();
    while (Date.now() - kaishi < chaoshi) {
        try {
            await bendiShuju.huanxin({ qiangzhi: true });
            return true;
        } catch (err) {
            await sleep(500);
        }
    }
    return false;
}

async function main() {
    const apiLuyou = {};
    for (const member of juese.MEMBERS) {
        apiLuyou[member.id] = goujianApi(member.id);
    }

    const app = express();
    app.use(cors());
    app.use(express.json({ limit: '10mb' }));

    // 前端约定：/node/n1/api/... 表示由 N1 业务方签名
    app.use('/node/:nodeId/api', (req, res, next) => {
        const nodeId = String(req.params.nodeId || '').toUpperCase();
        const router = apiLuyou[nodeId];
        if (!router) {
            return res.status(404).json({ message: `未知节点 ${nodeId}` });
        }
        return router(req, res, next);
    });

    // 直接访问 /api/...：按请求携带的业务角色选择签名节点
    app.use('/api', (req, res, next) => {
        const nodeId = jiedianYouQingqiu(req);
        return apiLuyou[nodeId](req, res, next);
    });

    app.use((req, res) => {
        res.status(404).json({ message: '接口不存在' });
    });

    app.use((err, req, res, next) => {
        console.log('=-=-=-=-=-=', `后端请求异常: ${err.message}`);
        res.status(500).json({ message: err.message || '后端服务异常' });
    });

    const jiuXu = await dengdaiQukuailian();
    if (!jiuXu) {
        console.log('=-=-=-=-=-=', '区块链节点暂未全部就绪，后端仍会启动，请求时将自动重试');
    }

    // 把三个业务方的公钥同步到链端白名单，开启链节点独立验签
    const baimingdanLujing = tongbuGongyaoBaimingdan();
    console.log('+++++++++++', `链端公钥白名单已同步: ${baimingdanLujing}`);

    app.listen(juese.CHAIN.backendPort, '127.0.0.1', () => {
        console.log('+++++++++++', `后端服务已启动: http://127.0.0.1:${juese.CHAIN.backendPort}`);
        console.log('+++++++++++', '业务节点入口: /node/n1/api、/node/n2/api、/node/n3/api');
    });
}

main().catch((err) => {
    console.error('=-=-=-=-=-=', `后端启动失败: ${err.message}`);
    process.exit(1);
});
