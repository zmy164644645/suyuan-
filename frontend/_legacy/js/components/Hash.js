import { el } from '../core/dom.js';
import { short } from '../core/format.js';
import { copyText } from '../core/clipboard.js';

/**
 * 哈希 / 地址等长字符串的展示
 * 默认点击复制全文，hover 显示完整值
 */
export function Hash({ value, head = 10, tail = 6, copy = true, tone = 'muted', title }) {
  if (!value) return el('span', { class: 'text-muted' }, '—');
  return el(
    'span',
    {
      class: ['hash', tone === 'brand' ? 'hash-brand' : null, copy ? 'is-copy' : null],
      title: title ?? (copy ? `点击复制：${value}` : value),
      onClick: copy ? () => copyText(String(value)) : undefined,
    },
    short(value, head, tail),
  );
}
