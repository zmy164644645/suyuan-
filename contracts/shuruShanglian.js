const readline = require('readline/promises');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { stdin: input, stdout: output } = require('process');
const { pinjieDaiQianmingWenben } = require('./qianmingJiaoyan.js');

// 业务后端保存的私钥文件（录单工具用对应角色私钥签名）
const miyaoWenjian = path.join(__dirname, '..', 'data', 'backend-keys.json');
const jueseDaoJiedian = {
    gongyingshang: 'N2',
    wuliu: 'N3',
    haiguan: 'N1'
};

/**
 * 读取业务方私钥（文件不存在时返回 null）
 */
function duquMiyao() {
    try {
        if (!fs.existsSync(miyaoWenjian)) {
            return null;
        }
        return JSON.parse(fs.readFileSync(miyaoWenjian, 'utf8'));
    } catch (err) {
        console.log('=-=-=-=-=-=', '读取业务方密钥失败:', err.message);
        return null;
    }
}

/**
 * 用目标角色的私钥对溯源事件签名，链端白名单启用后必须携带签名才能上链
 */
function weiShijianQianming(shijian, juese) {
    const miyao = duquMiyao();
    const jiedianId = jueseDaoJiedian[juese];
    if (!miyao || !miyao[jiedianId]) {
        console.log('=-=-=-=-=-=', `未找到 ${juese} 的签名私钥，链端白名单启用后该笔提交会被拒绝`);
        return {};
    }

    const qianming = crypto.sign(
        null,
        Buffer.from(pinjieDaiQianmingWenben(shijian), 'utf8'),
        crypto.createPrivateKey(miyao[jiedianId].privateKey)
    );

    return {
        gongyao: miyao[jiedianId].publicKey,
        qianming: qianming.toString('base64')
    };
}

// 3 个自贸港角色节点配置
const jiedianPeizhi = {
    '1': {
        juese: 'gongyingshang',
        mingcheng: '海外供应商',
        apiDizhi: 'http://127.0.0.1:3001',
        morenHuanjie: 'chuchang_beian',
        morenDidian: '墨尔本工厂'
    },
    '2': {
        juese: 'wuliu',
        mingcheng: '保税物流仓',
        apiDizhi: 'http://127.0.0.1:3002',
        morenHuanjie: 'baoshui_ruku',
        morenDidian: '海口自贸港保税仓'
    },
    '3': {
        juese: 'haiguan',
        mingcheng: '自贸港海关',
        apiDizhi: 'http://127.0.0.1:3003',
        morenHuanjie: 'haiguan_fangxing',
        morenDidian: '海口综合保税区查验场'
    }
};

/**
 * 询问单个字段输入，直接回车则使用默认值
 */
async function xunwenZiduan(duihua, tishiWenben, morenZhi) {
    const shuruNeirong = await duihua.question(`${tishiWenben} (默认 ${morenZhi}): `);
    const qingliHou = shuruNeirong.trim();
    return qingliHou || morenZhi;
}

/**
 * 让用户选择本次要操作的目标节点
 */
async function xuanzeJiedian(duihua) {
    console.log('\n---------- 请选择目标节点 ----------');
    console.log('[1] gongyingshang（海外供应商 - 3001）');
    console.log('[2] wuliu（保税物流仓 - 3002）');
    console.log('[3] haiguan（自贸港海关 - 3003）');

    const bianhao = (await duihua.question('请输入节点编号 (默认 1): ')).trim() || '1';
    const xuanzhongJiedian = jiedianPeizhi[bianhao];
    if (!xuanzhongJiedian) {
        console.log('=-=-=-=-=-=', '无效的节点编号，请重新输入');
        return null;
    }
    return xuanzhongJiedian;
}

/**
 * 问答式录入一条溯源信息并发送到对应节点挖矿上链
 */
