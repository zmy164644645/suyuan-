import { flushPromises, mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { describe, expect, it } from 'vitest';
import QukuaiLiulanqi from '../src/components/jiankong/QukuaiLiulanqi.vue';

const LING_HAXI = '0'.repeat(64);

// 与后端 /api/jiedian/qukuai 返回结构一致的区块样本
const qukuaiYangli = [
  {
    gaodu: 0,
    haxi: LING_HAXI,
    qianYihaxi: LING_HAXI,
    shijianchuo: 1765000000000,
    nonce: 0,
    jiaoyi: null,
  },
  {
    gaodu: 1,
    haxi: 'a'.repeat(64),
    qianYihaxi: LING_HAXI,
    shijianchuo: 1765000001000,
    nonce: 1234,
    jiaoyi: {
      type: 'PRODUCT_REGISTER',
      senderName: '海南环球优品供应链有限公司',
      signature: 'ed25519-signature',
      payload: { id: 'SP001', name: '澳洲全脂奶粉' },
    },
  },
  {
    gaodu: 2,
    haxi: 'b'.repeat(64),
    qianYihaxi: 'a'.repeat(64),
    shijianchuo: 1765000002000,
    nonce: 2345,
    jiaoyi: {
      type: 'TRACE_EVENT',
      senderName: '洋浦国际物流有限公司',
      signature: 'ed25519-signature',
      payload: { eventType: 'wenkong_xunjian', productId: 'SP001' },
    },
  },
  {
    gaodu: 3,
    haxi: 'c'.repeat(64),
    qianYihaxi: 'b'.repeat(64),
    shijianchuo: 1765000003000,
    nonce: 3456,
    jiaoyi: {
      type: 'EVIDENCE_ANCHOR',
      senderName: '海南环球优品供应链有限公司',
      signature: 'ed25519-signature',
      payload: { fileName: '检验检疫证书.pdf', fileHash: 'd'.repeat(64), productId: 'SP001' },
    },
  },
];

// el-table 需要挂载到真实 DOM 才能完成布局并渲染数据行
async function zhuangzai(qukuaiLiebiao = qukuaiYangli, qita = {}) {
  const baozhuang = mount(QukuaiLiulanqi, {
    props: { qukuaiLiebiao, laiyuanMingcheng: 'N1', ...qita },
    global: { plugins: [ElementPlus] },
    attachTo: document.body,
  });
  await flushPromises();
  return baozhuang;
}

function hangWenben(baozhuang) {
  return baozhuang.findAll('.el-table__body tr').map((hang) => hang.text());
}

describe('QukuaiLiulanqi 区块浏览器', () => {
  it('表头展示数据源、区块总数与整链校验结果', async () => {
    const baozhuang = await zhuangzai();

    expect(baozhuang.text()).toContain('数据源：N1');
    expect(baozhuang.text()).toContain('整链有效');
    expect(baozhuang.text()).toContain('共 4 块');
  });

  it('默认按最新在前展示，第一行为最高区块', async () => {
    const hang = hangWenben(await zhuangzai());

    expect(hang).toHaveLength(4);
    expect(hang[0]).toContain('#3');
    expect(hang[0]).toContain('单证存证');
    expect(hang[hang.length - 1]).toContain('#0');
  });

  it('商品登记展示商品编号与名称', async () => {
    const hang = hangWenben(await zhuangzai());
    const dengjiHang = hang.find((wenben) => wenben.includes('商品登记'));

    expect(dengjiHang).toContain('SP001 · 澳洲全脂奶粉');
    expect(dengjiHang).toContain('海南环球优品供应链有限公司');
  });

  it('溯源环节将环节键翻译为中文名称', async () => {
    const hang = hangWenben(await zhuangzai());
    const huanjieHang = hang.find((wenben) => wenben.includes('溯源环节'));

    expect(huanjieHang).toContain('保税仓温控巡检');
    expect(huanjieHang).toContain('SP001');
  });

  it('单证存证展示文件名并标注含单证指纹', async () => {
    const hang = hangWenben(await zhuangzai());
    const cunzhengHang = hang.find((wenben) => wenben.includes('单证存证'));

    expect(cunzhengHang).toContain('检验检疫证书.pdf');
    expect(cunzhengHang).toContain('含单证指纹');
  });

  it('已签名交易显示 Ed25519 签名标识', async () => {
    const baozhuang = await zhuangzai();

    expect(baozhuang.text()).toContain('Ed25519 已签名');
  });

  it('创世区块标注为链初始化且无业务交易', async () => {
    const hang = hangWenben(await zhuangzai());
    const chuangshiHang = hang.find((wenben) => wenben.includes('#0'));

    expect(chuangshiHang).toContain('创世区块');
    expect(chuangshiHang).toContain('链初始化');
  });

  it('关闭最新在前后按正序展示，第一行变为创世区块', async () => {
    const baozhuang = await zhuangzai();

    await baozhuang.find('.el-switch').trigger('click');
    await flushPromises();

    const hang = hangWenben(baozhuang);
    expect(hang[0]).toContain('#0');
    expect(hang[0]).toContain('创世区块');
    expect(hang[hang.length - 1]).toContain('#3');
  });

  it('账本异常时提示账本异常', async () => {
    const baozhuang = await zhuangzai(qukuaiYangli, { lianYouxiao: false });

    expect(baozhuang.text()).toContain('账本异常');
    expect(baozhuang.text()).not.toContain('整链有效');
  });

  it('无区块数据时展示空态提示', async () => {
    const baozhuang = await zhuangzai([]);

    expect(baozhuang.text()).toContain('共 0 块');
    expect(baozhuang.text()).toContain('暂无区块数据');
  });
});