import { dangqianJuese } from '../gongju/syJiedianLujing.js';

/**
 * 统一解析响应内容并处理接口错误
 */
async function jiexiXiangying(xiangying, qingqiulujing) {
  const yuanshiWenben = await xiangying.text();
  let shuju = null;

  if (yuanshiWenben) {
    try {
      shuju = JSON.parse(yuanshiWenben);
    } catch (err) {
      shuju = { cuowu: yuanshiWenben };
    }
  }

  if (!xiangying.ok) {
    const cuowuXiaoxi = shuju?.cuowu || shuju?.error || `请求失败（状态码 ${xiangying.status}）`;
    console.log('------------', '接口异常', `[${qingqiulujing}]：`, cuowuXiaoxi);
    throw new Error(cuowuXiaoxi);
  }

  return shuju;
}

/**
 * 公共能力：发送 JSON 请求到业务后端（走 Vite /api 代理）
 */
export async function syQingqiuJson(qingqiulujing, peizhi = {}) {
  const fangfa = peizhi.method || 'GET';
  const fetchPeizhi = {
    method: fangfa,
    headers: {
      'Content-Type': 'application/json',
      'x-sy-juese': dangqianJuese.value,
      ...(peizhi.headers || {}),
    },
  };

  if (peizhi.body !== undefined) {
    fetchPeizhi.body = JSON.stringify(peizhi.body);
  }

  const xiangying = await fetch(qingqiulujing, fetchPeizhi);
  return jiexiXiangying(xiangying, qingqiulujing);
}

/**
 * 公共能力：上传文件 FormData 到业务后端（不手动设 Content-Type）
 */
export async function syShangchuanWenjian(qingqiulujing, biaodanShuju) {
  const xiangying = await fetch(qingqiulujing, {
    method: 'POST',
    headers: {
      'x-sy-juese': dangqianJuese.value,
    },
    body: biaodanShuju,
  });
  return jiexiXiangying(xiangying, qingqiulujing);
}

/**
 * 检查业务后端服务是否在线
 */
export async function jianchaHouduanJiankang() {
  return syQingqiuJson('/api/jiankang');
}