/**
 * 公共能力：缩略展示长 SHA-256 / 区块哈希
 */
export function syDuanHaxi(haxi, qianChang = 12, houChang = 8) {
  if (!haxi) {
    return '-';
  }
  if (haxi.length <= qianChang + houChang + 4) {
    return haxi;
  }
  return `${haxi.slice(0, qianChang)}...${haxi.slice(-houChang)}`;
}

/**
 * 公共能力：格式化文件字节大小为可读文本
 */
export function syGeshihuaWenjianDaxiao(zijie) {
  if (!zijie && zijie !== 0) {
    return '-';
  }
  if (zijie < 1024) {
    return `${zijie} B`;
  }
  if (zijie < 1024 * 1024) {
    return `${(zijie / 1024).toFixed(1)} KB`;
  }
  return `${(zijie / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 公共能力：将时间戳格式化为本地日期时间字符串
 */
export function syGeshihuaShijian(shijianchuo) {
  if (!shijianchuo) {
    return '-';
  }
  return new Date(shijianchuo).toLocaleString('zh-CN', { hour12: false });
}