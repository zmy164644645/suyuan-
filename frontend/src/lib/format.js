/** 展示层格式化工具：只负责把原始数据变成人读的字符串 */

export const pad2 = (n) => String(n).padStart(2, '0');

export function fmtTime(iso, withSeconds = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const base = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return withSeconds ? `${base}:${pad2(d.getSeconds())}` : base;
}

export function fmtClock(date = new Date()) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function timeAgo(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  const s = Math.max(0, Math.floor(diff / 1000));
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return fmtDate(iso);
}

/** 哈希缩略：头 head 尾 tail，中间省略号 */
export function short(value, head = 8, tail = 6) {
  if (!value) return '—';
  const text = String(value);
  return text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(-tail)}`;
}

export const num = (value) => (typeof value === 'number' ? value.toLocaleString('zh-CN') : '—');

/**
 * 签名对象转文本。后端返回的是 ethers 的 Signature 结构
 * （{ _type, r, s, v }），不是字符串，直接塞进 JSX 会报 object child。
 */
export function fmtSignature(sig) {
  if (!sig) return '—';
  if (typeof sig === 'string') return sig;
  if (!sig.r || !sig.s) return JSON.stringify(sig);
  const v = sig.v ?? sig.networkV ?? '';
  return `r = ${sig.r}\ns = ${sig.s}\nv = ${v}`;
}

/** 签名缩略：给表格/标签用的单行摘要 */
export function shortSignature(sig) {
  if (!sig) return '';
  if (typeof sig === 'string') return short(sig, 16, 8);
  if (!sig.r || !sig.s) return '';
  return `${sig.r.slice(0, 12)}…${sig.s.slice(-8)}`;
}

export const pct = (part, total) => {
  if (!total) return '0%';
  return `${Math.round((Number(part) / Number(total)) * 100)}%`;
};

export function bytes(size) {
  const n = Number(size) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/** 中文序数：1 → 第 1 环 */
export const ordinal = (index) => `第 ${index + 1} 环`;

export const durationText = (ms) => {
  const n = Math.round(Number(ms) || 0);
  if (!n) return '—';
  if (n < 1000) return `${n} 毫秒`;
  if (n < 60000) return `${(n / 1000).toFixed(1)} 秒`;
  return `${Math.floor(n / 60000)} 分 ${Math.round((n % 60000) / 1000)} 秒`;
};
