import { syQingqiuJson } from './syQingqiu.js';

/** 存证列表 */
export const quCunzhengLieBiao = () => syQingqiuJson('/api/evidences');

/** 新增存证（只上链文件摘要与元数据） */
export const tijiaoCunzheng = (shuju) =>
  syQingqiuJson('/api/evidences', { method: 'POST', body: shuju });

/** 按文件摘要验真 */
export const yanzhenCunzheng = (hash) =>
  syQingqiuJson('/api/evidences/verify', { method: 'POST', body: { hash } });