async function luruSuyuanShanglian(duihua) {
    const mubiaoJiedian = await xuanzeJiedian(duihua);
    if (!mubiaoJiedian) {
        return;
    }

    const suyuanMa = await xunwenZiduan(duihua, '请输入溯源码 suyuanMa', 'FTP-2026-0001');
    const shangpinMingcheng = await xunwenZiduan(duihua, '请输入商品名称 shangpinMingcheng', '澳洲进口成人奶粉');
    const huanjie = await xunwenZiduan(duihua, '请输入流转环节 huanjie', mubiaoJiedian.morenHuanjie);
    const didian = await xunwenZiduan(duihua, '请输入操作地点 didian', mubiaoJiedian.morenDidian);

    const suyuanShijian = {
        shijianBianhao: `SY${Date.now()}`,
        suyuanMa,
        shangpinMingcheng,
        huanjie,
        caozuoJuese: mubiaoJiedian.juese,
        didian,
        shijianchuo: Date.now()
    };

    // 用当前业务方私钥签名，链节点会用白名单公钥独立验签
    Object.assign(suyuanShijian, weiShijianQianming(suyuanShijian, mubiaoJiedian.juese));

    // 打印时对公钥与签名做省略，避免刷屏
    const zhanshiShuju = { ...suyuanShijian };
    if (zhanshiShuju.gongyao) {
        zhanshiShuju.gongyao = `${zhanshiShuju.gongyao.slice(0, 30)}...`;
    }
    if (zhanshiShuju.qianming) {
        zhanshiShuju.qianming = `${zhanshiShuju.qianming.slice(0, 24)}...`;
    }

    console.log('\n+-+-+-+-+-+', `即将发送到 ${mubiaoJiedian.apiDizhi}/mineBlock 的数据：`);
    console.log(JSON.stringify({ data: zhanshiShuju }, null, 2));

    const queren = (await duihua.question('\n确认提交上链吗？(Y/n，默认 Y): ')).trim().toLowerCase();
    if (queren === 'n' || queren === 'no') {
        console.log('----------', '已取消本次提交');
        return;
    }

    try {
        const xiangying = await fetch(`${mubiaoJiedian.apiDizhi}/mineBlock`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data: suyuanShijian })
        });
        const jieguo = await xiangying.json();

        if (!xiangying.ok) {
            console.log('=-=-=-=-=-=', '上链失败:', jieguo.error || xiangying.status);
            return;
        }

        console.log('+++++++++++', `上链成功！区块 #${jieguo.index}，hash: ${jieguo.hash}`);
    } catch (err) {
        console.log('=-=-=-=-=-=', `请求 ${mubiaoJiedian.apiDizhi} 失败，请先确认对应节点终端已启动:`, err.message);
    }
}

/**
 * 汇总查看 3 个节点的在线状态、区块高度与校验结果
 */
async function chakanQuanwangZhuangtai() {
    console.log('\n*-*-*-*------****----- 3 个港口节点状态巡检 -----');
    const jiedianLiebiao = Object.values(jiedianPeizhi);

    for (let i = 0; i < jiedianLiebiao.length; i++) {
        const jiedian = jiedianLiebiao[i];
        try {
            const xiangying = await fetch(`${jiedian.apiDizhi}/nodeinfo`);
            const xinxi = await xiangying.json();
            const zhuangtaiWenben = xinxi.valid ? '正常' : '校验异常(可能被篡改)';
            console.log(
                `[${jiedian.juese} - ${jiedian.apiDizhi}] 在线 | 块高: ${xinxi.blockCount} | 邻居数: ${xinxi.peerCount} | 状态: ${zhuangtaiWenben} | 最新哈希: ${xinxi.latestHash}`
            );
        } catch (err) {
            console.log(`[${jiedian.juese} - ${jiedian.apiDizhi}] 离线（无法连接）`);
        }
    }
}

/**
 * 手动触发指定节点向邻居同步恢复
 */
async function chufaJiedianTongbu(duihua) {
    const mubiaoJiedian = await xuanzeJiedian(duihua);
    if (!mubiaoJiedian) {
        return;
    }

    try {
        const xiangying = await fetch(`${mubiaoJiedian.apiDizhi}/sync`, { method: 'POST' });
        const jieguo = await xiangying.json();
        if (!xiangying.ok) {
            console.log('=-=-=-=-=-=', '触发同步失败:', jieguo.error || xiangying.status);
            return;
        }
        console.log('+++++++++++', `${mubiaoJiedian.juese}: ${jieguo.message}`);
    } catch (err) {
        console.log('=-=-=-=-=-=', `请求 ${mubiaoJiedian.apiDizhi} 失败:`, err.message);
    }
}

/**
 * 交互主菜单循环
 */
async function zhuxunhuan() {
    const duihua = readline.createInterface({ input, output });
    console.log('+-+-+-+-+-+-+-+-+', '自贸港溯源链交互录入工具已启动');

    try {
        while (true) {
            console.log('\n==============================');
            console.log('[1] 录入溯源信息并挖矿上链');
            console.log('[2] 查看 3 个节点状态与校验结果');
            console.log('[3] 触发指定节点同步恢复 (/sync)');
            console.log('[0] 退出');

            const xuanxiang = (await duihua.question('请选择操作 (默认 1): ')).trim() || '1';

            if (xuanxiang === '1') {
                await luruSuyuanShanglian(duihua);
            } else if (xuanxiang === '2') {
                await chakanQuanwangZhuangtai();
            } else if (xuanxiang === '3') {
                await chufaJiedianTongbu(duihua);
            } else if (xuanxiang === '0') {
                console.log('----------', '已退出交互录入工具');
                break;
            } else {
                console.log('=-=-=-=-=-=', '无效菜单编号，请重新选择');
            }
        }
    } finally {
        duihua.close();
    }
}

zhuxunhuan().catch((err) => {
    console.log('=-=-=-=-=-=', '交互工具运行异常:', err.message);
});
