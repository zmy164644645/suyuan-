import { mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { describe, expect, it } from 'vitest';
import JiedianKapianZu from '../src/components/jiankong/JiedianKapianZu.vue';

// 正常节点：块高与邻居数正常、账本校验通过
const zhengchangJiedian = {
  juese: 'gongyingshang',
  nodeId: 'N2',
  mingcheng: '海南环球优品供应链有限公司',
  zaixian: true,
  gaodu: 42,
  haxi: 'a1b2c3d4e5f6'.repeat(4),
  hefa: true,
  linjuShu: 2,
  apiDuankou: 3001,
  p2pDuankou: 2727,
};

// 异常节点：在线但账本校验未通过
const yichangJiedian = {
  ...zhengchangJiedian,
  juese: 'wuliu',
  nodeId: 'N3',
  mingcheng: '洋浦国际物流有限公司',
  gaodu: 40,
  hefa: false,
  apiDuankou: 3002,
  p2pDuankou: 2728,
};

// 离线节点：完全无法连接
const lixianJiedian = {
  ...zhengchangJiedian,
  juese: 'haiguan',
  nodeId: 'N1',
  mingcheng: '海口海关监管中心',
  zaixian: false,
  gaodu: null,
  haxi: '',
  hefa: false,
  linjuShu: 0,
  apiDuankou: 3003,
  p2pDuankou: 2729,
};

function zhuangzai(jiedianLiebiao, qita = {}) {
  return mount(JiedianKapianZu, {
    props: { jiedianLiebiao, ...qita },
    global: { plugins: [ElementPlus] },
  });
}

describe('JiedianKapianZu 节点卡片组', () => {
  it('按节点列表渲染卡片并展示块高、邻居数与在线状态', () => {
    const baozhuang = zhuangzai([zhengchangJiedian]);
    const kapian = baozhuang.findAll('.jiediankapian');

    expect(kapian).toHaveLength(1);
    expect(kapian[0].text()).toContain('海南环球优品供应链有限公司');
    expect(kapian[0].text()).toContain('N2');
    expect(kapian[0].text()).toContain('API 3001');
    expect(kapian[0].text()).toContain('P2P 2727');
    expect(kapian[0].text()).toContain('42');
    expect(kapian[0].text()).toContain('在线');
    expect(kapian[0].text()).toContain('账本完整性已校验');
  });

  it('账本校验未通过的节点标红并提示一键同步恢复', () => {
    const baozhuang = zhuangzai([yichangJiedian]);
    const kapian = baozhuang.find('.jiediankapian');

    expect(kapian.classes()).toContain('kapian-yichang');
    expect(kapian.text()).toContain('异常');
    expect(kapian.text()).toContain('账本校验未通过');
    expect(kapian.text()).toContain('一键同步恢复');
  });

  it('离线节点变灰、禁用同步按钮且不展示块高', () => {
    const baozhuang = zhuangzai([lixianJiedian]);
    const kapian = baozhuang.find('.jiediankapian');

    expect(kapian.classes()).toContain('kapian-lixian');
    expect(kapian.text()).toContain('离线');
    expect(kapian.text()).toContain('无法校验');
    expect(kapian.text()).not.toContain('账本完整性已校验');

    const anniu = kapian.find('button');
    expect(anniu.attributes('disabled')).toBeDefined();
  });

  it('点击同步按钮向父组件抛出对应角色', async () => {
    const baozhuang = zhuangzai([zhengchangJiedian, yichangJiedian]);

    await baozhuang.findAll('.jiediankapian')[1].find('button').trigger('click');

    expect(baozhuang.emitted('tongbu')).toEqual([['wuliu']]);
  });

  it('正在同步的节点按钮进入加载态', () => {
    const baozhuang = zhuangzai([yichangJiedian], { tongbuZhongJuese: 'wuliu' });

    expect(baozhuang.find('.jiediankapian button').classes()).toContain('is-loading');
  });

  it('仅同步目标节点显示加载态，其余节点保持可点击', () => {
    const baozhuang = zhuangzai([zhengchangJiedian, yichangJiedian], { tongbuZhongJuese: 'wuliu' });
    const kapian = baozhuang.findAll('.jiediankapian');

    expect(kapian[0].find('button').classes()).not.toContain('is-loading');
    expect(kapian[1].find('button').classes()).toContain('is-loading');
  });
});