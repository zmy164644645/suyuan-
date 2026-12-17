/**
 * 三个业务方
 * ------------------------------------------------------------------
 * 考核要求里「一般情况下有三个业务方」，本系统按自贸港跨境商品的真实
 * 业务链拆成三方：监管方、物流与仓储方、贸易与分销方。
 * 每一方在链上各持账户，共同读写同一条联盟链（节点数不必等于业务方数）。
 * nodeId 与 config/network.json 的 members 一一对应。
 */

export const SANYEFANG = [
  {
    key: 'jianguan',
    index: '01',
    name: '监管方',
    org: '海口海关（洋浦分局）· 海南省市场监督管理局',
    summary: '受理申报、核验单证、查验放行，并对全链做只读审计与抽检。',
    duty: ['报关单证核验', '海关查验放行', '抽检报告存证'],
    nodeIds: ['peer0', 'peer4'],
  },
  {
    key: 'wuliu',
    index: '02',
    name: '物流与仓储方',
    org: '洋浦港国际物流有限公司 · 海南保税仓储服务中心',
    summary: '承担国际海运与保税仓作业，把在途轨迹与温控记录逐笔上链。',
    duty: ['海运在途轨迹', '保税入库核销', '温控巡检记录'],
    nodeIds: ['peer1', 'peer2'],
  },
  {
    key: 'maoyi',
    index: '03',
    name: '贸易与分销方',
    org: '海南优选跨境商品有限公司',
    summary: '完成产地备案与分销登记，是商品上链的第一手责任方。',
    duty: ['商品产地备案', '分销流通登记', '零售签收'],
    nodeIds: ['peer3'],
  },
];

/** 按 nodeId 找到所属业务方 */
export function yefangOfNode(nodeId) {
  return SANYEFANG.find((party) => party.nodeIds.includes(nodeId)) ?? null;
}
