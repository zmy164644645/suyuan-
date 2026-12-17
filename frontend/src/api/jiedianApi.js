import { syQingqiuJson } from './syQingqiu.js';

// 获取 3 个港口链节点的在线状态、块高、篡改定位与全网一致性
export async function huoquJiedianZhuangtai() {
  const jieguo = await syQingqiuJson('/api/jiedian/zhuangtai');
  console.log('+++++++++++', '节点状态巡检完成，全网一致：', jieguo.quanwangYizhi);
  return jieguo;
}

// 从健康节点读取完整区块链账本
export async function huoquQukuaiLieBiao() {
  const jieguo = await syQingqiuJson('/api/jiedian/qukuai');
  console.log('-*-*-*-*-*-*', '已拉取区块链账本，块数：', jieguo.qukuaiLieBiao?.length || 0);
  return jieguo;
}

// 一键触发指定角色节点向邻居同步恢复
export async function chufaJiedianTongbu(juese) {
  const jieguo = await syQingqiuJson(`/api/jiedian/tongbu/${encodeURIComponent(juese)}`, {
    method: 'POST',
  });
  console.log('+++++++++++++', `已触发节点 [${juese}] 同步恢复：`, jieguo.xiaoxi);
  return jieguo;
}