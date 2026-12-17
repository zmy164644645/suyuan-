import { syQingqiuJson } from './syQingqiu.js';

/** 为商品录入一个溯源环节（后端按请求携带的业务角色选择签名节点） */
export const tijiaoSuyuanHuanjie = (shangpinId, shuju) =>
  syQingqiuJson(`/api/products/${encodeURIComponent(shangpinId)}/events`, {
    method: 'POST',
    body: shuju,
  });