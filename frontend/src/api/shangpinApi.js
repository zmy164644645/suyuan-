import { syQingqiuJson } from './syQingqiu.js';

/** 商品列表 */
export const quShangpinLieBiao = () => syQingqiuJson('/api/products');

/** 商品详情（含溯源事件与关联存证） */
export const quShangpinXiangqing = (id) => syQingqiuJson(`/api/products/${encodeURIComponent(id)}`);

/** 登记商品（后端按请求携带的业务角色选择签名节点） */
export const tijiaoShangpin = (shuju) =>
  syQingqiuJson('/api/products', { method: 'POST', body: shuju });

/** 作废商品（仅限尚无溯源环节的登记记录，链上会留下作废交易） */
export const zuofeiShangpin = (id) =>
  syQingqiuJson(`/api/products/${encodeURIComponent(id)}`, { method: 'DELETE' });