import { short } from '../../lib/format.js';
import { copyText } from '../../lib/clipboard.js';

/**
 * 哈希 / 地址等长字符串的展示
 * 默认点击复制全文，hover 显示完整值
 */
export function Hash({ value, head = 10, tail = 6, copy = true, tone = 'muted', title }) {
  if (!value) return <span className="text-muted">—</span>;
  return (
    <span
      className={['hash', tone === 'brand' ? 'hash-brand' : null, copy ? 'is-copy' : null].filter(Boolean).join(' ')}
      title={title ?? (copy ? `点击复制：${value}` : value)}
      onClick={copy ? () => copyText(String(value)) : undefined}
    >
      {short(value, head, tail)}
    </span>
  );
}
