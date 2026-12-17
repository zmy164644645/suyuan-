// 与后端 juesePeizhi.js 对齐的自贸港三方角色与环节字典
export const huanjieMingchengZidian = {
  chuchang_beian: '出厂备案',
  haiwai_fahu: '海外离港发货',
  haiyun_yunshu: '国际海运运输',
  baoshui_ruku: '自贸港保税入库',
  wenkong_xunjian: '保税仓温控巡检',
  baoguan_heyan: '报关单证核验',
  haiguan_fangxing: '自贸港海关查验放行',
};

export const jueseXuanxiangLieBiao = [
  {
    juese: 'gongyingshang',
    mingcheng: '海外供应商',
    jiedianShuoming: '节点 1 · API 3001 / P2P 2727',
    morenDidian: '澳大利亚墨尔本工厂',
    yunxuHuanjie: ['chuchang_beian', 'haiwai_fahu'],
  },
  {
    juese: 'wuliu',
    mingcheng: '保税物流仓',
    jiedianShuoming: '节点 2 · API 3002 / P2P 2728',
    morenDidian: '海口自贸港保税仓库',
    yunxuHuanjie: ['haiyun_yunshu', 'baoshui_ruku', 'wenkong_xunjian'],
  },
  {
    juese: 'haiguan',
    mingcheng: '自贸港海关',
    jiedianShuoming: '节点 3 · API 3003 / P2P 2729',
    morenDidian: '海口综合保税区查验场',
    yunxuHuanjie: ['baoguan_heyan', 'haiguan_fangxing'],
  },
];

// 按角色标识快速查找角色信息
export function syHuoquJuesePeizhi(jueseBiaoshi) {
  return jueseXuanxiangLieBiao.find((xiang) => xiang.juese === jueseBiaoshi) || null;
}